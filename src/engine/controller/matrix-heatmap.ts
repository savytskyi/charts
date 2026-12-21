// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { CHART_FONT_PX, chartFont } from "../render/text.js"
import { MatrixAxisHandle } from "../wasm/chart_wasm.js"
import { memory } from "../wasm.js"
import { canvasLayer, sizeLayer } from "../render/canvas-layer.js"
import { LIGHT, type ChartTheme } from "../render/theme.js"
import { matrixColors, type MatrixColorScale } from "../render/matrix-colors.js"
import { normalizeWheel } from "./wheel.js"

export type { MatrixColorScale } from "../render/matrix-colors.js"

export type MatrixAxis = { label: string } & (
  | { kind: "category"; entries: readonly { key: string; label: string }[] }
  | { kind: "numeric"; entries: readonly { key: number; label: string }[] }
);

export type MatrixCell = { id: string; observedAt?: string; availableAt?: string; detail?: string } & (
  | { status: "complete" | "provisional"; value: number }
  | { status: "missing" | "not-yet-observed"; value: null }
);

export interface MatrixPriceOverlay {
  label: string;
  unit: string;
  /** One price per column in units of the numeric row axis. Null breaks the line. */
  values: readonly (number | null)[];
  format?: (value: number) => string;
}

export interface MatrixDataset {
  x: MatrixAxis;
  y: MatrixAxis;
  /** A row-major cell at every coordinate, including explicit missing cells. */
  cells: readonly MatrixCell[];
  price?: MatrixPriceOverlay;
}

export interface MatrixSelection {
  x: string | number;
  y: string | number;
  cell: MatrixCell;
  price: number | null;
}

export interface MatrixView {
  xRange: readonly [number, number];
  yRange: readonly [number, number];
  selected: MatrixSelection | null;
  inspected: MatrixSelection | null;
  showPrice: boolean;
  colorBounds: { min: number; max: number; center: number | null };
}

export interface MatrixOptions {
  title: string;
  unit: string;
  scale: MatrixColorScale;
  labels?: boolean;
  formatValue?: (value: number) => string;
  formatLabel?: (value: number) => string;
  formatLegend?: (value: number) => string;
  onSelect?: (selection: MatrixSelection | null) => void;
  renderTooltip?: (element: HTMLElement, selection: MatrixSelection | null) => void;
  /** Chart colors (default: the light theme). */
  theme?: ChartTheme;
}

const plotInset = { left: 76, top: 12, right: 10, bottom: 40 }
const states = { complete: "", provisional: "Provisional", missing: "Missing", "not-yet-observed": "Not yet observed" }
const noCoordinates = new Float64Array()
const directions: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
}
const clamp = (n: number, max: number) => Math.min(Math.max(0, n), max - 1)

function axisCoordinates(axis: MatrixAxis) {
  const keys = axis.entries.map(entry => entry.key)
  if (!keys.length || new Set(keys).size !== keys.length || keys.includes(""))
    throw new Error("Expected nonempty axes with unique matrix coordinates")
  return axis.kind === "numeric" ? Float64Array.from(axis.entries, e => e.key) : noCoordinates
}

function button(text: string) {
  const element = document.createElement("button")
  element.type = "button"
  element.textContent = text
  return element
}

function addLegend(parent: HTMLElement, colors: ReturnType<typeof matrixColors>,
  options: MatrixOptions, format: (value: number) => string, price?: MatrixPriceOverlay) {
  const legend = document.createElement("div")
  legend.className = "matrix-legend"
  Object.assign(legend.style, { display: "flex", alignItems: "start", flexWrap: "wrap", gap: "0.55rem 1rem" })
  legend.setAttribute("role", "group")
  legend.setAttribute("aria-label", `Color scale · ${options.unit}`)
  const unit = document.createElement("span")
  unit.textContent = options.unit
  legend.append(unit)
  const scale = document.createElement("div")
  scale.className = "matrix-color-scale"
  Object.assign(scale.style, { position: "relative", width: "min(20rem, 100%)", height: "0.7rem",
    borderRadius: "3px", margin: "0.2rem 0 1.35rem" })
  scale.style.backgroundImage = colors.gradient
  for (const [value, alignment] of [[colors.min, "start"], [colors.center, "middle"], [colors.max, "end"]] as const) {
    if (value === null) continue
    const tick = document.createElement("span")
    const fraction = colors.fraction(value)
    const stagger = alignment === "middle" && (fraction < .2 || fraction > .8)
    if (stagger) scale.style.marginBottom = "2.45rem"
    Object.assign(tick.style, { position: "absolute", top: stagger ? "1.9rem" : "0.8rem", whiteSpace: "nowrap",
      transform: alignment === "start" ? "" : alignment === "end" ? "translateX(-100%)" : "translateX(-50%)" })
    tick.style.left = `${fraction * 100}%`
    tick.textContent = format(value)
    scale.append(tick)
  }
  legend.append(scale)
  const t = options.theme ?? LIGHT
  for (const [name, style] of [["Missing", "missing"], ["Provisional", "provisional"]] as const) {
    const key = document.createElement("span")
    key.className = `matrix-key matrix-${style}`
    const sample = document.createElement("span")
    sample.setAttribute("aria-hidden", "true")
    Object.assign(sample.style, { display: "inline-block", width: "1.1rem", height: "0.65rem",
      marginInlineEnd: "0.25rem", verticalAlign: "baseline",
      background: style === "missing" ? `repeating-linear-gradient(135deg,${t.background} 0 3px,${t.axisText} 3px 4px)` : t.background,
      border: style === "missing" ? `1px solid ${t.axisText}` : `1px dashed ${t.legendTitle}` })
    key.append(sample, name)
    legend.append(key)
  }
  const toggle = document.createElement("input")
  if (price) {
    const label = document.createElement("label")
    label.className = "matrix-key matrix-price"
    toggle.type = "checkbox"
    toggle.checked = true
    const sample = document.createElement("span")
    sample.setAttribute("aria-hidden", "true")
    Object.assign(sample.style, { display: "inline-block", borderTop: `2px solid ${t.legendTitle}`, width: "1rem",
      verticalAlign: "middle", marginInline: "0.25rem" })
    label.append(toggle, sample, `${price.label} (${price.unit})`)
    legend.append(label)
  }
  parent.append(legend)
  return toggle
}

export async function mountMatrixHeatmap(host: HTMLElement, dataset: MatrixDataset, options: MatrixOptions) {
  const { x, y, cells, price } = dataset
  const columns = x.entries.length
  const rows = y.entries.length
  const xValues = axisCoordinates(x)
  const yValues = axisCoordinates(y)
  if (cells.length !== columns * rows) throw new Error("Expected a cell for every matrix coordinate")
  let min = Infinity, max = -Infinity
  const ids = new Set<string>()
  for (const cell of cells) {
    const present = cell.status === "complete" || cell.status === "provisional"
    if (!Object.hasOwn(states, cell.status) || !cell.id || ids.has(cell.id) ||
      (present ? !Number.isFinite(cell.value) : cell.value !== null))
      throw new Error("Expected unique cell IDs and values consistent with observation status")
    ids.add(cell.id)
    if (cell.value !== null) {
      min = Math.min(min, cell.value)
      max = Math.max(max, cell.value)
    }
  }
  if (price && (y.kind !== "numeric" || price.values.length !== columns ||
    price.values.some(value => value !== null && !Number.isFinite(value))))
    throw new Error("Expected one price or null per column and a numeric row axis")
  const colors = matrixColors(options.scale, min, max)
  const theme = options.theme ?? LIGHT
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 })
  const format = options.formatValue ?? (value => `${number.format(value)}${options.unit === "%" ? "%" : " " + options.unit}`)
  const label = options.formatLabel ?? format
  const formatPrice = price?.format ?? (value => `${number.format(value)} ${price!.unit}`)
  const priceValues = price && Float64Array.from(price.values, value => value ?? NaN)

  const main = canvasLayer("matrix-main")
  const overlay = canvasLayer("matrix-overlay")
  const tile = canvasLayer("")
  tile.canvas.width = tile.canvas.height = 6
  tile.fillStyle = theme.background
  tile.fillRect(0, 0, 6, 6)
  tile.strokeStyle = theme.axisText
  tile.beginPath()
  tile.moveTo(0, 6)
  tile.lineTo(6, 0)
  tile.stroke()
  const hatch = main.createPattern(tile.canvas, "repeat") ?? theme.grid
  const appearance = cells.map(cell => cell.value === null ? null : colors.color(cell.value))
  const root = document.createElement("div")
  root.className = "matrix-chart"
  const toolbar = document.createElement("div")
  toolbar.className = "matrix-toolbar"
  Object.assign(toolbar.style, { display: "flex", gap: "0.4rem", flexWrap: "wrap" })
  const zoomIn = button("Zoom in"), zoomOut = button("Zoom out"), reset = button("Reset zoom")
  toolbar.append(zoomIn, zoomOut, reset)
  const plot = document.createElement("div")
  plot.className = "matrix-plot"
  Object.assign(plot.style, { position: "relative", touchAction: "none", cursor: "crosshair", height: "var(--matrix-plot-height, 21rem)" })
  plot.tabIndex = 0
  plot.setAttribute("role", "group")
  plot.setAttribute(
    "aria-label",
    `${options.title}. ${x.label}, ${columns} columns. ${y.label}, ${rows} rows. Arrow keys inspect, Enter selects, Escape clears.`
  )
  const tip = document.createElement("div")
  tip.className = "matrix-tooltip"
  Object.assign(tip.style, { position: "absolute", pointerEvents: "none", maxWidth: "min(23rem, 95%)",
    background: theme.tipBackground, color: theme.tipTitle, border: `1px solid ${theme.tipBorder}`,
    padding: "0.4rem 0.6rem", borderRadius: "4px", fontSize: "0.875rem", boxSizing: "border-box" })
  tip.setAttribute("role", "tooltip")
  tip.hidden = true
  plot.append(main.canvas, overlay.canvas, tip)
  root.append(toolbar, plot)
  const toggle = addLegend(root, colors, options, options.formatLegend ?? number.format, price)
  const status = document.createElement("p")
  status.className = "matrix-status"
  status.setAttribute("role", "status")
  root.append(status)
  const mem = await memory()
  const xAxis = new MatrixAxisHandle(columns, xValues)
  let yAxis: MatrixAxisHandle
  try {
    yAxis = new MatrixAxisHandle(rows, yValues)
  } catch (error) {
    xAxis.free()
    throw error
  }

  if (priceValues) yAxis.load_projection(priceValues)
  host.append(root)

  const events = new AbortController()
  const { signal } = events
  let frame = 0, dirty = true
  let width = 0, height = 0, w = 0, h = 0, dpr = 0
  let hover: number | null = null, selected: number | null = null
  let keyboard: number | null = null
  let pointer: { x: number; y: number } | null = null
  let drag: { startX: number; startY: number; x: number; y: number; moved: boolean } | undefined
  let gx = 0, gy = 0, nx = 0, ny = 0, firstX = 0, firstY = 0
  let tipWidth = 0, tipHeight = 0

  function schedule(mainDirty: boolean) {
    dirty ||= mainDirty
    if (!frame) frame = requestAnimationFrame(draw)
  }

  function hit(at: { x: number; y: number }) {
    const col = xAxis.hit((at.x - plotInset.left) / w)
    const row = yAxis.hit((at.y - plotInset.top) / h)
    return col === undefined || row === undefined ? null : row * columns + col
  }

  function observation(index: number | null): MatrixSelection | null {
    if (index === null) return null
    const col = index % columns, row = Math.floor(index / columns)
    return { x: x.entries[col]!.key, y: y.entries[row]!.key, cell: cells[index]!, price: price?.values[col] ?? null }
  }

  function describe(index: number) {
    const col = index % columns, row = Math.floor(index / columns)
    const cell = cells[index]!
    const reference = price?.values[col]
    return [`${x.label} ${x.entries[col]!.label} · ${y.label} ${y.entries[row]!.label}`,
      cell.value === null ? states[cell.status] : format(cell.value),
      cell.status === "provisional" && states.provisional,
      cell.observedAt && `Observed ${cell.observedAt}`,
      cell.availableAt && `Available ${cell.availableAt}`, cell.detail,
      reference != null && toggle.checked && `${price!.label} ${formatPrice(reference)}`].filter(Boolean).join(" · ")
  }

  let vertices = new Float64Array(mem.buffer)
  function geometry() {
    if (vertices.buffer !== mem.buffer) vertices = new Float64Array(mem.buffer)
    return vertices
  }

  function draw() {
    frame = 0
    const d = window.devicePixelRatio || 1
    const nextWidth = plot.clientWidth, nextHeight = plot.clientHeight
    if (!nextWidth || !nextHeight) return
    if (width !== nextWidth || height !== nextHeight || dpr !== d) {
      width = nextWidth
      height = nextHeight
      dpr = d
      tipWidth = 0
      w = Math.max(1, width - plotInset.left - plotInset.right)
      h = Math.max(1, height - plotInset.top - plotInset.bottom)
      for (const ctx of [main, overlay]) sizeLayer(ctx, width, height, d)
      dirty = true
    }
    if (dirty) {
      dirty = false
      gx = xAxis.geometry_v1(w) / Float64Array.BYTES_PER_ELEMENT
      gy = yAxis.geometry_v1(h) / Float64Array.BYTES_PER_ELEMENT
      nx = xAxis.words()
      ny = yAxis.words()
      firstX = xAxis.first()
      firstY = yAxis.first()
      const projectedPrice = toggle.checked && priceValues
        ? yAxis.project_v1(h, firstX, nx / 3) / Float64Array.BYTES_PER_ELEMENT : undefined
      drawMain(geometry(), projectedPrice)
    }
    drawInspection(geometry())
  }

  function drawMain(g: Float64Array, projectedPrice?: number) {
    main.clearRect(0, 0, width, height)
    main.save()
    main.translate(plotInset.left, plotInset.top)
    main.fillStyle = theme.background
    main.fillRect(0, 0, w, h)
    main.font = chartFont(CHART_FONT_PX)
    main.textAlign = "center"
    main.textBaseline = "middle"
    main.save()
    main.beginPath()
    main.rect(0, 0, w, h)
    main.clip()
    for (let yi = 0; yi < ny; yi += 3) {
      const ya = g[gy + yi]!, yb = g[gy + yi + 1]!
      const row = (firstY + yi / 3) * columns + firstX
      for (let xi = 0; xi < nx; xi += 3) {
        const xa = g[gx + xi]!, xb = g[gx + xi + 1]!
        const index = row + xi / 3
        const cell = cells[index]!
        const color = appearance[index]
        const cw = xb - xa, ch = yb - ya
        main.fillStyle = color?.fill ?? hatch
        main.fillRect(xa, ya, cw, ch)
        if (cell.status === "provisional" && cw >= 6 && ch >= 6) {
          main.strokeStyle = color!.text
          main.setLineDash([3, 2])
          main.strokeRect(xa + 1.5, ya + 1.5, cw - 3, ch - 3)
          main.setLineDash([])
        }
        if (options.labels && cw >= 32 && ch >= 17) {
          main.fillStyle = color?.text ?? theme.axisText
          main.fillText(cell.value === null ? "—" : label(cell.value), (xa + xb) / 2, (ya + yb) / 2, cw - 6)
        }
      }
    }
    drawGrid(g)
    if (projectedPrice !== undefined) drawPrice(g, projectedPrice)
    main.restore()
    main.fillStyle = theme.axisText
    let nextTick = 0
    for (let i = 0; i < nx; i += 3) {
      const cx = g[gx + i + 2]!
      const text = x.entries[firstX + i / 3]!.label
      const half = Math.min(38, main.measureText(text).width / 2)
      if (cx - half < nextTick || cx + half > w) continue
      main.fillText(text, cx, h + 11, 76)
      nextTick = cx + half + 9
    }
    main.fillText(x.label, w / 2, h + 29, w)
    main.textAlign = "right"
    nextTick = 0
    for (let i = 0; i < ny; i += 3) {
      const cy = g[gy + i + 2]!
      if (cy < nextTick || cy > h) continue
      main.fillText(y.entries[firstY + i / 3]!.label, -7, cy, plotInset.left - 28)
      nextTick = cy + 15
    }
    main.translate(-plotInset.left + 8, h / 2)
    main.rotate(-Math.PI / 2)
    main.textAlign = "center"
    main.fillText(y.label, 0, 0, h)
    main.restore()
  }

  function drawGrid(g: Float64Array) {
    main.beginPath()
    for (let i = 3; i < nx; i += 3) {
      const edge = g[gx + i]!
      if (edge - g[gx + i - 3]! < 6 || g[gx + i + 1]! - edge < 6) continue
      main.moveTo(edge, 0)
      main.lineTo(edge, h)
    }
    for (let i = 3; i < ny; i += 3) {
      const edge = g[gy + i]!
      if (edge - g[gy + i - 3]! < 6 || g[gy + i + 1]! - edge < 6) continue
      main.moveTo(0, edge)
      main.lineTo(w, edge)
    }
    main.strokeStyle = "rgba(255,255,255,.32)"
    main.lineWidth = 1
    main.stroke()
  }

  function drawPrice(g: Float64Array, first: number) {
    const count = nx / 3
    main.beginPath()
    for (let i = 0; i < count; i++) {
      const py = g[first + i]!
      if (!Number.isFinite(py)) continue
      const px = g[gx + i * 3 + 2]!
      const previous = i > 0 && Number.isFinite(g[first + i - 1])
      const next = i + 1 < count && Number.isFinite(g[first + i + 1])
      if (previous) main.lineTo(px, py)
      else main.moveTo(px, py)
      if (!previous && !next) {
        main.moveTo(px - 3, py)
        main.lineTo(px + 3, py)
      }
    }
    main.strokeStyle = theme.background
    main.lineWidth = 4
    main.stroke()
    main.strokeStyle = theme.legendTitle
    main.lineWidth = 2
    main.stroke()
  }

  function outline(g: Float64Array, index: number, color: string) {
    const col = (index % columns - firstX) * 3, row = (Math.floor(index / columns) - firstY) * 3
    if (col < 0 || row < 0 || col >= nx || row >= ny) return
    const xa = plotInset.left + g[gx + col]!, ya = plotInset.top + g[gy + row]!
    const cw = g[gx + col + 1]! - g[gx + col]!, ch = g[gy + row + 1]! - g[gy + row]!
    overlay.strokeStyle = theme.legendTitle
    overlay.lineWidth = 4
    overlay.strokeRect(xa, ya, cw, ch)
    overlay.strokeStyle = color
    overlay.lineWidth = 2
    overlay.strokeRect(xa, ya, cw, ch)
  }

  function drawInspection(g: Float64Array) {
    overlay.clearRect(0, 0, width, height)
    hover = pointer && !drag?.moved ? hit(pointer) : null
    const active = hover ?? keyboard
    if (selected !== null) outline(g, selected, theme.eventFill)
    if (active !== null && active !== selected) outline(g, active, theme.eventRing)
    const wasHidden = tip.hidden
    tip.hidden = hover === null
    if (hover !== null && pointer) {
      const text = describe(hover)
      if (options.renderTooltip) {
        options.renderTooltip(tip, observation(hover))
        tipWidth = tip.offsetWidth
        tipHeight = tip.offsetHeight
      } else if (wasHidden || tip.textContent !== text || !tipWidth) {
        tip.textContent = text
        tipWidth = tip.offsetWidth
        tipHeight = tip.offsetHeight
      }
      tip.style.left = `${Math.max(0, Math.min(pointer.x + 12, width - tipWidth))}px`
      tip.style.top = `${Math.max(0, Math.min(pointer.y + 12, height - tipHeight))}px`
    }
  }

  function locate(event: PointerEvent | WheelEvent) {
    const box = plot.getBoundingClientRect()
    return { x: event.clientX - box.left, y: event.clientY - box.top }
  }

  function navigate(factor: number, ax = .5, ay = .5, dx = 0, dy = 0) {
    xAxis.navigate(ax, factor, dx)
    yAxis.navigate(ay, factor, dy)
    schedule(true)
  }

  function announce(index: number | null, prefix = "") {
    status.textContent = index === null ? "" : prefix + describe(index)
  }

  function select(index: number | null) {
    selected = index
    announce(index, "Selected · ")
    schedule(false)
    options.onSelect?.(observation(index))
  }

  zoomIn.addEventListener("click", () => navigate(1.5), { signal })
  zoomOut.addEventListener("click", () => navigate(1 / 1.5), { signal })
  reset.addEventListener("click", () => {
    xAxis.reset()
    yAxis.reset()
    schedule(true)
  }, { signal })
  toggle.addEventListener("change", () => {
    if (keyboard !== null) announce(keyboard)
    else announce(selected, "Selected · ")
    schedule(true)
  }, { signal })
  plot.addEventListener("wheel", event => {
    const at = locate(event)
    if (hit(at) === null) return
    const intent = normalizeWheel(event, w)
    if (!intent) return
    event.preventDefault()
    pointer = at
    if (intent.kind === "zoom")
      navigate(intent.factor, (at.x - plotInset.left) / w, (at.y - plotInset.top) / h)
    else navigate(1, .5, .5, -intent.dx / w)
  }, { signal, passive: false })
  plot.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return
    const at = locate(event)
    if (hit(at) === null) return
    drag = { ...at, startX: at.x, startY: at.y, moved: false }
    keyboard = null
    plot.focus({ preventScroll: true })
    plot.setPointerCapture(event.pointerId)
  }, { signal })
  plot.addEventListener("pointermove", event => {
    if (!event.isPrimary) return
    pointer = locate(event)
    if (drag && (drag.moved || Math.hypot(pointer.x - drag.startX, pointer.y - drag.startY) >= 4)) {
      navigate(1, .5, .5, (drag.x - pointer.x) / w, (drag.y - pointer.y) / h)
      drag = { ...drag, ...pointer, moved: true }
    }
    schedule(false)
  }, { signal })
  plot.addEventListener("pointerup", event => {
    if (event.isPrimary && drag && !drag.moved) select(hit(locate(event)))
  }, { signal })
  plot.addEventListener("lostpointercapture", () => {
    drag = undefined
    schedule(false)
  }, { signal })
  plot.addEventListener("pointerleave", () => {
    pointer = null
    schedule(false)
  }, { signal })
  plot.addEventListener("blur", () => {
    keyboard = null
    announce(selected, "Selected · ")
    schedule(false)
  }, { signal })
  plot.addEventListener("keydown", event => {
    const current = keyboard ?? selected
    const col = current === null ? xAxis.hit(.5) ?? 0 : current % columns
    const row = current === null ? yAxis.hit(.5) ?? 0 : Math.floor(current / columns)
    const d = Object.hasOwn(directions, event.key) ? directions[event.key] : undefined
    if (d) {
      const nextCol = clamp(col + d[0]!, columns), nextRow = clamp(row + d[1]!, rows)
      pointer = null
      keyboard = nextRow * columns + nextCol
      xAxis.reveal(nextCol)
      yAxis.reveal(nextRow)
      announce(keyboard)
      schedule(true)
    } else if (event.key === "Enter" || event.key === " ") select(row * columns + col)
    else if (event.key === "Escape") {
      keyboard = null
      select(null)
    }
    else if (event.key === "+" || event.key === "=") navigate(1.5)
    else if (event.key === "-") navigate(1 / 1.5)
    else return
    event.preventDefault()
  }, { signal })

  const resize = new ResizeObserver(() => schedule(true))
  resize.observe(plot)
  window.addEventListener("resize", () => schedule(true), { signal })
  schedule(true)
  let disposedRange: [Float64Array, Float64Array] | undefined
  return {
    view(): MatrixView {
      const [xRange, yRange] = signal.aborted ? disposedRange! : [xAxis.range(), yAxis.range()]
      return { xRange: [xRange[0]!, xRange[1]!], yRange: [yRange[0]!, yRange[1]!],
        selected: observation(selected), inspected: observation(hover ?? keyboard),
        showPrice: !!price && toggle.checked, colorBounds: { min: colors.min, max: colors.max, center: colors.center } }
    },
    dispose() {
      if (signal.aborted) return
      disposedRange = [xAxis.range(), yAxis.range()]
      events.abort()
      resize.disconnect()
      cancelAnimationFrame(frame)
      main.canvas.width = overlay.canvas.width = 0
      xAxis.free()
      yAxis.free()
      root.remove()
    },
  }
}
