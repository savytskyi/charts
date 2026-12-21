// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// The controller talks to the chart core through this interface, so unit tests can
// use a fake and the WASM details stay in one adapter.

import { WasmBufferSource, type LayerView } from "./buffers.js"
import type { LayerId, PriceModeId } from "./protocol.js"

export interface TextMetricsInput {
  /** Advances in CSS px for chars 0x20..=0x7E (95 values). */
  advances: Float32Array;
  ascent: number;
  descent: number;
}

/**
 * One OHLCV batch (equal-length columns). `time`: strictly increasing UTC epoch ms; missing sessions take no
 * horizontal space. Prices finite; `volume` optional, NaN = missing for that bar. `tz*`: UTC-offset transitions
 * covering every bar (one entry suffices for a fixed offset). `decimals`: price label precision, 0..10.
 */
export interface OhlcvDataset {
  time: BigInt64Array;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume?: Float64Array;
  tzAt: BigInt64Array;
  tzOffsetMinutes: Int32Array;
  tzUntil: bigint;
  decimals: number;
}

export interface ChartCore {
  /** Replaces the series in one batch; throws on invalid columns and keeps the previous series. */
  loadOhlcv(d: OhlcvDataset): number;
  setTextMetrics(m: TextMetricsInput): number;
  /** Printable ASCII ≤ 32 bytes each; throws otherwise (non-ASCII names go in DOM). */
  setLegendTitle(symbol: string, interval: string): number;
  resize(cssW: number, cssH: number, dpr: number): number;
  pan(dx: number): number;
  drag(dx: number, dy: number): number;
  zoom(anchorX: number, factor: number): number;
  pointerMove(x: number, y: number): number;
  pointerLeave(): number;
  reset(): number;
  fitAll(): number;
  scrollToLatest(): number;
  setPriceMode(mode: PriceModeId): number;
  priceAxisZoom(anchorY: number, factor: number): number;
  setAuto(): number;
  hitRegion(x: number, y: number): number;
  /** Borrowed read-only views. Consume synchronously before chart calls or callbacks. */
  render(layer: LayerId): LayerView;
  isDirty(layer: LayerId): boolean;
  followLatest(): boolean;
  fallback(): number;
  priceMode(): PriceModeId;
  rangeAuto(): boolean;
  barCount(): number;
  /** Inclusive indices of the visible bars. */
  visibleBars(): readonly [number, number] | null;
  /** Canvas x (CSS px) of the bar at or before `timeMs`; NaN before the data. */
  timeToX(timeMs: number): number;
  /** First bar starting at or after a caller event, within the loaded time domain. */
  eventTimeToX(timeMs: number): number;
  /** Start time of the bar nearest canvas x; NaN in whitespace. */
  xToTime(x: number): number;
  /** Start times of the first and last visible bars. */
  visibleTime(): readonly [number, number] | null;
  /** Fits the bars starting in [start, end] to the plot. */
  setVisibleTime(start: number, end: number): number;
  /** Crosshair time from a linked chart (null clears); drawn while the pointer is off the plot. */
  setLinkedTime(timeMs: number | null): number;
  setLinkedLogical(l: number | null): number;
  visibleLogical(): readonly [number, number] | null;
  setVisibleLogical(left: number, right: number): number;
  memoryBytes(): number;
  free(): void;
}

/** Subset of the wasm-bindgen `ChartHandle` the adapter uses. */
export interface WasmChartHandle {
  load_ohlcv: import("../wasm/chart_wasm.js").ChartHandle["load_ohlcv"];
  set_text_metrics(advances: Float32Array, ascent: number, descent: number): number;
  set_legend_title(symbol: string, interval: string): number;
  resize(w: number, h: number, dpr: number): number;
  pan(dx: number): number;
  drag(dx: number, dy: number): number;
  zoom(anchorX: number, factor: number): number;
  pointer_move(x: number, y: number): number;
  pointer_leave(): number;
  reset(): number;
  fit_all(): number;
  scroll_to_latest(): number;
  set_price_mode(mode: number): number;
  price_axis_zoom(anchorY: number, factor: number): number;
  set_auto(): number;
  hit_region(x: number, y: number): number;
  render(layer: number): number;
  buffer_len(layer: number): number;
  is_dirty(layer: number): boolean;
  follow_latest(): boolean;
  fallback(): number;
  price_mode(): number;
  range_auto(): boolean;
  visible_bars(): Uint32Array;
  time_to_x(t: number): number;
  event_time_to_x(t: number): number;
  x_to_time(x: number): number;
  visible_time(): Float64Array;
  set_visible_time(start: number, end: number): number;
  set_linked_time(t: number): number;
  set_linked_logical(l: number): number;
  visible_logical(): Float64Array;
  set_visible_logical(left: number, right: number): number;
  bar_count(): number;
  memory_bytes(): number;
  free(): void;
}

export class WasmChartCore implements ChartCore {
  private readonly source: WasmBufferSource

  private readonly h: WasmChartHandle

  constructor(h: WasmChartHandle, memory: WebAssembly.Memory) {
    this.h = h

    this.source = new WasmBufferSource(memory)
  }

  visibleBars(): readonly [number, number] | null {
    const [first, last] = this.h.visible_bars()
    return first === undefined || last === undefined ? null : [first, last]
  }

  loadOhlcv(d: OhlcvDataset): number {
    if (!Number.isInteger(d.decimals) || d.decimals < 0 || d.decimals > 255) {
      throw new RangeError("decimals must fit an unsigned byte")
    }
    return this.h.load_ohlcv(
      d.time,
      d.open,
      d.high,
      d.low,
      d.close,
      d.volume,
      d.tzAt,
      d.tzOffsetMinutes,
      d.tzUntil,
      d.decimals,
    )
  }
  setTextMetrics(m: TextMetricsInput): number {
    return this.h.set_text_metrics(m.advances, m.ascent, m.descent)
  }
  setLegendTitle(symbol: string, interval: string): number {
    return this.h.set_legend_title(symbol, interval)
  }
  resize(w: number, h: number, dpr: number): number {
    return this.h.resize(w, h, dpr)
  }
  pan(dx: number): number {
    return this.h.pan(dx)
  }
  drag(dx: number, dy: number): number {
    return this.h.drag(dx, dy)
  }
  zoom(anchorX: number, factor: number): number {
    return this.h.zoom(anchorX, factor)
  }
  pointerMove(x: number, y: number): number {
    return this.h.pointer_move(x, y)
  }
  pointerLeave(): number {
    return this.h.pointer_leave()
  }
  reset(): number {
    return this.h.reset()
  }
  fitAll(): number {
    return this.h.fit_all()
  }
  scrollToLatest(): number {
    return this.h.scroll_to_latest()
  }
  setPriceMode(mode: PriceModeId): number {
    return this.h.set_price_mode(mode)
  }
  priceAxisZoom(anchorY: number, factor: number): number {
    return this.h.price_axis_zoom(anchorY, factor)
  }
  setAuto(): number {
    return this.h.set_auto()
  }
  hitRegion(x: number, y: number): number {
    return this.h.hit_region(x, y)
  }
  render(layer: LayerId): LayerView {
    // Pointer and length are re-read after every render: the Vec may reallocate
    // and WASM memory may grow (the source rebuilds views from memory.buffer).
    const ptr = this.h.render(layer)
    const len = this.h.buffer_len(layer)
    return this.source.view(ptr, len, layer)
  }
  isDirty(layer: LayerId): boolean {
    return this.h.is_dirty(layer)
  }
  followLatest(): boolean {
    return this.h.follow_latest()
  }
  fallback(): number {
    return this.h.fallback()
  }
  priceMode(): PriceModeId {
    return this.h.price_mode() as PriceModeId
  }
  rangeAuto(): boolean {
    return this.h.range_auto()
  }
  barCount(): number {
    return this.h.bar_count()
  }
  timeToX(timeMs: number): number {
    return this.h.time_to_x(timeMs)
  }
  eventTimeToX(timeMs: number): number {
    return this.h.event_time_to_x(timeMs)
  }
  xToTime(x: number): number {
    return this.h.x_to_time(x)
  }
  visibleTime(): readonly [number, number] | null {
    const [first, last] = this.h.visible_time()
    return first === undefined || last === undefined ? null : [first, last]
  }
  setVisibleTime(start: number, end: number): number {
    return this.h.set_visible_time(start, end)
  }
  setLinkedTime(timeMs: number | null): number {
    return this.h.set_linked_time(timeMs ?? NaN)
  }
  /** Linked crosshair at a fractional logical position (bar i at i); null clears. */
  setLinkedLogical(l: number | null): number {
    return this.h.set_linked_logical(l ?? NaN)
  }
  /** Logical positions at the plot's left and right edges (null before data and size). */
  visibleLogical(): readonly [number, number] | null {
    const [left, right] = this.h.visible_logical()
    return left === undefined || right === undefined ? null : [left, right]
  }
  /** Shows exactly [left, right] (logical) unless the spacing or pan limits clamp it. */
  setVisibleLogical(left: number, right: number): number {
    return this.h.set_visible_logical(left, right)
  }
  memoryBytes(): number {
    return this.h.memory_bytes()
  }
  free(): void {
    this.h.free()
  }
}
