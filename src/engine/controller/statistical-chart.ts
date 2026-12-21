// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { CHART_FONT_PX, chartFont } from "../render/text.js"
import { StatisticalAxisHandle } from "../wasm/chart_wasm.js"
import { canvasLayer, sizeLayer } from "../render/canvas-layer.js"
import { LIGHT, type ChartTheme } from "../render/theme.js"
import { LinePainter } from "../render/line.js"
import { canvasColors } from "../render/colors.js"
import { memory } from "../wasm.js"

export interface StatisticalAxis {
  label: string;
  unit: string;
  domain: readonly [number, number];
  format?: (value: number) => string;
  ticks?: readonly number[];
}

export interface StatisticalObservation {
  id: string;
  label: string;
  observedAt?: string;
  availableAt?: string;
  detail?: string;
}

export interface ScatterPoint extends StatisticalObservation {
  x: number;
  y: number;
  highlight?: boolean;
  appearance?: {
    shape?: "circle" | "square" | "diamond" | "cross";
    radius?: number;
    fill?: string;
    stroke?: string;
    dash?: readonly number[];
    width?: number;
    ring?: { radius: number; color: string; opacity?: number; dash?: readonly number[] };
  };
  annotation?: string | readonly string[];
  inspect?: boolean;
}

export interface StatisticalPath {
  label: string;
  color: string;
  /** One continuous segment in caller order. Use separate paths across gaps. */
  vertices: readonly { x: number; y: number }[];
  dashed?: boolean;
  dash?: readonly number[];
  width?: number;
  monotone?: boolean;
  opacity?: number;
}

export interface ScatterDataset {
  kind: "scatter";
  x: StatisticalAxis;
  y: StatisticalAxis;
  series: readonly { label: string; color: string; opacity?: number; points: readonly ScatterPoint[] }[];
  paths?: readonly StatisticalPath[];
  references?: readonly { axis: "x" | "y"; value: number; label?: string; color?: string; dash?: readonly number[] }[];
  quadrants?: {
    x: number;
    y: number;
    labels?: { upperLeft: string; upperRight: string; lowerLeft: string; lowerRight: string };
  };
}

export type DistributionMarker = {
  value: number;
  color: string;
  label: string;
} & (
  | { kind: "percentile"; observation?: never }
  | { kind: "observation"; observation: StatisticalObservation }
);

export interface HistogramDataset {
  kind: "histogram";
  x: StatisticalAxis;
  /** The domain starts at zero. Heights use this axis's unit. */
  y: StatisticalAxis;
  /** Ascending and common to all cohorts. */
  edges: readonly number[];
  /** Include values outside the finite display edges in the first and last bins. */
  includeTails?: boolean;
  series: readonly {
    label: string;
    color: string;
    sampleSize?: number;
    /** One precomputed height per interval. Null represents unavailable data. */
    heights: readonly (number | null)[];
  }[];
  markers?: readonly DistributionMarker[];
}

export type StatisticalDataset = ScatterDataset | HistogramDataset;

export type StatisticalSelection =
  | { kind: "point"; series: string; point: ScatterPoint }
  | { kind: "bin"; index: number; low: number | null; high: number | null; highInclusive: boolean;
      heights: readonly { series: string; value: number | null; sampleSize?: number }[] }
  | { kind: "marker"; marker: DistributionMarker };

export interface StatisticalView {
  selected: StatisticalSelection | null;
}

export interface StatisticalOptions {
  /** Chart colors (default: the light theme). */
  theme?: ChartTheme;
  title: string;
  onSelect?: (selection: StatisticalSelection | null) => void;
  renderTooltip?: (element: HTMLElement, selection: StatisticalSelection | null) => void;
  legend?: boolean;
}

const inset = { left: 74, right: 18, top: 16, bottom: 47 }
const steps: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }
const number = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 12 })
const axisLabel = (axis: StatisticalAxis) => axis.unit ? `${axis.label} (${axis.unit})` : axis.label
const formatted = (axis: StatisticalAxis, value: number) => (axis.format ?? number.format)(value)

function coordinates(dataset: StatisticalDataset) {
  const x: number[] = [], y: number[] = []
  const points: { point: ScatterPoint; series: string; color: string; opacity: number }[] = []
  const ids = new Set<string>()
  function assertObservation(observation: StatisticalObservation) {
    if (!observation.id || ids.has(observation.id)) throw new Error("Expected unique observation IDs")
    ids.add(observation.id)
  }
  function assertPair(px: number, py: number) {
    if (!Number.isFinite(px) || !Number.isFinite(py)) throw new Error("Expected finite scatter coordinates")
    x.push(px)
    y.push(py)
  }
  if (dataset.kind === "scatter") {
    for (const { label, color, opacity = 1, points: observations } of dataset.series) {
      for (const point of observations) {
        assertObservation(point)
        points.push({ point, series: label, color, opacity })
      }
    }
    // Paint highlighted observations last and give them priority on coincident hits.
    const ordered = points.filter(({ point }) => !point.highlight).concat(points.filter(({ point }) => point.highlight))
    for (const { point } of ordered) assertPair(point.x, point.y)
    for (const path of dataset.paths ?? []) {
      if (path.vertices.length < 2) throw new Error("Expected at least two vertices per path")
      for (const vertex of path.vertices) assertPair(vertex.x, vertex.y)
    }
    if (dataset.quadrants) {
      const split = dataset.quadrants
      if (!(dataset.x.domain[0] < split.x && split.x < dataset.x.domain[1] &&
        dataset.y.domain[0] < split.y && split.y < dataset.y.domain[1]))
        throw new Error("Expected quadrant thresholds inside the axes")
      assertPair(split.x, split.y)
    }
    for (const reference of dataset.references ?? []) {
      assertPair(reference.axis === "x" ? reference.value : dataset.x.domain[0],
        reference.axis === "y" ? reference.value : dataset.y.domain[0])
    }
    return { x, y, points: ordered, binCount: 0 }
  }
  const binCount = dataset.edges.length - 1
  if (dataset.y.domain[0] !== 0 || binCount < 1 ||
    dataset.edges.some((edge, i, edges) => !Number.isFinite(edge) || (i > 0 && edge <= edges[i - 1]!)))
    throw new Error("Expected increasing finite bin edges and a zero histogram baseline")
  for (const edge of dataset.edges) x.push(edge)
  for (const series of dataset.series) {
    if (series.heights.length !== binCount || series.heights.some(height =>
      height !== null && (!Number.isFinite(height) || height < 0)))
      throw new Error("Expected one nonnegative height or null per bin")
    if (series.sampleSize !== undefined && (!Number.isSafeInteger(series.sampleSize) || series.sampleSize < 0))
      throw new Error("Expected a nonnegative cohort sample size")
    for (const value of series.heights) y.push(value ?? NaN)
  }
  for (const marker of dataset.markers ?? []) {
    if (!Number.isFinite(marker.value)) throw new Error("Expected finite marker coordinates")
    if (marker.observation) assertObservation(marker.observation)
    x.push(marker.value)
  }
  return { x, y, points, binCount }
}

export async function mountStatisticalChart(host: HTMLElement, dataset: StatisticalDataset, options: StatisticalOptions) {
  const theme = options.theme ?? LIGHT
  const concrete = canvasColors(host)
  const { x, y, points, binCount } = coordinates(dataset)
  const markers = dataset.kind === "histogram" ? dataset.markers ?? [] : []
  const root = document.createElement("div")
  root.className = "statistical-chart"
  const plot = document.createElement("div")
  plot.className = "statistical-plot"
  plot.tabIndex = 0
  plot.setAttribute("role", "group")
  plot.setAttribute("aria-label", `${options.title}. ${axisLabel(dataset.x)} by ${axisLabel(dataset.y)}. Arrow keys inspect, Enter selects, Escape clears.`)
  if (dataset.kind === "scatter" && dataset.quadrants) {
    const { x, y, labels } = dataset.quadrants
    const thresholds = `Quadrant thresholds at ${formatted(dataset.x, x)} on the horizontal axis and ${formatted(dataset.y, y)} on the vertical axis.`
    plot.setAttribute("aria-description", labels
      ? `${thresholds} Upper left ${labels.upperLeft}. Upper right ${labels.upperRight}. Lower left ${labels.lowerLeft}. Lower right ${labels.lowerRight}.`
      : thresholds)
  }
  Object.assign(plot.style, { position: "relative", height: "var(--statistical-plot-height, 20rem)", cursor: "crosshair" })
  const main = canvasLayer("statistical-main")
  const overlay = canvasLayer("statistical-overlay")
  plot.append(main.canvas, overlay.canvas)
  const legend = document.createElement("div")
  legend.className = "statistical-legend"
  legend.setAttribute("role", "group")
  legend.setAttribute("aria-label", "Series and markers")
  Object.assign(legend.style, { display: "flex", flexWrap: "wrap", gap: "0.35rem 0.85rem" })
  const status = document.createElement("p")
  status.className = "statistical-status"
  status.setAttribute("role", "status")
  status.style.minHeight = "2.5em"
  root.append(plot)
  if (options.legend !== false) root.append(legend)
  status.classList.toggle("sr-only", Boolean(options.renderTooltip))
  root.append(status)
  const tip = document.createElement("div")
  tip.className = "chart-tooltip"
  tip.hidden = true
  tip.style.cssText = "position:absolute;top:2px;max-width:85%;pointer-events:none;z-index:1"
  if (options.renderTooltip) plot.append(tip)

  const events = new AbortController()
  const { signal } = events
  const mem = await memory()
  const xAxis = new StatisticalAxisHandle(...dataset.x.domain, false, Float64Array.from(x))
  let yAxis: StatisticalAxisHandle
  try {
    yAxis = new StatisticalAxisHandle(...dataset.y.domain, true, Float64Array.from(y))
  } catch (error) {
    xAxis.free()
    throw error
  }

  const painter = new LinePainter(main)
  const pathGeometry = new Float64Array(Math.max(0, ...(dataset.kind === "scatter" ? dataset.paths?.map(path => path.vertices.length * 3) ?? [] : [])))
  let width = 0, height = 0, w = 0, h = 0, dpr = 0
  let xPointer = 0, yPointer = 0
  let frame = 0
  let selected: number | null = null
  let inspected: number | null = null
  const count = dataset.kind === "scatter" ? points.length : binCount + markers.length
  const idle = count === 0 ? "No observations" : "Select a mark to keep its details visible."

  const xPixels = () => new Float64Array(mem.buffer, xPointer, x.length)
  const yPixels = () => new Float64Array(mem.buffer, yPointer, y.length)

  function key(label: string, color: string, kind: "dot" | "bar" | "line" | "dash", index?: number) {
    const item = document.createElement(index === undefined ? "span" : "button")
    if (item instanceof HTMLButtonElement) {
      item.type = "button"
      item.addEventListener("click", () => select(index!), { signal })
    }
    const swatch = document.createElement("span")
    swatch.setAttribute("aria-hidden", "true")
    Object.assign(swatch.style, { display: "inline-block", width: kind === "dot" ? "0.6em" : "1em",
      height: kind === "dot" || kind === "bar" ? "0.6em" : "0", marginRight: "0.35em",
      verticalAlign: kind === "line" || kind === "dash" ? "middle" : "baseline",
      borderRadius: kind === "dot" ? "50%" : "0",
      background: kind === "dot" || kind === "bar" ? color : "",
      borderTop: kind === "line" || kind === "dash" ? `2px ${kind === "dash" ? "dashed" : "solid"} ${color}` : "" })
    item.append(swatch, label)
    legend.append(item)
  }
  if (dataset.kind === "scatter") {
    for (const series of dataset.series) key(series.label, series.color, "dot")
    for (const path of dataset.paths ?? []) key(path.label, path.color, path.dashed ? "dash" : "line")
    points.forEach(({ point, color }, i) => {
      if (point.highlight) key(point.label, color, "dot", i)
    })
  } else {
    for (const series of dataset.series) {
      key(series.label + (series.sampleSize === undefined ? "" : ` (n = ${number.format(series.sampleSize)})`), series.color, "bar")
    }
    markers.forEach((marker, i) => key(
      `${marker.label} · ${formatted(dataset.x, marker.value)}`, marker.color,
      marker.kind === "percentile" ? "dash" : "line", binCount + i))
  }

  function observation(index: number | null): StatisticalSelection | null {
    if (index === null) return null
    if (dataset.kind === "scatter") {
      const { series, point } = points[index]!
      return point.inspect === false ? null : { kind: "point", series, point }
    }
    if (index >= binCount) return { kind: "marker", marker: markers[index - binCount]! }
    const open = dataset.includeTails ?? false
    return {
      kind: "bin", index,
      low: open && index === 0 ? null : dataset.edges[index]!,
      high: open && index === binCount - 1 ? null : dataset.edges[index + 1]!,
      highInclusive: !open && index === binCount - 1,
      heights: dataset.series.map(({ label, heights, sampleSize }) => ({ series: label, value: heights[index]!, sampleSize })),
    }
  }

  function describe(mark: StatisticalSelection) {
    const describeValue = (axis: StatisticalAxis, value: number) =>
      `${formatted(axis, value)}${axis.unit === "%" ? "%" : axis.unit ? " " + axis.unit : ""}`
    const times = (point?: StatisticalObservation) => [
      point?.observedAt && `Observed ${point.observedAt}`,
      point?.availableAt && `Available ${point.availableAt}`,
      point?.detail,
    ]
    if (mark.kind === "point") {
      const { point, series } = mark
      return [point.label, series, `${dataset.x.label} ${describeValue(dataset.x, point.x)}`,
        `${dataset.y.label} ${describeValue(dataset.y, point.y)}`, ...times(point)].filter(Boolean).join(" · ")
    }
    if (mark.kind === "marker") {
      const { marker } = mark
      return [marker.label, describeValue(dataset.x, marker.value), ...times(marker.observation)].filter(Boolean).join(" · ")
    }
    const low = mark.low === null ? "−∞" : describeValue(dataset.x, mark.low)
    const high = mark.high === null ? "+∞" : describeValue(dataset.x, mark.high)
    const range = `${mark.low === null ? "(" : "["}${low}, ${high}${mark.highInclusive ? "]" : ")"}`
    return [range, ...mark.heights.map(({ series, value }) =>
      `${series} ${value === null ? "unavailable" : describeValue(dataset.y, value)}`)].join(" · ")
  }

  function announce() {
    const mark = observation(inspected ?? selected)
    const next = mark ? `${inspected === null ? "Selected · " : ""}${describe(mark)}` : idle
    if (next !== status.textContent) status.textContent = next
    if (options.renderTooltip) {
      options.renderTooltip(tip, mark)
      tip.hidden = !mark
    }
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw)
  }

  function select(index: number | null) {
    inspected = null
    selected = index
    announce()
    schedule()
    options.onSelect?.(observation(selected))
  }

  function histogramInterval(data: HistogramDataset, xs: Float64Array, index: number) {
    return [
      data.includeTails && index === 0 ? 0 : xs[index]!,
      data.includeTails && index === binCount - 1 ? w : xs[index + 1]!,
    ] as const
  }

  function grid(ctx: CanvasRenderingContext2D, xt: Float64Array, yt: Float64Array) {
    ctx.font = chartFont(CHART_FONT_PX)
    ctx.fillStyle = theme.axisText
    ctx.strokeStyle = theme.grid
    ctx.beginPath()
    ctx.textAlign = "center"
    ctx.textBaseline = "top"
    for (let i = 0; i < xt.length; i += 2) {
      const px = xt[i + 1]!
      ctx.moveTo(px, 0)
      ctx.lineTo(px, h)
      ctx.textAlign = w - px < 16 ? "right" : "center"
      ctx.fillText(formatted(dataset.x, xt[i]!), px, h + 5, 66)
    }
    ctx.textAlign = "right"
    ctx.textBaseline = "middle"
    for (let i = 0; i < yt.length; i += 2) {
      const py = yt[i + 1]!
      ctx.moveTo(0, py)
      ctx.lineTo(w, py)
      ctx.fillText(formatted(dataset.y, yt[i]!), -6, py, inset.left - 27)
    }
    ctx.stroke()
    ctx.strokeStyle = theme.axisBorder
    ctx.strokeRect(0, 0, w, h)
    ctx.textAlign = "center"
    ctx.fillText(axisLabel(dataset.x), w / 2, h + 32, w)
    ctx.save()
    ctx.translate(14 - inset.left, h / 2)
    ctx.rotate(-Math.PI / 2)
    ctx.fillText(axisLabel(dataset.y), 0, 0, h)
    ctx.restore()
  }

  function scatter(data: ScatterDataset, xs: Float64Array, ys: Float64Array) {
    if (data.quadrants) {
      const i = xs.length - 1 - (data.references?.length ?? 0)
      const qx = xs[i]!, qy = ys[i]!
      main.strokeStyle = theme.crosshair
      main.beginPath()
      main.moveTo(qx, 0)
      main.lineTo(qx, h)
      main.moveTo(0, qy)
      main.lineTo(w, qy)
      main.stroke()
      const labels = data.quadrants.labels
      if (labels) {
        main.fillStyle = theme.axisText
        main.textBaseline = "middle"
        main.textAlign = "center"
        if (qy >= 16) {
          if (qx > 8) main.fillText(labels.upperLeft, qx / 2, 10, qx - 8)
          if (w - qx > 8) main.fillText(labels.upperRight, (qx + w) / 2, 10, w - qx - 8)
        }
        if (h - qy >= 16) {
          if (qx > 8) main.fillText(labels.lowerLeft, qx / 2, h - 10, qx - 8)
          if (w - qx > 8) main.fillText(labels.lowerRight, (qx + w) / 2, h - 10, w - qx - 8)
        }
      }
    }
    let start = points.length
    for (const path of data.paths ?? []) {
      main.strokeStyle = concrete(path.color)
      main.lineWidth = path.width ?? 1.8
      main.globalAlpha = path.opacity ?? 1
      main.setLineDash(path.dash ? [...path.dash] : path.dashed ? [5, 4] : [])
      const end = start + path.vertices.length
      if (path.monotone) {
        for (let i = start; i < end; i++) pathGeometry.set([xs[i]!, ys[i]!, Number(i > start)], (i - start) * 3)
        painter.path(main, pathGeometry, 0, path.vertices.length * 3, main.lineWidth, "monotone")
      } else {
        main.beginPath()
        main.moveTo(xs[start]!, ys[start]!)
        for (let i = start + 1; i < end; i++) main.lineTo(xs[i]!, ys[i]!)
        main.stroke()
      }
      start = end
    }
    main.globalAlpha = 1
    main.setLineDash([])
    if (data.references?.length) {
      const first = xs.length - data.references.length
      for (const [index, reference] of data.references.entries()) {
        const px = xs[first + index]!, py = ys[first + index]!
        main.strokeStyle = main.fillStyle = reference.color ? concrete(reference.color) : theme.axisText
        main.lineWidth = 1
        main.setLineDash(reference.dash ? [...reference.dash] : [4, 4])
        main.beginPath()
        if (reference.axis === "x") {
          main.moveTo(px, 0)
          main.lineTo(px, h)
        } else {
          main.moveTo(0, py)
          main.lineTo(w, py)
        }
        main.stroke()
        if (reference.label) {
          main.textAlign = "left"
          main.fillText(reference.label, reference.axis === "x" ? px + 4 : 4, reference.axis === "x" ? 9 : py - 4)
        }
      }
      main.setLineDash([])
    }
    let batchColor = ""
    let batchOpacity = 1
    const flush = () => {
      if (!batchColor) return
      main.fill()
      batchColor = ""
    }
    for (let i = 0; i < points.length; i++) {
      const { point, color, opacity } = points[i]!
      const px = xs[i]!, py = ys[i]!
      const appearance = point.appearance
      if (!appearance && !point.highlight && !point.annotation) {
        if (batchColor !== color || batchOpacity !== opacity) {
          flush()
          batchColor = color
          batchOpacity = opacity
          main.fillStyle = concrete(color)
          main.globalAlpha = opacity
          main.beginPath()
        }
        main.moveTo(px + 3, py)
        main.arc(px, py, 3, 0, 2 * Math.PI)
        continue
      }
      flush()
      const radius = appearance?.radius ?? (point.highlight ? 6 : 3)
      const stroke = appearance?.stroke ?? (point.highlight ? theme.background : undefined)
      main.globalAlpha = opacity
      main.beginPath()
      switch (appearance?.shape) {
        case "square":
          main.rect(px - radius, py - radius, 2 * radius, 2 * radius)
          break
        case "diamond":
          main.moveTo(px - radius, py)
          main.lineTo(px, py - radius)
          main.lineTo(px + radius, py)
          main.lineTo(px, py + radius)
          main.closePath()
          break
        case "cross":
          main.moveTo(px - radius, py)
          main.lineTo(px + radius, py)
          main.moveTo(px, py - radius)
          main.lineTo(px, py + radius)
          break
        default: main.arc(px, py, radius, 0, 2 * Math.PI)
      }
      if (appearance?.fill !== "none" && appearance?.shape !== "cross") {
        main.fillStyle = concrete(appearance?.fill ?? color)
        main.fill()
      }
      if (stroke || appearance?.shape === "cross") {
        main.strokeStyle = concrete(stroke ?? color)
        main.lineWidth = appearance?.width ?? (point.highlight ? 2 : 1)
        main.setLineDash(appearance?.dash ? [...appearance.dash] : [])
        main.stroke()
      }
      if (appearance?.ring) {
        const { radius, color, opacity: ringOpacity, dash } = appearance.ring
        main.globalAlpha = opacity * (ringOpacity ?? 1)
        main.strokeStyle = concrete(color)
        main.lineWidth = 1
        main.setLineDash(dash ? [...dash] : [])
        main.beginPath()
        main.arc(px, py, radius, 0, 2 * Math.PI)
        main.stroke()
      }
      if (point.annotation) {
        const labels = typeof point.annotation === "string" ? [point.annotation] : point.annotation
        main.globalAlpha = 1
        main.fillStyle = concrete(color)
        main.textAlign = px > w / 2 ? "right" : "left"
        labels.forEach((label, line) => main.fillText(label, px + (px > w / 2 ? -9 : 9), Math.max(10, py - 6 - 13 * (labels.length - line - 1)), Math.max(12, w / 2 - 9)))
      }
    }
    flush()
    main.globalAlpha = 1
    main.setLineDash([])
  }

  function histogram(data: HistogramDataset, xs: Float64Array, ys: Float64Array) {
    main.lineWidth = 1
    data.series.forEach((series, cohort) => {
      main.fillStyle = main.strokeStyle = series.color
      main.beginPath()
      for (let i = 0; i < binCount; i++) {
        const top = ys[cohort * binCount + i]!
        if (!(top < h)) continue
        const [left, right] = histogramInterval(data, xs, i)
        main.rect(left, top, right - left, h - top)
      }
      main.globalAlpha = data.series.length > 1 ? 0.33 : 0.62
      main.fill()
      main.globalAlpha = 0.85
      main.stroke()
      main.globalAlpha = 1
    })
    markers.forEach((marker, i) => {
      const px = xs[binCount + 1 + i]!
      if (marker.kind === "observation") {
        const bin = xAxis.bin(binCount + 1, px, data.includeTails ?? false)
        if (bin !== undefined) {
          const [left, right] = histogramInterval(data, xs, bin)
          main.fillStyle = marker.color
          main.globalAlpha = 0.13
          main.fillRect(left, 0, right - left, h)
          main.globalAlpha = 1
        }
      }
      main.strokeStyle = marker.color
      main.lineWidth = marker.kind === "observation" ? 2 : 1.5
      main.setLineDash(marker.kind === "percentile" ? [4, 3] : [])
      main.beginPath()
      main.moveTo(px, 0)
      main.lineTo(px, h)
      main.stroke()
    })
  }

  function outline(index: number, xs: Float64Array, ys: Float64Array, color: string) {
    overlay.strokeStyle = color
    overlay.lineWidth = 1.5
    overlay.beginPath()
    if (dataset.kind === "scatter") {
      overlay.arc(xs[index]!, ys[index]!, points[index]!.point.highlight ? 9 : 6, 0, 2 * Math.PI)
    } else if (index < binCount) {
      const [left, right] = histogramInterval(dataset, xs, index)
      overlay.rect(left, 0, right - left, h)
    } else {
      const px = xs[index + 1]!
      overlay.rect(px - 3, 0, 6, h)
    }
    overlay.stroke()
  }

  function draw() {
    frame = 0
    const nextDpr = window.devicePixelRatio || 1
    const nextWidth = plot.clientWidth, nextHeight = plot.clientHeight
    if (nextWidth <= inset.left + inset.right || nextHeight <= inset.top + inset.bottom) return
    if (nextWidth !== width || nextHeight !== height || nextDpr !== dpr) {
      width = nextWidth
      height = nextHeight
      dpr = nextDpr
      w = width - inset.left - inset.right
      h = height - inset.top - inset.bottom
      for (const ctx of [main, overlay]) sizeLayer(ctx, width, height, dpr)
      xPointer = xAxis.layout_v1(w)
      yPointer = yAxis.layout_v1(h)
      // Custom ticks share the same WASM projection as all data marks.
      const explicitTicks = (axis: StatisticalAxis, size: number, invert: boolean) => {
        if (!axis.ticks) return null
        const handle = new StatisticalAxisHandle(...axis.domain, invert, Float64Array.from(axis.ticks))
        try {
          const pointer = handle.layout_v1(size)
          const projected = new Float64Array(mem.buffer, pointer, axis.ticks.length)
          return Float64Array.from(axis.ticks.flatMap((tick, index) => {
            const position = projected[index]!
            return position >= 0 && position <= size ? [tick, position] : []
          }))
        } finally {
          handle.free()
        }
      }
      const xt = explicitTicks(dataset.x, w, false) ?? xAxis.ticks(w, 74)
      const yt = explicitTicks(dataset.y, h, true) ?? yAxis.ticks(h, 33)
      main.fillStyle = theme.background
      main.fillRect(0, 0, width, height)
      main.save()
      main.translate(inset.left, inset.top)
      grid(main, xt, yt)
      main.beginPath()
      main.rect(0, 0, w, h)
      main.clip()
      if (dataset.kind === "scatter") scatter(dataset, xPixels(), yPixels())
      else histogram(dataset, xPixels(), yPixels())
      main.restore()
    }
    overlay.clearRect(0, 0, width, height)
    overlay.save()
    overlay.translate(inset.left, inset.top)
    overlay.beginPath()
    overlay.rect(0, 0, w, h)
    overlay.clip()
    if (selected !== null) outline(selected, xPixels(), yPixels(), theme.legendTitle)
    if (inspected !== null && inspected !== selected) outline(inspected, xPixels(), yPixels(), theme.eventFill)
    const active = inspected ?? selected
    if (options.renderTooltip && active !== null && dataset.kind === "scatter") {
      const px = xPixels()[active]! + inset.left
      const py = yPixels()[active]! + inset.top
      tip.style.left = px <= width / 2 ? `${px + 12}px` : ""
      tip.style.right = px > width / 2 ? `${width - px + 12}px` : ""
      tip.style.top = `${Math.min(Math.max(2, py - 16), Math.max(2, height - tip.offsetHeight))}px`
    }
    overlay.restore()
  }

  function hit(event: MouseEvent) {
    const box = plot.getBoundingClientRect()
    const px = event.clientX - box.left - inset.left, py = event.clientY - box.top - inset.top
    if (!w || !h || px < 0 || px > w || py < 0 || py > h) return null
    return (dataset.kind === "scatter" ? xAxis.nearest(yAxis, points.length, px, py, 9)
      : xAxis.bin(binCount + 1, px, dataset.includeTails ?? false)) ?? null
  }
  function inspect(index: number | null) {
    if (inspected === index) return
    inspected = index
    announce()
    schedule()
  }
  plot.addEventListener("pointermove", event => inspect(hit(event)), { signal })
  plot.addEventListener("pointerleave", () => inspect(null), { signal })
  plot.addEventListener("blur", () => inspect(null), { signal })
  plot.addEventListener("click", event => select(hit(event)), { signal })
  plot.addEventListener("keydown", event => {
    const offset = steps[event.key]
    if (offset && count) {
      const current = inspected ?? selected ?? (offset > 0 ? -1 : 0)
      inspect((current + offset + count) % count)
    } else if (event.key === "Enter" && inspected !== null) select(inspected)
    else if (event.key === "Escape") select(null)
    else return
    event.preventDefault()
  }, { signal })
  window.addEventListener("resize", schedule, { signal })
  const resize = new ResizeObserver(schedule)
  host.append(root)
  resize.observe(plot)
  announce()
  schedule()

  return {
    view: (): StatisticalView => ({ selected: observation(selected) }),
    dispose() {
      if (signal.aborted) return
      events.abort()
      resize.disconnect()
      cancelAnimationFrame(frame)
      painter.dispose()
      xAxis.free()
      yAxis.free()
      main.canvas.width = overlay.canvas.width = 0
      root.remove()
    },
  }
}
