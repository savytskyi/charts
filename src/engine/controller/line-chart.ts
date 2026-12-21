// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { CHART_FONT_PX, chartFont } from "../render/text.js"
import { LineComparisonHandle } from "../wasm/chart_wasm.js"
import { memory } from "../wasm.js"
import { LinePainter } from "../render/line.js"
import { axisDragFactor, axisFraction, normalizeWheel } from "./wheel.js"
import { validRange, type LinkConnection, type TimeLink, type VisibleTimeRange } from "../link.js"
import { mountTimeMarkers, orderedEvents, type MarkerColors, type TimeEvent } from "./time-markers.js"
import { canvasColors } from "../render/colors.js"
import { drawTimeTickLabels, niceTicks } from "../render/ticks.js"
import type { SessionAxis } from "../session-axis.js"

/** Colors of the comparison chart (Platform defaults: light). */
export interface ComparisonTheme {
  text: string;
  grid: string;
  crosshair: string;
  reference: string;
  series: string;
  warning: string;
  pointFill: string;
  tooltipBackground: string;
  tooltipText: string;
  tooltipBorder: string;
}

export const COMPARISON_LIGHT: ComparisonTheme = {
  text: "#34414a", grid: "#e3e8eb", crosshair: "#69747c", reference: "#586773", series: "#166a80",
  warning: "#a15c00", pointFill: "#fff", tooltipBackground: "white", tooltipText: "#172823", tooltipBorder: "transparent",
}

/** Optional research chart controls that preserve existing call signatures. */
export interface ManualComparisonViewport {
  x?: VisibleTimeRange
  left?: VisibleTimeRange
  right?: VisibleTimeRange
}

export interface ComparisonStyle {
  theme?: ComparisonTheme;
  /** Opt-in price direction for a single elapsed-time line or area. */
  priceDirection?: { up: string; down: string; reference?: number };
  /** Horizontal gridlines and tick labels on each Y axis (default: extent labels only). */
  yTicks?: boolean;
  xDomain?: readonly [number, number];
  hideXTicks?: boolean;
  horizontalBars?: boolean;
  mapLinkedCrosshair?: (coordinate: number) => number | null;
  axisLabels?: Partial<Record<"x" | "left" | "right", string>>;
  axisTicks?: Partial<Record<"left" | "right", readonly number[]>>;
  fixedAxis?: Partial<Record<"left" | "right", readonly [number, number]>>;
  /** React hosts can render richer content in the engine's positioned tooltip. */
  renderTooltip?: (element: HTMLElement, coordinate: number | null, row: number | null) => void;
  onSelect?: (row: number, series?: string) => void;
  onDragRange?: (range: readonly [number, number]) => void;
  /** Per-side tick label format (default: the side's first series formatter). */
  formatAxis?: Partial<Record<"left" | "right", (value: number) => string>>;
  /**
   * Replaces the tooltip lines. `coordinate`: the crosshair coordinate; `row`: the observation coordinate it snapped
   * to (null between observations, or when following a peer at an unobserved time).
   */
  tooltip?: (coordinate: number, row: number | null) => readonly string[];
  /** Event marker palette. */
  markerColors?: MarkerColors;
  /** Called when the visible coordinate range changes: local input, setVisibleTimeRange or a linked chart. */
  onRange?: (range: readonly [number, number]) => void;
  /** Enables direct axis gestures and holds user bounds across controller replacements. */
  manualViewport?: ManualComparisonViewport;
}

/** Elapsed-axis extras. */
export interface ElapsedStyle extends ComparisonStyle {
  /** Calendar-aligned time ticks for the visible range (default: start and end labels). */
  xTicks?: (startMs: number, endMs: number, widthPx: number) => readonly { at: number; label: string }[];
  timeTicks?: ElapsedStyle["xTicks"];
  /**
   * Draw on a linked candlestick chart's session axis instead of elapsed time: every time (data, regions, events,
   * annotations, ticks, ranges, crosshair) is placed at its session position, so it lines up with the candles.
   * Callers keep using UTC ms everywhere; tooltip, onRange and view() report times.
   */
  sessionAxis?: SessionAxis;
}

export interface LineDataset {
  time: BigInt64Array;
  value: Float64Array;
  /** One byte per observation, 0 for missing and 1 for observed. */
  present: Uint8Array;
}

export interface LineOptions {
  unit: string;
  /** Returns the complete value label, including units if desired. */
  formatValue?: (value: number) => string;
  formatTime?: (utcMs: number) => string;
  /** Optional details in row order. Markers are drawn only for present observations. */
  observations?: readonly (NumericObservationStyle | undefined)[];
  color?: string;
  width?: number;
  dash?: readonly number[];
  opacity?: number;
  fillOpacity?: number;
  maxBarWidth?: number;
  bars?: readonly (BarAppearance | undefined)[];
  barRadius?: number | [number, number, number, number];
  splitMissing?: boolean;
  interpolation?: NonNullable<Parameters<LinePainter["path"]>[5]>;
  pointsOnly?: boolean;
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("Canvas 2D unavailable")
  return ctx
}

export type ComparisonSeries<Data = LineDataset> = Omit<LineOptions, "formatTime"> & {
  id: string;
  label: string;
  data: Data;
  axis?: "left" | "right";
  visible?: boolean;
  legend?: boolean;
  endLabel?: string;
} & (
  | { kind?: "line"; stack?: string }
  | { kind: "bar"; stack?: string; lower?: Float64Array }
  | { kind: "area"; baseline?: number; fill?: string }
  /** The lower value at each row. data.value supplies the upper value. */
  | { kind: "band"; lower: Float64Array; fill?: string }
);

export interface AnnotationStyle {
  color?: string;
  opacity?: number;
  dash?: readonly number[];
  width?: number;
}

export interface PointAppearance {
  radius?: number;
  fill?: string;
  stroke?: string;
  width?: number;
  shape?: "circle" | "square" | "diamond" | "triangle" | "cross" | "dash";
}

export interface BarAppearance {
  fill?: string;
  opacity?: number;
  stroke?: string;
  dash?: readonly number[];
  width?: number;
  label?: string;
  error?: { below: number; above: number; color?: string; opacity?: number; cap?: number };
}

export interface TimeRegion {
  startMs: bigint;
  endMs: bigint;
  label: string;
  fill: string;
  opacity?: number;
}

export interface TimeAnnotations {
  horizontal?: readonly (AnnotationStyle & { side?: "left" | "right"; value: number; label: string })[];
  vertical?: readonly (AnnotationStyle & { timeMs: bigint; label: string })[];
  points?: readonly (PointAppearance & { timeMs: bigint; side?: "left" | "right"; value: number; label: string; color?: string })[];
  events?: readonly TimeEvent[];
}

function timedAnnotation<T extends { timeMs: bigint }>(mark: T) {
  const timeMs = Number(mark.timeMs)
  if (!Number.isSafeInteger(timeMs) || Math.abs(timeMs) > 8640000000000000)
    throw new Error("Expected a valid UTC annotation time")
  return { ...mark, timeMs }
}

/** Series on the same side share a unit and a visible-range extent. */
export async function mountLineComparison(host: HTMLElement, series: readonly ComparisonSeries[],
  formatTime?: (utcMs: number) => string, references: ReferenceBaselines = {},
  regions: readonly TimeRegion[] = [], annotations: TimeAnnotations = {}, style: ElapsedStyle = {}) {
  const chart = await mountComparison(host, series.map(s => ({ ...s, data: { ...s.data, x: s.data.time } })),
    { kind: "elapsed", format: formatTime ?? (t => new Date(t).toISOString().replace("T", " ").replace(/(?:\.000)?Z$/, " UTC")),
      ticks: style.xTicks ?? style.timeTicks, session: style.sessionAxis },
    references, regions, annotations, style)
  return {
    setVisible: chart.setVisible, dispose: chart.dispose, resetView: chart.resetView,
    visibleRange: chart.visibleRange, setVisibleRange: chart.setVisibleTimeRange, setVisibleTimeRange: chart.setVisibleTimeRange, setTimeLink: chart.setTimeLink,
    view() {
      const { visibleX: visibleTimeMs, visibleSeries, observations, crosshairTimeMs,
        selectedEvent, linked } = chart.view()
      return { visibleTimeMs, observations: observations.map(({ x, seriesId, index, present }) =>
        ({ seriesId, index, timeMs: String(x), present })), visibleSeries, crosshairTimeMs, selectedEvent, linked }
    },
  }
}

type ComparisonXAxis = { format: (coordinate: number) => string; ticks?: ElapsedStyle["xTicks"] } & (
  | { kind: "elapsed"; session?: SessionAxis }
  | { kind: "numeric" }
  | { kind: "category"; count: number }
);

async function mountComparison(host: HTMLElement, inputSeries: readonly NumericComparisonSeries[], axis: ComparisonXAxis,
  references: ReferenceBaselines = {}, inputRegions: readonly TimeRegion[] = [], inputAnnotations: TimeAnnotations = {},
  style: ComparisonStyle = {}) {
  if (!inputSeries.length) throw new Error("Expected at least one series")
  // Session axis: everything below works in session coordinates; times are converted here and at the boundaries
  // (link group, onRange, tooltip, view, labels).
  const session = axis.kind === "elapsed" ? axis.session : undefined
  const toC = session ? (t: number) => session.coordinate(t) : (t: number) => t
  const toT = session ? (c: number) => session.timeAt(c) : (c: number) => c
  const toCb = (t: bigint) => (session ? BigInt(session.coordinate(Number(t))) : t)
  const series = session ? inputSeries.map(s => ({ ...s, data: { ...s.data, x: BigInt64Array.from(s.data.x, toCb) } })) : inputSeries
  const regions = session ? inputRegions.map(r => ({ ...r, startMs: toCb(r.startMs), endMs: toCb(r.endMs) })) : inputRegions
  const annotations: TimeAnnotations = session ? {
    ...inputAnnotations,
    vertical: inputAnnotations.vertical?.map(m => ({ ...m, timeMs: toCb(m.timeMs) })),
    points: inputAnnotations.points?.map(m => ({ ...m, timeMs: toCb(m.timeMs) })),
    events: inputAnnotations.events?.map(e => ({ ...e, timeMs: toCb(e.timeMs) })),
  } : inputAnnotations
  const theme = style.theme ?? COMPARISON_LIGHT
  const concrete = canvasColors(host)
  const mem = await memory()
  const ids = new Set<string>()
  const units = new Map<boolean, string>()
  const stacks = new Map<string, number>()
  let groupCount = 0
  const lines = series.map(s => {
    if (!s.id || ids.has(s.id)) throw new Error("Expected unique series IDs")
    ids.add(s.id)
    const right = s.axis === "right"
    if (units.has(right) && units.get(right) !== s.unit) throw new Error("A shared axis requires matching units")
    units.set(right, s.unit)
    const stroke = s.width ?? 2, dash = Array.from(s.dash ?? [])
    if (!Number.isFinite(stroke) || stroke <= 0 || dash.some(n => !Number.isFinite(n) || n < 0))
      throw new Error("Invalid line style")
    let group: number | undefined
    if (s.kind === "bar") {
      group = s.stack === undefined ? undefined : stacks.get(s.stack)
      if (group === undefined) {
        group = groupCount++
        if (s.stack !== undefined) stacks.set(s.stack, group)
      }
    }
    const filled = s.kind === "area" || s.kind === "band"
    const lower = s.kind === "band" ? s.lower.slice() : undefined
    const observations = s.observations
    if (observations && observations.length !== s.data.x.length)
      throw new Error("Expected observation details to align with series rows")
    const marks = observations?.flatMap((observation, i) => observation?.marker && s.data.present[i] ? [{
      x: Number(s.data.x[i]), value: s.data.value[i]!, marker: observation.marker,
    }] : [])
    const bars = s.bars?.map(point => point && ({
      ...point, fill: point.fill && concrete(point.fill), stroke: point.stroke && concrete(point.stroke),
    }))
    return { group, filled, lower, fill: filled ? concrete(s.fill ?? s.color ?? "rgba(22, 106, 128, 0.25)") : undefined,
      id: s.id, label: s.label, color: s.color && concrete(s.color), right, stroke, dash, visible: s.visible ?? true,
      barRadius: s.barRadius, bars, splitMissing: s.splitMissing !== false,
      opacity: (s.opacity ?? 1) * (filled ? s.fillOpacity ?? 1 : 1), maxBarWidth: s.maxBarWidth ?? Infinity, interpolation: s.interpolation, pointsOnly: s.pointsOnly,
      endLabel: s.endLabel,
      lastX: Number(s.data.x.at(-1)), lastValue: s.data.present.at(-1) ? s.data.value.at(-1) : undefined,
      details: observations?.map(observation => observation?.detail),
      marks,
      rowIndex: s.splitMissing === false && !filled && group === undefined
        ? Array.from(s.data.present.keys()).filter(index => s.data.present[index]) : undefined,
      value: s.data.value.slice(), present: s.data.present.slice(),
      format: s.formatValue ?? ((v: number) => v.toLocaleString() + " " + s.unit) }
  })
  const price = series[0]!
  const direction = style.priceDirection
  const priceRows = direction && axis.kind === "elapsed" && series.length === 1 &&
    (price.kind === undefined || price.kind === "line" || price.kind === "area") && !price.pointsOnly
    ? Array.from(price.data.present.keys()).filter(row => price.data.present[row]) : undefined
  function priceDirection(start: number, end: number) {
    if (!priceRows?.length || !direction) return undefined
    const bound = (x: number, inclusive: boolean) => {
      let lo = 0, hi = priceRows.length
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2)
        const coordinate = Number(price.data.x[priceRows[mid]!]!)
        if (coordinate < x || (inclusive && coordinate === x)) lo = mid + 1
        else hi = mid
      }
      return lo
    }
    const first = bound(start, false), last = bound(end, true) - 1
    if (last < first) return undefined
    const reference = direction.reference ?? references[price.axis ?? "left"]
    if (reference === undefined && first === last) return undefined
    const change = price.data.value[priceRows[last]!]! - (reference ?? price.data.value[priceRows[first]!]!)
    return change > 0 ? direction.up : change < 0 ? direction.down : undefined
  }
  const paintRank = (i: number) => lines[i]!.filled ? 0 : lines[i]!.group !== undefined ? 1 : 2
  const order = lines.map((_, i) => i).sort((a, b) => paintRank(a) - paintRank(b))
  const periods = regions.map(region => ({ ...region, fill: concrete(region.fill) }))
  const horizontal = annotations.horizontal?.map(mark => ({ ...mark })) ?? []
  const vertical = annotations.vertical?.map(timedAnnotation) ?? []
  const points = annotations.points?.map(timedAnnotation) ?? []
  if (points.some(mark => !Number.isFinite(mark.value))) throw new Error("Expected finite annotation values")
  const timeEvents = orderedEvents(annotations.events ?? [])
  const main = document.createElement("canvas"), overlay = document.createElement("canvas")
  const ctx = context2d(main), cursor = context2d(overlay)
  const painter = new LinePainter(ctx)
  const core = new LineComparisonHandle()
  try {
    if (axis.kind === "numeric") core.set_numeric_axis()
    if (axis.kind === "category") core.set_category_axis(axis.count)
    for (const [i, line] of lines.entries()) {
      const x = series[i]!.data.x
      if (line.splitMissing || line.filled || line.group !== undefined) {
        core.add(x, line.value, line.present, line.right, line.visible)
      } else {
        const keep = (_: number | bigint, row: number) => Boolean(line.present[row])
        const included = line.present.filter(Boolean)
        if (included.length) core.add(x.filter(keep), line.value.filter(keep), included, line.right, line.visible)
        else core.add(x, line.value, line.present, line.right, line.visible)
      }
    }
    for (const [i, line] of lines.entries()) {
      const spec = series[i]!
      if (line.group !== undefined) {
        if (spec.kind === "bar" && spec.lower) core.configure_floating_bar(i, line.group, spec.lower)
        else core.configure_bar(i, line.group)
        line.bars?.forEach((bar, row) => {
          if (!bar?.error || !line.present[row]) return
          core.add_horizontal_annotation(line.right, line.value[row]! - bar.error.below)
          core.add_horizontal_annotation(line.right, line.value[row]! + bar.error.above)
        })
      }
      else if (spec.kind === "area") core.configure_area(i, spec.baseline ?? 0)
      else if (line.lower) core.configure_band(i, line.lower)
    }
    for (const period of periods) core.add_region(period.startMs, period.endMs)
    if (timeEvents.length) core.set_event_times(BigInt64Array.from(timeEvents, event => event.timeMs))
    for (const mark of horizontal) core.add_horizontal_annotation(mark.side === "right", mark.value)
    if (references.x !== undefined && !Number.isFinite(references.x))
      throw new Error("Expected a finite horizontal-axis reference")
    for (const side of ["left", "right"] as const) {
      const fixed = style.fixedAxis?.[side]
      if (fixed) core.set_fixed_axis(side === "right", ...fixed)
      const value = references[side]
      if (value === undefined) continue
      if (!Number.isFinite(value)) throw new Error("Expected a finite reference baseline")
      core.set_reference(side === "right", value)
    }
    if (style.xDomain) {
      const [start, end] = style.xDomain
      if (!validRange([start, end])) throw new Error("Expected increasing finite horizontal bounds")
      core.set_navigation_domain(toC(start), toC(end))
      core.set_visible_time(toC(start), toC(end))
    }
  } catch (error) {
    core.free()
    throw error
  }
  const formatX = session ? (c: number) => axis.format(toT(c)) : axis.format
  const plot = document.createElement("div")
  plot.tabIndex = 0
  plot.setAttribute("role", "group")
  const names = series.map(line => line.label).filter(Boolean)
  const title = names.length ? names.join(" / ") : series[0]!.unit
  plot.setAttribute("aria-label", title + ". Left and Right inspect observations. Home and End inspect the edges. Enter selects. Escape clears.")
  plot.style.cssText = "position:relative;width:100%;height:100%;touch-action:none;overflow:hidden"
  for (const canvas of [main, overlay]) {
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none"
    canvas.setAttribute("aria-hidden", "true")
    plot.append(canvas)
  }
  const tip = document.createElement(style.renderTooltip ? "div" : "output")
  tip.hidden = true
  tip.style.cssText = `position:absolute;top:2px;left:6px;max-width:min(26rem,70%);padding:4px 8px;border-radius:6px;`
    + `white-space:pre-line;font:12px/1.45 system-ui;background:${theme.tooltipBackground};color:${theme.tooltipText};`
    + `border:1px solid ${theme.tooltipBorder};pointer-events:none;z-index:1`
  if (style.renderTooltip) tip.style.cssText = "position:absolute;top:2px;max-width:85%;pointer-events:none;z-index:1"
  tip.className = "chart-tooltip"
  plot.append(tip)
  host.append(plot)
  const events = new AbortController(),
    { signal } = events
  const range = (): [number, number] => [core.time_at(0), core.time_at(1)]
  /** The visible range in caller units (UTC ms on a session axis). */
  const rangeOut = (): [number, number] => (session ? [session.time(core.time_at(0) / session.unit), session.time(core.time_at(1) / session.unit)] : range())
  const domain = rangeOut()
  const range0 = range()
  const manual = style.manualViewport
  let axisGesture: { side: "x" | "left" | "right"; x: number; y: number; range: VisibleTimeRange } | null = null
  let link: LinkConnection | undefined
  let group: TimeLink | undefined
  let peerCrosshair: number | null = null
  let crosshair: number | null = null
  let publishCursor = false
  let vertices = new Float64Array(mem.buffer)
  const horizontalBars = Boolean(style.horizontalBars)
  const hasEndLabels = lines.some(line => Boolean(line.endLabel))
  let frame = 0,
    dirty = true,
    fullWidth = 0,
    fullHeight = 0,
    w = 0,
    h = 0,
    dpr = 0
  let pointer: { x: number; y: number; eventTime: number | null } | null = null,
    drag: number | null = null
  let hover: number | null = null
  let keyboard: number | null = null
  let selected: number | null = null
  let downX: number | null = null
  const markers = timeEvents.length ? mountTimeMarkers(plot, timeEvents, formatX, () => {
    selected = null
  }, style.markerColors) : undefined
  const top = 22
  const axisTitleHeight = style.axisLabels?.x ? 14 : 0
  const bottom = () => horizontalBars ? Math.min(115, Math.max(50, Math.round(fullWidth * 0.33))) : 24 + axisTitleHeight
  function schedule(mainDirty: boolean) {
    if (signal.aborted) return
    dirty ||= mainDirty
    if (!frame) frame = requestAnimationFrame(draw)
  }
  function hit(x: number) {
    return core.hit(x / w) ?? null
  }
  function annotation(x: number, y: number, dx: number, dy: number, label: string,
    textX: number, textY: number, align: CanvasTextAlign, appearance: AnnotationStyle) {
    ctx.save()
    ctx.strokeStyle = ctx.fillStyle = appearance.color ? concrete(appearance.color) : theme.reference
    ctx.lineWidth = appearance.width ?? 1
    ctx.globalAlpha = appearance.opacity ?? 1
    ctx.setLineDash(appearance.dash ? [...appearance.dash] : [4, 4])
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + dx, y + dy)
    if (appearance.width !== 0) ctx.stroke()
    ctx.textAlign = align
    if (label) ctx.fillText(label, textX, textY, Math.max(1, align === "right" ? textX : w - textX))
    ctx.restore()
  }
  function pointPosition(coordinate: number, value: number, right: boolean, height: number) {
    const fraction = core.fraction_at(coordinate)
    if (fraction < 0 || fraction > 1) return
    const y = core.value_y(right, value, height)
    if (y === undefined || !Number.isFinite(y) || y < 0 || y > height) return
    return { fraction, x: fraction * w, y }
  }
  function drawPoint(x: number, y: number, color: string, marker: PointAppearance = {}) {
    const radius = marker.radius ?? 3
    const cy = top + y
    ctx.save()
    ctx.beginPath()
    if (marker.shape === "square") ctx.rect(x - radius, cy - radius, radius * 2, radius * 2)
    else if (marker.shape === "diamond") {
      ctx.moveTo(x, cy - radius)
      ctx.lineTo(x + radius, cy)
      ctx.lineTo(x, cy + radius)
      ctx.lineTo(x - radius, cy)
      ctx.closePath()
    } else if (marker.shape === "triangle") {
      ctx.moveTo(x, cy - radius)
      ctx.lineTo(x + radius, cy + radius)
      ctx.lineTo(x - radius, cy + radius)
      ctx.closePath()
    } else if (marker.shape === "dash") ctx.rect(x - radius, cy - 1, radius * 2, 2)
    else if (marker.shape === "cross") {
      ctx.moveTo(x - radius, cy)
      ctx.lineTo(x + radius, cy)
      ctx.moveTo(x, cy - radius)
      ctx.lineTo(x, cy + radius)
    } else ctx.arc(x, cy, radius, 0, 2 * Math.PI)
    if (marker.fill !== "none" && marker.shape !== "cross") {
      ctx.fillStyle = marker.fill ? concrete(marker.fill) : color
      ctx.fill()
    }
    if (marker.stroke || marker.shape === "cross") {
      ctx.strokeStyle = marker.stroke ? concrete(marker.stroke) : color
      ctx.lineWidth = marker.width ?? 1.5
      ctx.stroke()
    }
    ctx.restore()
  }
  function drawXAxis() {
    if (style.hideXTicks) return
    if (horizontalBars && axis.kind === "category") {
      const first = Math.max(0, Math.ceil(core.time_at(0)))
      const last = Math.min(axis.count - 1, Math.floor(core.time_at(1)))
      const step = Math.max(1, Math.ceil((last - first + 1) * 13 / Math.max(1, w)))
      for (let i = first; i <= last; i += step) {
        const at = core.fraction_at(i) * w
        ctx.save()
        ctx.translate(at + 4, h - bottom() + 6)
        ctx.rotate(-Math.PI / 2)
        ctx.textAlign = "right"
        ctx.fillText(formatX(i), 0, 0, Math.max(1, bottom() - 9))
        ctx.restore()
      }
      return
    }
    if (axis.ticks) {
      const ticks = axis.ticks(toT(core.time_at(0)), toT(core.time_at(1)), w).map(tick => ({ ...tick, at: toC(tick.at) }))
      drawTimeTickLabels(ctx, ticks, at => core.fraction_at(at) * w, 0, w,
        h - 20 - axisTitleHeight, h - 3 - axisTitleHeight)
      return
    }
    if (axis.kind === "elapsed") {
      ctx.textAlign = "left"
      ctx.fillText(formatX(core.time_at(0)), 4, h - 3 - axisTitleHeight)
      ctx.textAlign = "right"
      ctx.fillText(formatX(core.time_at(1)), w - 4, h - 3 - axisTitleHeight)
      return
    }
    const first = core.x_ticks_v1(w) / Float64Array.BYTES_PER_ELEMENT
    const end = first + core.words()
    ctx.textAlign = "center"
    let previousRight = -Infinity
    for (let i = first; i < end; i++) {
      if (vertices.buffer !== mem.buffer) vertices = new Float64Array(mem.buffer)
      const coordinate = vertices[i]!
      const x = core.fraction_at(coordinate) * w
      ctx.fillRect(x, h - 20 - axisTitleHeight, 1, 4)
      const label = formatX(coordinate)
      const available = Math.max(1, w - 8)
      const half = Math.min(ctx.measureText(label).width, available) / 2
      const center = Math.min(w - 4 - half, Math.max(4 + half, x))
      if (center - half < previousRight + 6) continue
      ctx.fillText(label, center, h - 3 - axisTitleHeight, available)
      previousRight = center + half
    }
  }
  function draw() {
    frame = 0
    const width = plot.clientWidth,
      height = plot.clientHeight
    const ratio = window.devicePixelRatio || 1
    if (width !== fullWidth || height !== fullHeight || ratio !== dpr) {
      fullWidth = width
      fullHeight = height
      w = horizontalBars ? Math.max(0, height - 23) : width - (hasEndLabels ? Math.min(80, Math.round(width / 4)) : 0)
      h = horizontalBars ? width : height
      dpr = ratio
      dirty = true
      for (const c of [main, overlay]) {
        c.width = Math.round(fullWidth * dpr)
        c.height = Math.round(fullHeight * dpr)
      }
      for (const context of [ctx, cursor]) {
        if (horizontalBars) context.setTransform(0, dpr, -dpr, 0, width * dpr, 0)
        else context.setTransform(dpr, 0, 0, dpr, 0, 0)
      }
    }
    const ph = Math.max(0, h - top - bottom())
    const mainDirty = dirty
    if (mainDirty) {
      dirty = false
      core.autoscale()
      ctx.clearRect(0, 0, horizontalBars ? fullHeight : fullWidth, h)
      if (periods.length) {
        const first = core.regions_v1(w) / Float64Array.BYTES_PER_ELEMENT
        if (vertices.buffer !== mem.buffer) vertices = new Float64Array(mem.buffer)
        for (const [i, period] of periods.entries()) {
          const offset = first + 2 * i
          ctx.fillStyle = period.fill
          ctx.globalAlpha = period.opacity ?? 1
          ctx.fillRect(vertices[offset]!, top, vertices[offset + 1]!, ph)
        }
        ctx.globalAlpha = 1
      }
      const yTickSides: { right: boolean; ticks: readonly number[]; format: (v: number) => string }[] = []
      if (style.yTicks && ph > 0) {
        ctx.save()
        ctx.strokeStyle = theme.grid
        ctx.lineWidth = 1
        ctx.setLineDash([3, 5])
        let gridDrawn = false
        for (const right of units.keys()) {
          const line = lines.find(l => l.visible && l.right === right)
          const high = core.extent(right, true), low = core.extent(right, false)
          if (!line || !Number.isFinite(high) || !Number.isFinite(low)) continue
          const ticks = style.axisTicks?.[right ? "right" : "left"] ?? niceTicks(low, high, Math.max(2, Math.floor(ph / 46)))
          yTickSides.push({ right, ticks, format: style.formatAxis?.[right ? "right" : "left"] ?? line.format })
          if (gridDrawn) continue
          gridDrawn = true
          ctx.beginPath()
          for (const value of ticks) {
            const y = core.value_y(right, value, ph)
            if (y === undefined || y < 0 || y > ph) continue
            ctx.moveTo(0, top + Math.round(y) + 0.5)
            ctx.lineTo(w, top + Math.round(y) + 0.5)
          }
          ctx.stroke()
        }
        ctx.restore()
      }
      const priceColor = priceDirection(...range())
      if (priceRows) plot.dataset.priceColor = priceColor ?? price.color ?? theme.series
      let pathCtx = ctx
      for (const index of order) {
        const line = lines[index]!
        if (!line.visible || line.pointsOnly) continue
        const { stroke, dash } = line
        const bar = line.group !== undefined
        const ptr = line.filled ? core.fills_v1(index, w, ph)
          : bar ? (line.bars ? core.styled_rectangles_v1(index, w, ph) : core.rectangles_v1(index, w, ph))
          : core.vertices_v1(index, w, ph)
        if (vertices.buffer !== mem.buffer) vertices = new Float64Array(mem.buffer)
        const first = ptr / Float64Array.BYTES_PER_ELEMENT
        const end = first + core.words()
        if (!bar && pathCtx === ctx && end - first > (line.filled ? 4 : 3) * w) pathCtx = painter.begin(dpr)
        pathCtx.save()
        pathCtx.translate(0, top)
        pathCtx.beginPath()
        pathCtx.rect(0, 0, w, ph)
        pathCtx.clip()
        pathCtx.strokeStyle = priceColor ?? line.color ?? theme.series
        pathCtx.fillStyle = priceColor && line.filled ? priceColor : line.fill ?? pathCtx.strokeStyle
        pathCtx.lineWidth = stroke
        pathCtx.globalAlpha = priceColor && line.filled ? 0.12 : line.opacity
        pathCtx.setLineDash(dash)
        if (bar) {
          const stride = line.bars ? 5 : 4
          for (let i = first; i < end; i += stride) {
            const slot = vertices[i + 2]!
            const width = Math.min(slot, line.maxBarWidth)
            const x = vertices[i]! + (slot - width) / 2
            const y = vertices[i + 1]!, height = vertices[i + 3]!
            const point = line.bars?.[vertices[i + 4]!]
            pathCtx.fillStyle = point?.fill ?? line.color ?? theme.series
            pathCtx.globalAlpha = line.opacity * (point?.opacity ?? 1)
            if (line.barRadius || point?.stroke) {
              pathCtx.beginPath()
              pathCtx.roundRect(x, y, width, height, line.barRadius ?? 0)
              pathCtx.fill()
              if (point?.stroke) {
                pathCtx.strokeStyle = point.stroke
                pathCtx.setLineDash(point.dash ? [...point.dash] : [])
                pathCtx.lineWidth = point.width ?? 1
                pathCtx.stroke()
              }
            } else pathCtx.fillRect(x, y, width, height)
            if (point?.error) {
              const value = line.value[vertices[i + 4]!]!
              const high = core.value_y(line.right, value + point.error.above, ph)
              const low = core.value_y(line.right, value - point.error.below, ph)
              if (high !== undefined && low !== undefined) {
                const center = x + width / 2, cap = point.error.cap ?? 4
                pathCtx.strokeStyle = point.error.color ? concrete(point.error.color) : theme.text
                pathCtx.globalAlpha = point.error.opacity ?? 1
                pathCtx.lineWidth = 1
                pathCtx.setLineDash([])
                pathCtx.beginPath()
                pathCtx.moveTo(center, low)
                pathCtx.lineTo(center, high)
                pathCtx.moveTo(center - cap, low)
                pathCtx.lineTo(center + cap, low)
                pathCtx.moveTo(center - cap, high)
                pathCtx.lineTo(center + cap, high)
                pathCtx.stroke()
              }
            }
            if (point?.label) {
              pathCtx.fillStyle = theme.text
              pathCtx.textAlign = "center"
              if (horizontalBars) {
                const positive = line.value[vertices[i + 4]!]! >= 0
                pathCtx.save()
                pathCtx.translate(x + width / 2 + 4, positive ? y - 4 : y + height + 4)
                pathCtx.rotate(-Math.PI / 2)
                pathCtx.textAlign = positive ? "left" : "right"
                pathCtx.fillText(point.label, 0, 0)
                pathCtx.restore()
              } else pathCtx.fillText(point.label, x + width / 2, y - 4)
            }
          }
        } else if (line.filled) painter.fill(pathCtx, vertices, first, end)
        else painter.path(pathCtx, vertices, first, end, stroke, line.interpolation)
        pathCtx.restore()
      }
      painter.finish(pathCtx)
      ctx.font = chartFont(CHART_FONT_PX)
      ctx.fillStyle = theme.text
      // Tick labels sit inside the plot over the series: a halo in the panel color keeps them legible on bars.
      ctx.strokeStyle = theme.pointFill
      ctx.lineWidth = 3
      ctx.lineJoin = "round"
      for (const side of yTickSides) {
        ctx.textAlign = side.right ? "right" : "left"
        const x = side.right ? w - (style.axisLabels?.right ? 18 : 4) : style.axisLabels?.left ? 18 : 4
        for (const value of side.ticks) {
          const y = core.value_y(side.right, value, ph)
          if (y === undefined || y < 0 || y > ph) continue
          const label = side.format(value)
          if (horizontalBars) {
            ctx.save()
            ctx.translate(w + 14, top + y)
            ctx.rotate(-Math.PI / 2)
            ctx.textAlign = "center"
            ctx.fillText(label, 0, 0, 64)
            ctx.restore()
          } else if (y >= 10) {
            ctx.strokeText(label, x, top + y - 3)
            ctx.fillText(label, x, top + y - 3)
          }
        }
      }
      for (const right of units.keys()) {
        const line = lines.find(l => l.visible && l.right === right)
        const high = core.extent(right, true)
        if (!line || !Number.isFinite(high)) continue
        if (references[right ? "right" : "left"] !== undefined) {
          const y = core.reference_y(right, ph)
          if (y !== undefined) {
            ctx.save()
            ctx.strokeStyle = line.color ?? theme.reference
            ctx.setLineDash([4, 4])
            ctx.beginPath()
            ctx.moveTo(0, top + y)
            ctx.lineTo(w, top + y)
            ctx.stroke()
            ctx.restore()
          }
        }
        if (yTickSides.length) continue
        ctx.textAlign = right ? "right" : "left"
        const x = right ? w - 4 : 4
        ctx.fillText(line.format(high), x, top - 5)
        ctx.fillText(line.format(core.extent(right, false)), x, top + ph - 4)
      }
      if (references.x !== undefined) {
        const fraction = core.fraction_at(references.x)
        if (fraction >= 0 && fraction <= 1) {
          const x = fraction * w
          ctx.save()
          ctx.strokeStyle = theme.reference
          ctx.setLineDash([4, 4])
          ctx.beginPath()
          ctx.moveTo(x, top)
          ctx.lineTo(x, top + ph)
          ctx.stroke()
          ctx.textAlign = fraction > 0.5 ? "right" : "left"
          ctx.fillText(formatX(references.x), x, top + 12)
          ctx.restore()
        }
      }
      for (const mark of horizontal) {
        const right = mark.side === "right"
        const y = core.value_y(right, mark.value, ph)
        if (y === undefined) continue
        annotation(0, top + y, w, 0, mark.label, right ? w - 4 : 4,
          top + Math.max(12, y - 4), right ? "right" : "left", mark)
      }
      for (const mark of vertical) {
        const f = core.fraction_at(mark.timeMs)
        if (f < 0 || f > 1) continue
        const x = f * w
        annotation(x, top, 0, ph, mark.label, f > 0.5 ? x - 4 : x + 4,
          top + 12, f > 0.5 ? "right" : "left", mark)
      }
      for (const line of lines) {
        if (!line.visible || !line.marks?.length) continue
        ctx.save()
        for (const mark of line.marks) {
          const position = pointPosition(mark.x, mark.value, line.right, ph)
          const color = mark.marker === "warning" ? theme.warning : line.color ?? theme.series
          const appearance = typeof mark.marker === "object" ? mark.marker
            : mark.marker === "filled" ? {} : { fill: theme.pointFill, stroke: color }
          if (position) drawPoint(position.x, position.y, color, appearance)
        }
        ctx.restore()
      }
      for (const mark of points) {
        const position = pointPosition(mark.timeMs, mark.value, mark.side === "right", ph)
        if (!position) continue
        const { fraction: f, x, y } = position
        ctx.save()
        const color = mark.color ? concrete(mark.color) : theme.text
        drawPoint(x, y, color, mark)
        ctx.fillStyle = color
        ctx.textAlign = f > 0.5 ? "right" : "left"
        ctx.fillText(mark.label, x + (f > 0.5 ? -6 : 6), top + Math.max(12, y - 4), Math.max(1, w / 2 - 6))
        ctx.restore()
      }
      if (hasEndLabels) {
        const labels = lines.flatMap(line => {
          if (!line.visible || !line.endLabel || line.lastValue === undefined) return []
          const position = pointPosition(line.lastX, line.lastValue, line.right, ph)
          return position ? [{ ...position, name: line.endLabel, color: line.color ?? theme.text }] : []
        }).sort((a, b) => a.y - b.y)
        ctx.textAlign = "left"
        let previous = 0
        labels.forEach(({ y, name, color }, index) => {
          const labelY = Math.max(previous + 11, Math.min(top + y + 3, top + ph - (labels.length - index - 1) * 11))
          ctx.fillStyle = color
          ctx.fillText(name, w + 4, labelY, Math.max(1, fullWidth - w - 7))
          previous = labelY
        })
      }
      if (markers) {
        const first = core.event_groups_v1(ph >= 24 ? w : 0, 24) / Float64Array.BYTES_PER_ELEMENT
        if (vertices.buffer !== mem.buffer) vertices = new Float64Array(mem.buffer)
        markers.draw(vertices, first, first + core.words(), top + ph - 12)
      }
      drawXAxis()
      ctx.save()
      ctx.textAlign = "center"
      if (style.axisLabels?.x) ctx.fillText(style.axisLabels.x, w / 2, h - 2, w)
      if (!horizontalBars) {
        for (const right of units.keys()) {
          const label = right ? style.axisLabels?.right : style.axisLabels?.left
          if (!label || ph < 12) continue
          ctx.save()
          ctx.translate(right ? w - 4 : 12, top + ph / 2)
          ctx.rotate(right ? Math.PI / 2 : -Math.PI / 2)
          ctx.fillText(label, 0, 0, ph)
          ctx.restore()
        }
      }
      ctx.restore()
    }
    cursor.clearRect(0, 0, horizontalBars ? fullHeight : fullWidth, h)
    if (style.onDragRange && downX !== null && pointer && Math.abs(pointer.x - downX) >= 3) {
      cursor.save()
      cursor.globalAlpha = 0.15
      cursor.fillStyle = theme.crosshair
      cursor.fillRect(Math.min(downX, pointer.x), top, Math.abs(pointer.x - downX), ph)
      cursor.restore()
    }
    const keyTime = keyboard
    if (keyTime !== null && (core.fraction_at(keyTime) < 0 || core.fraction_at(keyTime) > 1 ||
        (axis.kind !== "category" && !lines.some((line, i) => line.visible && core.row(i, BigInt(keyTime)) !== undefined)))) {
      keyboard = null
      publishCursor = !!link
    }
    hover = null
    crosshair = null
    tip.hidden = true
    const local = pointer && w && ph && pointer.x >= 0 && pointer.x <= w
      && pointer.y >= top && pointer.y <= top + ph ? pointer : null
    if (local) hover = local.eventTime ?? hit(local.x)
    const t = keyboard ?? (local ? hover ?? core.time_at(local.x / w) : peerCrosshair)
    if (link && (publishCursor || (mainDirty && pointer))) {
      publishCursor = false
      if (local || keyboard !== null) peerCrosshair = null
      link.crosshair(local || keyboard !== null ? (t === null ? null : toT(t)) : null)
      if (signal.aborted) return
    }
    if (t === null || !w || !ph) return
    const x = local && hover === null ? local.x : core.fraction_at(t) * w
    if (x < 0 || x > w) return
    crosshair = t
    if (!local && Number.isInteger(t)) hover = t
    cursor.strokeStyle = theme.crosshair
    cursor.setLineDash([3, 3])
    cursor.beginPath()
    cursor.moveTo(x, top)
    cursor.lineTo(x, top + ph)
    if (local) {
      cursor.moveTo(0, local.y)
      cursor.lineTo(w, local.y)
    }
    cursor.stroke()
    if (style.renderTooltip) {
      style.renderTooltip(tip, toT(t), hover === null ? null : toT(hover))
    } else {
      const custom = style.tooltip?.(toT(t), hover === null ? null : toT(hover))
      if (signal.aborted) return
      const labels = custom ? [...custom] : [formatX(t)]
      if (custom) {
        // Caller-supplied lines (e.g. as-of values).
      } else if (hover === null) labels.push("No observation in view")
      else for (const [i, line] of lines.entries()) {
        if (!line.visible) continue
        const coreRow = core.row(i, BigInt(hover))
        const row = coreRow === undefined ? undefined : line.rowIndex?.[coreRow] ?? coreRow
        const label = row === undefined ? "No observation" : !line.present[row] ? "Missing"
          : line.lower ? line.format(line.lower[row]!) + " – " + line.format(line.value[row]!)
          : line.format(line.value[row]!)
        labels.push(line.label ? line.label + " · " + label : label)
        const detail = row === undefined ? undefined : line.details?.[row]
        if (detail) labels.push(detail)
      }
      if (periods.length) {
        const cursorTime = local ? core.time_at(local.x / w) : t
        for (const period of periods) {
          if (cursorTime >= Number(period.startMs) && cursorTime < Number(period.endMs)) labels.push(period.label)
        }
      }
      tip.textContent = labels.join("\n")
    }
    tip.hidden = false
    // Beside the crosshair, on the side with more room.
    if (horizontalBars) {
      tip.style.top = `${Math.min(x + 12, Math.max(4, fullHeight - 84))}px`
      tip.style.left = `${Math.floor(fullWidth / 3)}px`
    } else if (x > w / 2) {
      tip.style.left = ""
      tip.style.right = Math.max(4, w - x + 10) + "px"
    } else {
      tip.style.right = ""
      tip.style.left = Math.min(w - 40, x + 10) + "px"
    }
  }
  function barAt(x: number, y: number) {
    const ph = Math.max(0, h - top - bottom())
    for (const index of order.slice().reverse()) {
      const line = lines[index]!
      if (!line.visible || line.group === undefined) continue
      const first = core.styled_rectangles_v1(index, w, ph) / Float64Array.BYTES_PER_ELEMENT
      if (vertices.buffer !== mem.buffer) vertices = new Float64Array(mem.buffer)
      const end = first + core.words()
      for (let i = first; i < end; i += 5) {
        const slot = vertices[i + 2]!
        const width = Math.min(slot, line.maxBarWidth)
        const left = vertices[i]! + (slot - width) / 2
        const base = vertices[i + 1]!
        if (x >= left && x <= left + width && y >= base && y <= base + vertices[i + 3]!) {
          const row = vertices[i + 4]!
          return { id: line.id, coordinate: Number(series[index]!.data.x[row]) }
        }
      }
    }
  }
  function locate(e: MouseEvent) {
    const bounds = plot.getBoundingClientRect()
    const eventTime = markers && e.target instanceof HTMLButtonElement ? e.target.dataset.timeMs : undefined
    const x = e.clientX - bounds.left, y = e.clientY - bounds.top
    return { x: horizontalBars ? y : x, y: horizontalBars ? fullWidth - x : y,
      eventTime: eventTime === undefined ? null : Number(eventTime) }
  }
  function navigate(anchor: number, factor: number, shift: number) {
    const before = rangeOut()
    core.navigate(anchor, factor, shift)
    const after = rangeOut()
    if (manual && (after[0] !== before[0] || after[1] !== before[1])) manual.x = after
    publishRange()
  }
  function publishRange() {
    const range = rangeOut()
    link?.range(range)
    if (!signal.aborted) style.onRange?.(range)
  }
  function axisAt({ x, y }: { x: number; y: number }) {
    if (!manual || horizontalBars || y < top) return
    if (y > h - bottom() && !style.hideXTicks) return "x"
    if (x < Math.min(46, w / 6) && units.has(false)) return "left"
    if (x > w - Math.min(46, w / 6) && units.has(true)) return "right"
  }
  function yRange(side: "left" | "right"): VisibleTimeRange {
    return [core.extent(side === "right", false), core.extent(side === "right", true)]
  }
  function setY(side: "left" | "right", span: VisibleTimeRange | undefined) {
    if (!manual) return
    const base = span ?? style.fixedAxis?.[side]
    if (base) {
      if (!Number.isFinite(base[0]) || !Number.isFinite(base[1]) || base[0] >= base[1]) return
      core.set_fixed_axis(side === "right", ...base)
    } else core.clear_fixed_axis(side === "right")
    manual[side] = span
    schedule(true)
  }
  function scaleRange([low, high]: VisibleTimeRange, anchor: number, factor: number): VisibleTimeRange {
    const change = (high - low) * (1 - factor)
    return [low + change * anchor, high - change * (1 - anchor)]
  }
  function resetX() {
    if (manual) manual.x = undefined
    if (applyRange(domain)) publishRange()
  }
  function resetView() {
    if (signal.aborted) return
    resetX()
    setY("left", undefined)
    setY("right", undefined)
  }
  function applyRange(range: VisibleTimeRange): boolean {
    if (signal.aborted || !validRange(range)) return false
    const [start, end] = range
    const [c0, c1] = session ? [session.logical(start) * session.unit, session.logical(end) * session.unit] : range
    if (!(c1 - c0 >= 1)) return false
    if (core.set_visible_time(c0, c1)) schedule(true)
    return true
  }
  function applyCrosshair(timeMs: number | null) {
    const mapped = timeMs != null && style.mapLinkedCrosshair ? style.mapLinkedCrosshair(timeMs) : timeMs
    const c = mapped === null ? null : toC(mapped)
    if (peerCrosshair === c) return
    peerCrosshair = c
    schedule(false)
  }
  function setTimeLink(next?: TimeLink) {
    if (signal.aborted || next === group) return
    link?.disconnect()
    link = undefined
    group = next
    applyCrosshair(null)
    if (next) {
      const connection = next.connect({
        domain, range: rangeOut, applyCrosshair,
        applyRange: range => {
          if (applyRange(range)) {
            if (manual) manual.x = rangeOut()
            style.onRange?.(rangeOut())
          }
        },
        applyDomain: ([start, end]) => {
          if (signal.aborted) return
          if (session) core.set_navigation_domain(session.logical(start) * session.unit, session.logical(end) * session.unit)
          else core.set_navigation_domain(start, end)
        },
      })
      if (signal.aborted || group !== next) {
        connection.disconnect()
        return
      }
      link = connection
      publishCursor = !!pointer || keyboard !== null
      if (publishCursor) schedule(false)
    } else {
      core.set_navigation_domain(...range0)
    }
  }
  plot.addEventListener(
    "wheel",
    (e) => {
      if (!w) return
      const intent = normalizeWheel(e, w)
      if (!intent) return
      e.preventDefault()
      keyboard = null
      pointer = locate(e)
      publishCursor = !!link
      const side = axisAt(pointer)
      if (side && side !== "x") {
        if (intent.kind === "zoom") {
          const anchor = 1 - axisFraction((pointer.y - top) / Math.max(1, h - top - bottom()))
          setY(side, scaleRange(yRange(side), anchor, 1 / intent.factor))
        }
        return
      }
      navigate(
        pointer.x / w,
        intent.kind === "zoom" ? 1 / intent.factor : 1,
        intent.kind === "pan" ? -intent.dx / w : 0,
      )
      schedule(true)
    },
    { signal, passive: false },
  )
  plot.addEventListener("dblclick", e => {
    const side = axisAt(locate(e))
    if (side && side !== "x") setY(side, undefined)
    else if (!manual || side === "x") resetX()
  }, { signal })
  plot.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isPrimary || e.button !== 0 || e.target !== plot) return
      keyboard = null
      pointer = locate(e)
      publishCursor = !!link
      const side = axisAt(pointer)
      if (side) axisGesture = { side, x: pointer.x, y: pointer.y, range: side === "x" ? range() : yRange(side) }
      else downX = drag = pointer.x
      plot.setPointerCapture(e.pointerId)
      schedule(false)
    },
    { signal },
  )
  plot.addEventListener(
    "pointermove",
    (e) => {
      if (!e.isPrimary) return
      keyboard = null
      pointer = locate(e)
      publishCursor = !!link
      const side = axisGesture?.side ?? axisAt(pointer)
      if (manual) plot.style.cursor = side === "x" ? "ew-resize" : side ? "ns-resize" : drag !== null ? "grabbing" : ""
      if (axisGesture && w) {
        const first = axisGesture
        if (first.side === "x") {
          const dx = (pointer.x - first.x) / w
          if (Math.abs(dx * w) >= 2) {
            core.set_visible_time(...first.range)
            navigate(first.x / w, axisDragFactor(dx), 0)
          }
        } else {
          const height = Math.max(1, h - top - bottom())
          const dy = (pointer.y - first.y) / height
          if (Math.abs(pointer.y - first.y) >= 2) {
            const anchor = 1 - axisFraction((first.y - top) / height)
            setY(first.side, scaleRange(first.range, anchor, axisDragFactor(dy)))
          }
        }
        schedule(true)
        return
      }
      if (!style.onDragRange && drag !== null && w) {
        navigate(0, 1, (drag - pointer.x) / w)
        drag = pointer.x
      }
      schedule(drag !== null)
    },
    { signal },
  )
  plot.addEventListener(
    "pointerup",
    (e) => {
      if (downX === null || !w) return
      const at = locate(e)
      if (style.onDragRange && Math.abs(at.x - downX) >= 3) {
        const first = hit(Math.max(0, Math.min(w, downX)))
        const last = hit(Math.max(0, Math.min(w, at.x)))
        if (first !== null && last !== null && first !== last) style.onDragRange([toT(Math.min(first, last)), toT(Math.max(first, last))])
      } else if (Math.abs(at.x - downX) < 3 && at.y >= top && at.y <= h - bottom()) {
        markers?.clear()
        const bar = style.onSelect ? barAt(at.x, at.y - top) : undefined
        selected = bar?.coordinate ?? hit(at.x)
        if (selected !== null) style.onSelect?.(toT(selected), bar?.id)
      }
    },
    { signal },
  )
  plot.addEventListener(
    "lostpointercapture",
    () => {
      downX = drag = null
      axisGesture = null
      schedule(false)
    },
    { signal },
  )
  plot.addEventListener(
    "pointerleave",
    () => {
      pointer = null
      publishCursor = false
      if (keyboard === null) link?.crosshair(null)
      schedule(false)
    },
    { signal },
  )
  plot.addEventListener("keydown", e => {
    if (e.target !== plot || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    if (e.key === "Escape") {
      keyboard = selected = null
      markers?.clear()
    } else if (e.key === "Enter") {
      if (keyboard === null) return
      markers?.clear()
      selected = keyboard
      style.onSelect?.(toT(selected))
    } else {
      const forward = e.key === "ArrowRight" || e.key === "Home"
      if (!forward && e.key !== "ArrowLeft" && e.key !== "End") return
      e.preventDefault()
      const from = e.key === "Home" || e.key === "End" ? null : keyboard ?? hover
      const next = core.step(from === null ? undefined : BigInt(from), forward)
      if (next === undefined) return
      keyboard = next
    }
    e.preventDefault()
    pointer = null
    publishCursor = !!link
    schedule(false)
  }, { signal })
  plot.addEventListener("blur", () => {
    if (keyboard === null) return
    keyboard = null
    link?.crosshair(null)
    schedule(false)
  }, { signal })
  if (manual) {
    if (manual.x) applyRange(manual.x)
    if (manual.left) setY("left", manual.left)
    if (manual.right) setY("right", manual.right)
  }
  const resize = new ResizeObserver(() => schedule(true))
  resize.observe(plot)
  window.addEventListener("resize", () => schedule(true), { signal })
  schedule(true)
  function readView() {
    const selectedEvent = markers?.selected() ?? null
    const t = selectedEvent ? null : selected ?? hover
    const observations = lines.flatMap((line, i) => {
      if (t === null || !line.visible) return []
      const coreIndex = core.row(i, BigInt(t))
      const index = coreIndex === undefined ? undefined : line.rowIndex?.[coreIndex] ?? coreIndex
      return index === undefined ? [] : [{ seriesId: line.id, index, x: toT(t), present: !!line.present[index] }]
    })
    return { visibleX: rangeOut(), coordinate: t === null ? null : toT(t), observations,
      crosshairTimeMs: crosshair === null ? null : toT(crosshair),
      selectedEvent, linked: group !== undefined, visibleSeries: lines.filter(l => l.visible).map(l => l.id) }
  }
  let disposedView: ReturnType<typeof readView> | undefined
  return {
    setTimeLink, resetView,
    visibleRange: rangeOut,
    setVisibleTimeRange(next: VisibleTimeRange) {
      if (applyRange(next)) publishRange()
    },
    setVisible(id: string, visible: boolean) {
      if (signal.aborted) return
      const i = lines.findIndex(l => l.id === id)
      if (i < 0) throw new Error("Unknown line " + id)
      lines[i]!.visible = visible
      core.set_visible(i, visible)
      if (selected !== null && axis.kind !== "category") {
        const t = BigInt(selected)
        if (!lines.some((l, j) => l.visible && core.row(j, t) !== undefined)) selected = null
      }
      hover = null
      schedule(true)
    },
    view() {
      return disposedView ?? readView()
    },
    dispose() {
      if (signal.aborted) return
      disposedView = readView()
      events.abort()
      link?.disconnect()
      link = undefined
      group = undefined
      resize.disconnect()
      cancelAnimationFrame(frame)
      painter.dispose()
      markers?.dispose()
      core.free()
      main.width = overlay.width = 0
      plot.remove()
    },
  }
}

export type ReferenceBaselines = Partial<Record<"left" | "right" | "x", number>>;

/** Integer coordinates in caller-defined ticks, for example a strike in cents. */
export interface NumericObservationStyle {
  /** Text shown with the value or missing indication in the shared tooltip. */
  detail?: string;
  marker?: "filled" | "hollow" | "warning" | PointAppearance;
}

export type NumericComparisonSeries = ComparisonSeries<Omit<LineDataset, "time"> & { x: BigInt64Array }>;

export async function mountNumericComparison(host: HTMLElement, series: readonly NumericComparisonSeries[],
  formatX: (ticks: number) => string, references?: ReferenceBaselines, style?: ElapsedStyle,
  annotations?: TimeAnnotations, regions?: TimeRegion[]) {
  const chart = await mountComparison(host, series, { kind: "numeric", format: formatX, ticks: style?.xTicks }, references, regions, annotations, style)
  return {
    setVisible: chart.setVisible, dispose: chart.dispose, resetView: chart.resetView, visibleRange: chart.visibleRange,
    setVisibleRange: chart.setVisibleTimeRange, setTimeLink: chart.setTimeLink,
    view() {
      const { visibleX, visibleSeries, observations } = chart.view()
      return { visibleX, visibleSeries, observations: observations.map(({ x, ...row }) => ({ ...row, x: String(x) })) }
    },
  }
}

export type CategoryComparisonSeries = ComparisonSeries<Omit<LineDataset, "time"> & {
  /** Row keys in the same order as the category domain, optionally skipping categories. */
  category: readonly string[];
}>;

export interface CategoryComparisonAxis {
  categories: readonly string[];
  formatCategory?: (key: string) => string;
}

export async function mountCategoryComparison(host: HTMLElement, series: readonly CategoryComparisonSeries[],
  { categories, formatCategory }: CategoryComparisonAxis, references?: Omit<ReferenceBaselines, "x">,
  style?: ElapsedStyle, annotations?: TimeAnnotations, regions?: TimeRegion[]) {
  const keys = Array.from(categories)
  const slots = new Map<string, bigint>()
  for (const [i, key] of keys.entries()) {
    if (!key || slots.has(key)) throw new Error("Expected unique, nonempty category keys")
    slots.set(key, BigInt(i))
  }
  if (!keys.length) throw new Error("Expected at least one category")
  const columns = series.map(s => ({ ...s, data: { ...s.data, x: BigInt64Array.from(s.data.category, key => {
    const slot = slots.get(key)
    if (slot === undefined) throw new Error("Unknown category " + key)
    return slot
  }) } }))
  const chart = await mountComparison(host, columns, { kind: "category", count: keys.length, ticks: style?.xTicks,
    format: x => {
      const key = keys[x]
      return key === undefined ? "" : formatCategory?.(key) ?? key
    },
  }, { left: references?.left, right: references?.right }, regions, annotations, style)
  return {
    setVisible: chart.setVisible, dispose: chart.dispose, resetView: chart.resetView, visibleRange: chart.visibleRange,
    setVisibleRange: chart.setVisibleTimeRange, setTimeLink: chart.setTimeLink,
    view() {
      const { visibleX: visibleSlots, visibleSeries, observations, coordinate } = chart.view()
      return { visibleSlots, visibleSeries, category: coordinate === null ? null : keys[coordinate]!,
        observations: observations.map(({ x, ...row }) => ({ ...row, category: keys[x]! })) }
    },
  }
}
