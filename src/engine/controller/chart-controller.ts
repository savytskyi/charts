// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Chart controller (CHART_FEEL_SPEC §8): lives outside React. Input events only
// accumulate pending state; one requestAnimationFrame applies it to the core in a fixed
// order (resize → commands → drag/pan → zoom → price zoom → pointer), renders only dirty
// layers, and notifies React only on discrete changes. Every resource it creates is
// released by dispose().

import type { ChartCore, TextMetricsInput } from "../core/chart-core.js"
import type { LayerView, MarkerRecord, TipRecord } from "../core/buffers.js"
import {
  Changes,
  Crosshair,
  Frame,
  HEADER_SEQ_WORD,
  isLegendLabel,
  isTipLabel,
  Kind,
  Label,
  LAYER_MAIN,
  LAYER_OVERLAY,
  LegendFlags,
  NO_INDEX,
  Region,
  type PriceModeId,
} from "../core/protocol.js"
import { FrameStats } from "./frame-stats.js"
import type { Renderer } from "../render/canvas-renderer.js"
import type { FontStatus } from "../render/text.js"
import { normalizeWheel } from "./wheel.js"
import { mountTimeMarkers, orderedEvents, type MarkerColors, type TimeEvent } from "./time-markers.js"
import type { LinkConnection, TimeLink, VisibleTimeRange } from "../link.js"
import type { SessionAxis } from "../session-axis.js"

export interface MediaQueryLike {
  addEventListener(type: "change", l: () => void, opts?: { signal?: AbortSignal; once?: boolean }): void;
}

export interface ResizeObserverLike {
  observe(el: Element): void;
  disconnect(): void;
}

export interface ControllerEnv {
  raf(cb: (t: number) => void): number;
  caf(id: number): void;
  now(): number;
  dpr(): number;
  matchMedia(q: string): MediaQueryLike;
  /** Calls back with the host's CSS content size. */
  resizeObserver(cb: (cssW: number, cssH: number) => void): ResizeObserverLike;
}

export function browserEnv(): ControllerEnv {
  return {
    raf: (cb) => requestAnimationFrame(cb),
    caf: (id) => cancelAnimationFrame(id),
    now: () => performance.now(),
    dpr: () => window.devicePixelRatio || 1,
    matchMedia: (q) => window.matchMedia(q),
    resizeObserver: (cb) =>
      new ResizeObserver((entries) => {
        const r = entries[entries.length - 1]?.contentRect
        if (r) cb(r.width, r.height)
      }),
  }
}

export interface ChartSnapshot {
  ready: boolean;
  followLatest: boolean;
  /** 0 none, 1 log unavailable (non-positive prices), 2 percent reference invalid. */
  fallback: number;
  priceMode: PriceModeId;
  rangeAuto: boolean;
  fontStatus: FontStatus;
  /**
   * Legend text of the latest bar, for assistive technology. Updated only when the
   * un-hovered legend changes (load, metrics, title), never per crosshair move.
   */
  legendSummary: string;
}

/** One drawn legend label (dev/test capture). */
export interface DebugLegendLabel {
  kind: number;
  style: number;
  text: string;
  x: number;
  boxX: number;
  boxY: number;
  boxW: number;
}

/** Plain-data summary of the last drawn layers (dev/test hook; only built in dev mode). */
export interface DebugState {
  mainSeq: number;
  overlaySeq: number;
  mainDraws: number;
  overlayDraws: number;
  dpr: number;
  cssW: number;
  cssH: number;
  plotW: number;
  plotH: number;
  barSpacing: number;
  bodyWidthDev: number;
  priceStyle: number;
  /** [x, open_y, high_y, low_y, close_y, flags] per record. */
  bars: number[][];
  gridH: number[];
  crosshair: { x: number; y: number; flags: number; hoverIndex: number | null } | null;
  legend: {
    first: number;
    last: number;
    flags: number;
    box: [number, number, number, number];
    labels: DebugLegendLabel[];
  } | null;
  advances: number[] | null;
  /** Earnings markers drawn on the main layer (ADR-005). */
  markers: MarkerRecord[];
  /** Hovered event tooltip and its text rows (title first), or null. */
  tip: (TipRecord & { texts: string[] }) | null;
}

/** px of vertical drag on the price axis per e-fold of zoom. */
const PRICE_AXIS_DRAG_K = 0.005

type Command = (core: ChartCore) => number;

export class ChartController {
  private readonly abort = new AbortController()
  private readonly ro: ResizeObserverLike
  private readonly listeners = new Set<() => void>()
  readonly stats = new FrameStats()

  private rafId = 0
  private disposed = false
  private metricsReady = false
  private forceRedraw = false

  // Pending input (coalesced until the next frame).
  private pendingSize: { w: number; h: number } | null = null
  private lastSize: { w: number; h: number } | null = null
  private commands: Command[] = []
  private dragDx = 0
  private dragDy = 0
  private panDx = 0
  private zoomLog = 0
  private zoomAnchor = 0
  private priceZoomLog = 0
  private priceZoomAnchor = 0
  private pointer: { x: number; y: number } | null = null
  private pointerLeft = false

  // Gesture state.
  private drag: {
    id: number;
    mode: "plot" | "price";
    x: number;
    y: number;
    touch: boolean;
  } | null = null
  private gestureScale = 1
  private lastPointerX = 0
  private plotH = 0
  private plotW = 0
  private barSpacing = 0

  private snapshot: ChartSnapshot
  private debugEnabled = false
  private debug: DebugState | null = null
  private mainDraws = 0
  private overlayDraws = 0
  private lastMetrics: TextMetricsInput | null = null

  // Link membership (shared time range and crosshair with other charts).
  private link: LinkConnection | null = null
  private linkGroup: TimeLink | null = null
  /** The view changed by local input since the last frame (published to peers). */
  private localView = false
  private pendingRange: VisibleTimeRange | null = null
  /** Crosshair time last published to peers (local pointer only). */
  private publishedCursor: number | null = null
  /**
   * Session axis shared with the group (built from this chart's bars): ranges and crosshairs map to exact logical
   * positions instead of whole bars, so linked charts drawn on the same axis align with the candles.
   */
  private axis: SessionAxis | null = null
  /** A range from the group was applied; check next frame whether the limits clamped it (then publish the result). */
  private checkClamp = false
  /** Called when the plot width changes (CSS px of the plot and of the whole canvas). */
  onPlotLayout: ((layout: { plotW: number; width: number }) => void) | null = null
  private lastHover: number | null = null
  /**
   * Called with the bar index under the crosshair (null off the plot) after an overlay redraw that changed it,
   * whether the crosshair is local or follows a linked chart.
   */
  onHover: ((index: number | null) => void) | null = null
  /** Called after a frame that moved the visible bars (any cause). */
  onRangeChange: ((range: VisibleTimeRange) => void) | null = null
  private lastRange: VisibleTimeRange | null = null

  // Caller events drawn as DOM markers along the bottom of the plot.
  private markers: ReturnType<typeof mountTimeMarkers> | null = null
  private readonly markerWords: number[] = []
  private events: ReturnType<typeof orderedEvents> = []
  private formatEventTime: (ms: number) => string = (ms) => new Date(ms).toISOString().slice(0, 10)

  private readonly host: HTMLElement
  private readonly core: ChartCore
  private readonly renderer: Renderer
  private readonly env: ControllerEnv

  constructor(host: HTMLElement, core: ChartCore, renderer: Renderer, env: ControllerEnv) {
    this.host = host
    this.core = core
    this.renderer = renderer
    this.env = env

    this.snapshot = {
      ready: false,
      followLatest: core.followLatest(),
      fallback: core.fallback(),
      priceMode: core.priceMode(),
      rangeAuto: core.rangeAuto(),
      fontStatus: "pending",
      legendSummary: "",
    }
    const sig = { signal: this.abort.signal }
    const opt = { signal: this.abort.signal, passive: false }
    host.addEventListener("pointerdown", (e) => this.onPointerDown(e), sig)
    host.addEventListener("pointermove", (e) => this.onPointerMove(e), sig)
    host.addEventListener("pointerup", (e) => this.onPointerUp(e), sig)
    host.addEventListener("pointercancel", (e) => this.onPointerUp(e), sig)
    host.addEventListener("lostpointercapture", (e) => this.onPointerUp(e), sig)
    host.addEventListener("pointerleave", (e) => this.onPointerLeave(e), sig)
    host.addEventListener("dblclick", (e) => this.onDoubleClick(e), sig)
    host.addEventListener("wheel", (e) => this.onWheel(e), opt)
    // Safari trackpad pinch (non-standard gesture events): zoom, never page zoom.
    host.addEventListener("gesturestart", (e) => this.onGesture(e, true), opt)
    host.addEventListener("gesturechange", (e) => this.onGesture(e, false), opt)
    this.ro = env.resizeObserver((w, h) => {
      this.pendingSize = { w, h }
      this.schedule()
    })
    this.ro.observe(host)
    this.watchDpr()
  }

  // ── public API (discrete; safe to call from React handlers) ──────────

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  getSnapshot = (): ChartSnapshot => this.snapshot

  /** Advance table of the loaded chart font (FontGate). Rebuilds labels. */
  setTextMetrics(m: TextMetricsInput, status: FontStatus): void {
    if (this.disposed) return
    this.lastMetrics = m
    this.commands.push((c) => c.setTextMetrics(m))
    if (!this.metricsReady) this.forceRedraw = true
    this.metricsReady = true
    this.setSnapshot({ ...this.snapshot, fontStatus: status, ready: true })
    this.schedule()
  }

  /**
   * Legend symbol and interval label. Applied immediately (it only dirties the overlay);
   * throws for non-ASCII or over-long text, which belongs in DOM instead.
   */
  setLegendTitle(symbol: string, interval: string): void {
    if (this.disposed) return
    this.core.setLegendTitle(symbol, interval)
    this.schedule()
  }

  /**
   * Replaces the series now (symbol/interval switch). `apply` loads into the core and
   * returns its result with `Changes` bits; if it throws, the previous series stays and
   * the error propagates. Price mode is kept; the view is whatever `apply` chose.
   */
  loadSeries<T extends { changes: number }>(apply: (core: ChartCore) => T): T {
    if (this.disposed) throw new Error("chart controller disposed")
    const r = apply(this.core)
    if (r.changes !== 0) this.schedule()
    this.refreshSnapshot()
    return r
  }

  setPriceMode(mode: PriceModeId): void {
    this.command((c) => c.setPriceMode(mode))
  }
  setAuto(): void {
    this.command((c) => c.setAuto())
  }
  scrollToLatest(): void {
    this.command((c) => c.scrollToLatest())
  }
  reset(): void {
    this.command((c) => c.reset())
  }
  fitAll(): void {
    this.command((c) => c.fitAll())
  }

  /** Start times of the first and last visible bars (null before data and size). */
  visibleTimeRange(): VisibleTimeRange | null {
    return this.disposed ? null : this.core.visibleTime()
  }

  /**
   * Shows the bars starting in [start, end] and publishes the result to linked charts. Missing sessions take no
   * width, so the shown bars, not the elapsed time, fill the plot.
   */
  setVisibleTimeRange(range: VisibleTimeRange, publish = true): void {
    if (this.disposed) return
    // Held until the next frame (the plot may not be sized yet); a group joining meanwhile adopts it as this chart's
    // range, and a range arriving from the group replaces it.
    this.pendingRange = range
    if (this.disposed) return
    if (publish) this.localView = true
    this.schedule()
  }

  /**
   * Joins a link group (or leaves with no argument). Local pan, zoom and crosshair are published; peers' ranges and
   * crosshairs are applied without being republished.
   */
  setTimeLink(group?: TimeLink, axis?: SessionAxis, fullDomain?: VisibleTimeRange): void {
    if (this.disposed) return
    const nextAxis = axis && axis.count === this.core.barCount() ? axis : null
    if (group === this.linkGroup && nextAxis === this.axis) return
    this.link?.disconnect()
    this.link = null
    this.linkGroup = group ?? null
    this.axis = group ? nextAxis : null
    this.core.setLinkedTime(null)
    this.publishedCursor = null
    if (!group || this.core.barCount() === 0) {
      this.schedule()
      return
    }
    const core = this.core
    const domain = fullDomain ?? this.dataDomain()
    const connection = group.connect({
      domain,
      range: () => this.pendingRange ?? this.currentRange() ?? domain,
      applyRange: (r) => {
        if (this.disposed) return
        // Applied in the next frame, once the plot has a size (a range shown before that would be lost).
        this.pendingRange = r
        if (this.axis) this.checkClamp = true
        this.schedule()
      },
      applyDomain: () => {},
      applyCrosshair: (t) => {
        if (this.disposed) return
        const axis = this.axis
        if ((axis ? core.setLinkedLogical(t === null ? null : axis.logical(t)) : core.setLinkedTime(t))) this.schedule()
      },
    })
    if (this.disposed || this.linkGroup !== group) connection.disconnect()
    else this.link = connection
  }

  /**
   * Caller events (e.g. contract rolls) at the first bar starting at or after each event.
   * Overlapping markers group at the latest member. Activation shows its label, time and detail.
   */
  setEvents(events: readonly TimeEvent[], formatTime?: (ms: number) => string, colors?: MarkerColors): void {
    if (this.disposed) return
    this.events = orderedEvents(events)
    if (formatTime) this.formatEventTime = formatTime
    this.markers?.dispose()
    this.markers = this.events.length
      ? mountTimeMarkers(this.host, this.events, (ms) => this.formatEventTime(ms), () => {}, colors)
      : null
    this.forceRedraw = true
    this.schedule()
  }

  /** The visible range as times: the plot edges on a session axis, else the first and last visible bars. */
  private currentRange(): VisibleTimeRange | null {
    const axis = this.axis
    if (!axis) return this.core.visibleTime()
    const edges = this.core.visibleLogical()
    return edges ? [axis.time(edges[0]), axis.time(edges[1])] : null
  }

  /** Shows a time range: exact plot edges on a session axis, else the bars starting inside it. Changes bits. */
  private showRange(r: VisibleTimeRange): number {
    const axis = this.axis
    return axis ? this.core.setVisibleLogical(axis.logical(r[0]), axis.logical(r[1])) : this.core.setVisibleTime(r[0], r[1])
  }

  private dataDomain(): VisibleTimeRange {
    const fit = this.core.visibleTime()
    return fit ?? [0, 0]
  }

  private placeMarkers(): void {
    const markers = this.markers
    if (!markers) return
    const words = this.markerWords
    words.length = 0
    const pitch = 24
    let anchor = NaN
    let last = -1
    let first = -1
    const flush = () => {
      if (anchor >= 0 && anchor <= this.plotW) words.push(anchor, first, last - first + 1)
    }
    // Scan from the latest event. A fixed anchor prevents a chain of nearby
    // events from merging across the whole plot. Group membership survives pans.
    for (let i = this.events.length - 1; i >= 0; i--) {
      const x = this.core.eventTimeToX(Number(this.events[i]!.timeMs))
      if (!Number.isFinite(x)) {
        flush()
        anchor = NaN
        continue
      }
      if (!(anchor - x < pitch)) {
        flush()
        anchor = x
        last = i
      }
      first = i
    }
    flush()
    markers.draw(words, 0, words.length, Math.max(12, this.plotH - 14))
  }

  /** Redraw both layers next frame (theme change). */
  invalidate(): void {
    this.forceRedraw = true
    this.schedule()
  }

  coreInfo(): { bars: number; memoryBytes: number } {
    return this.disposed ? { bars: 0, memoryBytes: 0 } : { bars: this.core.barCount(), memoryBytes: this.core.memoryBytes() }
  }

  /** Enables the dev/test summary of drawn layers (`debugState`). */
  enableDebug(on: boolean): void {
    if (on && !this.debugEnabled) this.invalidate() // capture the current layers
    this.debugEnabled = on
  }
  debugState(): DebugState | null {
    return this.debug
  }

  /** Programmatic input (benchmarks): same coalescing path as real events. */
  input = {
    pan: (dx: number) => {
      if (!Number.isFinite(dx)) return
      this.panDx += dx
      this.schedule()
    },
    zoom: (anchorX: number, factor: number) => {
      if (!Number.isFinite(factor) || factor <= 0) return
      this.queueZoom(anchorX, Math.log(factor))
    },
    pointer: (x: number, y: number) => {
      this.pointer = { x, y }
      this.pointerLeft = false
      this.schedule()
    },
    leave: () => {
      this.pointer = null
      this.pointerLeft = true
      this.schedule()
    },
  }

  /** Layers drawn so far (cheap; benchmarks check that crosshair sweeps skip `main`). */
  drawCounts(): { main: number; overlay: number } {
    return { main: this.mainDraws, overlay: this.overlayDraws }
  }

  /** Plot size and bar spacing (CSS px) of the last drawn main layer; null before it. */
  view(): { plotW: number; plotH: number; barSpacing: number } | null {
    if (this.mainDraws === 0) return null
    return { plotW: this.plotW, plotH: this.plotH, barSpacing: this.barSpacing }
  }

  /**
   * FNV-1a over the drawn main layer, excluding its `seq` word: equal fingerprints mean
   * identical geometry. Null while main is dirty (rendering it here would skip a draw).
   */
  mainFingerprint(): string | null {
    if (this.disposed || this.mainDraws === 0 || this.core.isDirty(LAYER_MAIN)) return null
    const words = this.core.render(LAYER_MAIN).u32
    let h = 0x811c9dc5
    for (let i = 0; i < words.length; i++) {
      if (i === HEADER_SEQ_WORD) continue
      h = Math.imul(h ^ words[i]!, 0x01000193) >>> 0
    }
    return h.toString(16).padStart(8, "0")
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.link?.disconnect()
    this.link = null
    this.linkGroup = null
    this.axis = null
    this.abort.abort()
    if (this.drag && this.host.hasPointerCapture?.(this.drag.id)) this.host.releasePointerCapture(this.drag.id)
    this.drag = null
    this.commands.length = 0
    this.ro.disconnect()
    if (this.rafId) this.env.caf(this.rafId)
    this.rafId = 0
    this.listeners.clear()
    this.markers?.dispose()
    this.markers = null
    this.events = []
    this.markerWords.length = 0
    this.core.free()
  }

  // ── scheduling ───────────────────────────────────────────────────────

  /** `publish`: the resulting range counts as local navigation and is sent to linked charts. */
  private command(c: Command, publish = true): void {
    if (this.disposed) return
    if (publish) this.localView = true
    this.commands.push(c)
    this.schedule()
  }

  private schedule(): void {
    if (this.disposed || this.rafId) return
    this.rafId = this.env.raf((t) => this.frame(t))
  }

  private watchDpr(): void {
    // A media query for the current DPR fires once when it stops matching; re-arm each time.
    const dpr = this.env.dpr()
    this.env
      .matchMedia(`(resolution: ${dpr}dppx)`)
      .addEventListener("change", () => this.onDprChange(), { once: true, signal: this.abort.signal })
  }

  private onDprChange(): void {
    if (this.disposed) return
    this.pendingSize ??= this.lastSize
    this.watchDpr()
    this.schedule()
  }

  private frame(t: number): void {
    this.rafId = 0
    if (this.disposed) return
    let start = this.env.now()
    const core = this.core
    let bits = 0
    let redrawAll = this.forceRedraw
    this.forceRedraw = false

    if (this.pendingSize) {
      const { w, h } = this.pendingSize
      this.pendingSize = null
      this.lastSize = { w, h }
      const dpr = this.env.dpr()
      const exact = this.renderer.setBacking(w, h, dpr)
      bits |= core.resize(exact.cssW, exact.cssH, dpr)
      redrawAll = true // resizing a canvas clears it
    }
    const cmds = this.commands
    this.commands = []
    const local = this.localView || this.dragDx !== 0 || this.panDx !== 0 || this.zoomLog !== 0
    this.localView = false
    for (const c of cmds) bits |= c(core)
    if (this.pendingRange) {
      bits |= this.showRange(this.pendingRange)
      // Kept until the plot can show it (no size or text metrics yet).
      if (this.currentRange()) this.pendingRange = null
    }
    if (this.dragDx !== 0 || this.dragDy !== 0) bits |= core.drag(this.dragDx, this.dragDy)
    if (this.panDx !== 0) bits |= core.pan(this.panDx)
    if (this.zoomLog !== 0) bits |= core.zoom(this.zoomAnchor, Math.exp(Math.max(-700, Math.min(700, this.zoomLog))))
    if (this.priceZoomLog !== 0) {
      bits |= core.priceAxisZoom(this.priceZoomAnchor, Math.exp(this.priceZoomLog))
    }
    if (this.pointerLeft) bits |= core.pointerLeave()
    else if (this.pointer) bits |= core.pointerMove(this.pointer.x, this.pointer.y)
    this.dragDx = this.dragDy = this.panDx = this.zoomLog = this.priceZoomLog = 0
    this.pointer = null
    this.pointerLeft = false

    // Nothing to draw before the first size: WebKit delivers ResizeObserver callbacks
    // after rAF, so an early frame (title, metrics) would otherwise draw a 0×0 chart and
    // count it as the first draw.
    if (this.metricsReady && this.lastSize) {
      let overlay: LayerView | null = null
      if (redrawAll || core.isDirty(LAYER_MAIN)) {
        const main = core.render(LAYER_MAIN)
        this.renderer.drawMain(main)
        this.plotH = main.frameF(Frame.PLOT_H)
        const plotW = main.frameF(Frame.PLOT_W)
        const layoutChanged = plotW !== this.plotW
        this.plotW = plotW
        this.barSpacing = main.frameF(Frame.BAR_SPACING)
        this.mainDraws++
        // Consume the borrowed view before marker queries or caller callbacks.
        if (this.debugEnabled) {
          const captureStart = this.env.now()
          this.captureMain(main)
          start += this.env.now() - captureStart
        }
        this.placeMarkers()
        if (layoutChanged) this.onPlotLayout?.({ plotW, width: this.lastSize.w })
        if (this.disposed) return
      }
      if (redrawAll || core.isDirty(LAYER_OVERLAY)) {
        overlay = core.render(LAYER_OVERLAY)
        this.renderer.drawOverlay(overlay)
        this.overlayDraws++
      }
      this.stats.record(t, this.env.now() - start)
      if (overlay) {
        if (this.debugEnabled) this.captureOverlay(overlay)
        const summary = this.readLegendSummary(overlay)
        this.reportHover(overlay)
        if (this.disposed) return
        if (summary !== undefined && summary !== this.snapshot.legendSummary) {
          this.setSnapshot({ ...this.snapshot, legendSummary: summary })
          if (this.disposed) return
        }
      }
    }
    // On a session axis a group range the spacing or pan limits clamped is published back, so peers drawn on the
    // same axis follow what the candles can show and stay aligned.
    const clampCheck = this.checkClamp && !this.pendingRange
    if (clampCheck) this.checkClamp = false
    if (bits & Changes.MAIN_DIRTY || redrawAll || clampCheck) {
      const range = this.currentRange()
      const shared = this.link && this.linkGroup && "currentRange" in this.linkGroup
        ? (this.linkGroup as { currentRange(): VisibleTimeRange | undefined }).currentRange() : undefined
      const clamped = clampCheck && range && shared && this.axis
        && Math.abs(this.axis.logical(range[0]) - this.axis.logical(shared[0])) + Math.abs(this.axis.logical(range[1]) - this.axis.logical(shared[1])) > 1e-6
      if (range && this.link && (local || clamped)) this.link.range(range)
      if (this.disposed) return
      if (range && (range[0] !== this.lastRange?.[0] || range[1] !== this.lastRange?.[1])) {
        this.lastRange = range
        this.onRangeChange?.(range)
        if (this.disposed) return
      }
    }

    const discrete = Changes.FOLLOW_CHANGED | Changes.FALLBACK_CHANGED | Changes.MODE_CHANGED
    if (bits & discrete || cmds.length > 0) this.refreshSnapshot()
  }

  /** Host hover callback, and the local crosshair's bar time published to linked charts. */
  private reportHover(v: LayerView): void {
    let index: number | null = null
    let local = false
    let x = NaN
    if (v.count(Kind.CROSSHAIR) > 0) {
      const w = v.rec(Kind.CROSSHAIR, 0)
      x = v.f32[w]!
      const flags = v.u32[w + 2]!
      const lo = v.u32[w + 3]!
      const hi = v.u32[w + 4]!
      index = lo === NO_INDEX && hi === NO_INDEX ? null : hi * 2 ** 32 + lo
      local = (flags & Crosshair.H_LINE) !== 0
    }
    if (index !== this.lastHover) {
      this.lastHover = index
      this.onHover?.(index)
    }
    if (!this.link) return
    const time = local && index !== null ? this.core.xToTime(x) : NaN
    const cursor = Number.isFinite(time) ? time : null
    if (cursor !== this.publishedCursor) {
      this.publishedCursor = cursor
      this.link.crosshair(cursor)
    }
  }

  private refreshSnapshot(): void {
    const c = this.core
    const s = this.snapshot
    const next: ChartSnapshot = {
      ...s,
      followLatest: c.followLatest(),
      fallback: c.fallback(),
      priceMode: c.priceMode(),
      rangeAuto: c.rangeAuto(),
    }
    if (
      next.followLatest !== s.followLatest ||
      next.fallback !== s.fallback ||
      next.priceMode !== s.priceMode ||
      next.rangeAuto !== s.rangeAuto
    ) {
      this.setSnapshot(next)
    }
  }

  private setSnapshot(s: ChartSnapshot): void {
    this.snapshot = s
    for (const l of this.listeners) l()
  }

  // ── input handlers (accumulate only) ─────────────────────────────────

  private hostPoint(e: MouseEvent | PointerEvent | WheelEvent): { x: number; y: number } {
    if (typeof this.host.getBoundingClientRect === "function") {
      const box = this.host.getBoundingClientRect()
      if (box.width > 0 || box.height > 0) return { x: e.clientX - box.left, y: e.clientY - box.top }
    }
    return { x: e.offsetX, y: e.offsetY }
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.pointerType === "mouse" && e.button !== 0) return
    // Buttons/overlays inside the host handle their own clicks (no drag, no capture).
    if (e.target !== this.host) return
    const { x, y } = this.hostPoint(e)
    const region = this.core.hitRegion(x, y)
    if (region !== Region.PLOT && region !== Region.PRICE_AXIS && region !== Region.TIME_AXIS) {
      return
    }
    if (this.drag) return
    this.drag = {
      id: e.pointerId,
      mode: region === Region.PRICE_AXIS ? "price" : "plot",
      x,
      y,
      touch: e.pointerType === "touch",
    }
    this.host.setPointerCapture?.(e.pointerId)
    if (this.drag.touch) {
      this.pointerLeft = true
      this.pointer = null
    }
    this.schedule()
  }

  private onPointerMove(e: PointerEvent): void {
    const { x, y } = this.hostPoint(e)
    this.lastPointerX = x
    const d = this.drag
    if (d && d.id === e.pointerId) {
      const dx = x - d.x
      const dy = y - d.y
      d.x = x
      d.y = y
      if (d.mode === "plot") {
        this.dragDx += dx
        this.dragDy += dy
      } else {
        // Drag up expands (zoom in), drag down compresses, around the axis center.
        this.priceZoomLog += -dy * PRICE_AXIS_DRAG_K
        this.priceZoomAnchor = this.plotCenterY()
      }
    }
    if (e.pointerType !== "touch") {
      this.pointer = { x, y }
      this.pointerLeft = false
    }
    this.schedule()
  }

  private onPointerUp(e: PointerEvent): void {
    if (this.drag?.id === e.pointerId) {
      this.drag = null
      if (this.host.hasPointerCapture?.(e.pointerId)) this.host.releasePointerCapture(e.pointerId)
    }
  }

  private onPointerLeave(e: PointerEvent): void {
    if (this.drag?.id === e.pointerId) return // captured drag continues outside
    this.pointer = null
    this.pointerLeft = true
    this.schedule()
  }

  private onDoubleClick(e: MouseEvent): void {
    // Plot: reset to default spacing + latest. Price axis: autoscale. Time axis: fit all.
    const { x, y } = this.hostPoint(e)
    const region = this.core.hitRegion(x, y)
    if (region === Region.PLOT) this.reset()
    else if (region === Region.PRICE_AXIS) this.setAuto()
    else if (region === Region.TIME_AXIS) this.fitAll()
  }

  private onWheel(e: WheelEvent): void {
    const intent = normalizeWheel(e, this.lastSize?.h ?? 800)
    if (!intent) return
    e.preventDefault()
    if (intent.kind === "zoom") {
      this.queueZoom(this.hostPoint(e).x, Math.log(intent.factor))
    } else {
      this.panDx += intent.dx
    }
    this.schedule()
  }

  private onGesture(e: Event, start: boolean): void {
    e.preventDefault()
    const scale = (e as Event & { scale?: number }).scale ?? 1
    if (start) {
      this.gestureScale = 1
    } else if (scale > 0 && Number.isFinite(scale)) {
      this.queueZoom(this.lastPointerX, Math.log(scale) - Math.log(this.gestureScale))
      this.gestureScale = scale
    }
  }

  private queueZoom(anchor: number, logFactor: number): void {
    if (this.disposed || !Number.isFinite(anchor)) return
    this.zoomLog += logFactor
    this.zoomAnchor = anchor
    this.schedule()
  }

  private plotCenterY(): number {
    return this.plotH / 2
  }

  /** Discrete: hovered frames return after one flag check (no text decoding). */
  private readLegendSummary(v: LayerView): string | undefined {
    const g = v.legend()
    if (!g || g.flags & LegendFlags.HOVERED) return
    const parts: string[] = []
    for (let i = 0, n = v.count(Kind.LABELS); i < n; i++) {
      const l = v.label(i)
      if (isLegendLabel(l.style & Label.KIND_MASK)) parts.push(l.text)
    }
    return parts.join(" ")
  }

  // ── dev/test capture ─────────────────────────────────────────────────

  private captureMain(v: LayerView): void {
    const bars: number[][] = []
    const n = v.count(Kind.PRICE_BARS)
    for (let i = 0; i < n; i++) {
      const w = v.rec(Kind.PRICE_BARS, i)
      bars.push([...v.f32.subarray(w, w + 5), v.u32[w + 5]!])
    }
    const gridH: number[] = []
    for (let i = 0, k = v.count(Kind.GRID_H); i < k; i++) gridH.push(v.f32[v.rec(Kind.GRID_H, i)]!)
    this.debug = {
      ...(this.debug ?? emptyDebug()),
      mainSeq: v.seq,
      mainDraws: this.mainDraws,
      dpr: v.frameF(Frame.DPR),
      cssW: v.frameF(Frame.CSS_W),
      cssH: v.frameF(Frame.CSS_H),
      plotW: v.frameF(Frame.PLOT_W),
      plotH: v.frameF(Frame.PLOT_H),
      barSpacing: v.frameF(Frame.BAR_SPACING),
      bodyWidthDev: v.frameU(Frame.BODY_WIDTH_DEV),
      priceStyle: v.frameU(Frame.PRICE_STYLE),
      bars,
      gridH,
      markers: Array.from({ length: v.count(Kind.EVENT_MARKERS) }, (_, i) => v.marker(i)),
      advances: this.lastMetrics ? [...this.lastMetrics.advances] : null,
    }
  }

  private captureOverlay(v: LayerView): void {
    let crosshair: DebugState["crosshair"] = null
    if (v.count(Kind.CROSSHAIR) > 0) {
      const w = v.rec(Kind.CROSSHAIR, 0)
      const lo = v.u32[w + 3]!
      const hi = v.u32[w + 4]!
      crosshair = {
        x: v.f32[w]!,
        y: v.f32[w + 1]!,
        flags: v.u32[w + 2]! & (Crosshair.V_LINE | Crosshair.H_LINE | Crosshair.SNAPPED),
        hoverIndex: lo === NO_INDEX && hi === NO_INDEX ? null : hi * 2 ** 32 + lo,
      }
    }
    const g = v.legend()
    let legend: DebugState["legend"] = null
    if (g) {
      const labels: DebugLegendLabel[] = []
      for (const l of v.labels()) {
        const kind = l.style & Label.KIND_MASK
        if (!isLegendLabel(kind)) continue
        labels.push({
          kind,
          style: l.style,
          text: l.text,
          x: l.x,
          boxX: l.boxX,
          boxY: l.boxY,
          boxW: l.boxW,
        })
      }
      legend = {
        first: g.first,
        last: g.last,
        flags: g.flags,
        box: [g.boxX, g.boxY, g.boxW, g.boxH],
        labels,
      }
    }
    const t = v.tip()
    const tip: DebugState["tip"] = t
      ? {
          ...t,
          texts: v
            .labels()
            .filter((l) => isTipLabel(l.style & Label.KIND_MASK))
            .map((l) => l.text),
        }
      : null
    this.debug = {
      ...(this.debug ?? emptyDebug()),
      overlaySeq: v.seq,
      overlayDraws: this.overlayDraws,
      crosshair,
      legend,
      tip,
    }
  }
}

function emptyDebug(): DebugState {
  return {
    mainSeq: 0,
    overlaySeq: 0,
    mainDraws: 0,
    overlayDraws: 0,
    dpr: 1,
    cssW: 0,
    cssH: 0,
    plotW: 0,
    plotH: 0,
    barSpacing: 0,
    bodyWidthDev: 0,
    priceStyle: 0,
    bars: [],
    gridH: [],
    crosshair: null,
    legend: null,
    advances: null,
    markers: [],
    tip: null,
  }
}
