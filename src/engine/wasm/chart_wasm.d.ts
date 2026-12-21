/* tslint:disable */
/* eslint-disable */

export class ChartHandle {
    free(): void;
    [Symbol.dispose](): void;
    bar_count(): number;
    /**
     * Length in 32-bit words of the last rendered `layer` buffer.
     */
    buffer_len(layer_id: number): number;
    drag(dx: number, dy: number): number;
    /**
     * Canvas x of the first bar starting at or after an event within the data.
     */
    event_time_to_x(t: number): number;
    /**
     * 0 none, 1 log unavailable (non-positive prices), 2 percent reference invalid.
     */
    fallback(): number;
    fit_all(): number;
    follow_latest(): boolean;
    /**
     * 0 none, 1 plot, 2 price axis, 3 time axis.
     */
    hit_region(x: number, y: number): number;
    is_dirty(layer_id: number): boolean;
    /**
     * Replaces the series in one call. `time` is UTC ms (BigInt64Array);
     * `volume` may be omitted, NaN = missing per bar. The offset table
     * (`tz_at` UTC ms, `tz_offset_min` minutes, valid until `tz_until`) must
     * cover every bar. Returns `Changes` bits.
     */
    load_ohlcv(time: BigInt64Array | bigint[], open: Float64Array | number[], high: Float64Array | number[], low: Float64Array | number[], close: Float64Array | number[], volume: Float64Array | number[] | null | undefined, tz_at: BigInt64Array | bigint[], tz_offset_min: Int32Array | number[], tz_until: bigint, decimals: number): number;
    /**
     * Estimated chart-owned bytes, including render buffers and spare capacity.
     */
    memory_bytes(): number;
    constructor();
    pan(dx: number): number;
    pointer_leave(): number;
    pointer_move(x: number, y: number): number;
    price_axis_pan(dy: number): number;
    price_axis_zoom(anchor_y: number, factor: number): number;
    /**
     * Requested mode: 0 linear, 1 log, 2 percent.
     */
    price_mode(): number;
    range_auto(): boolean;
    /**
     * Rebuilds `layer` (0 main, 1 overlay) if dirty; returns its pointer.
     */
    render(layer_id: number): number;
    reset(): number;
    resize(css_w: number, css_h: number, dpr: number): number;
    scroll_to_latest(): number;
    set_auto(): number;
    /**
     * Legend title (symbol, interval label), printable ASCII ≤ 32 bytes each.
     * Non-ASCII names belong in DOM, not the canvas legend (ADR-004).
     */
    set_legend_title(symbol: string, interval: string): number;
    /**
     * Crosshair at a fractional logical position (bar `i` centered at `i`) from
     * a chart sharing this chart's session axis; NaN clears it.
     */
    set_linked_logical(l: number): number;
    /**
     * Crosshair time (UTC ms) published by a linked chart; NaN clears it.
     */
    set_linked_time(t: number): number;
    /**
     * 0 = linear, 1 = log, 2 = percent; anything else is ignored.
     */
    set_price_mode(mode: number): number;
    /**
     * Per-character advances for ASCII 0x20..=0x7E (95 values) of the loaded
     * chart font, plus ascent/descent, all in CSS px.
     */
    set_text_metrics(advances: Float32Array | number[], ascent: number, descent: number): number;
    /**
     * Shows exactly the logical range `[left, right]` unless the spacing or pan
     * limits clamp it (read back with `visible_logical`). Returns `Changes` bits.
     */
    set_visible_logical(left: number, right: number): number;
    /**
     * Fits the bars starting in `[start, end]` (UTC ms) to the plot. Returns `Changes` bits.
     */
    set_visible_time(start: number, end: number): number;
    /**
     * Canvas x (CSS px) of the bar at or before `t` (UTC ms); NaN before the data.
     */
    time_to_x(t: number): number;
    /**
     * Inclusive indices of visible bars, queried on demand by consumers.
     */
    visible_bars(): Uint32Array;
    /**
     * `[left, right]` logical positions at the plot edges; empty without bars.
     */
    visible_logical(): Float64Array;
    /**
     * `[first, last]` visible bar start times (UTC ms); empty without bars.
     */
    visible_time(): Float64Array;
    /**
     * Start time (UTC ms) of the bar nearest canvas `x`; NaN in whitespace.
     */
    x_to_time(x: number): number;
    zoom(anchor_x: number, factor: number): number;
}

/**
 * A parsed timeframe token (CHART_FEEL_SPEC §5). The only timeframe parser
 * is `chart_core::Interval::parse`; TS calls it through [`parse_interval`].
 */
export class IntervalInfo {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Count after normalization (`60` → 1 hour).
     */
    count: number;
    /**
     * English description: "5 minutes", "1 month".
     */
    label: string;
    /**
     * Canonical token: `30S`, `5`, `4H`, `1D`, `1W`, `3M`, `1Y`.
     */
    token: string;
    /**
     * Unit letter: `S`, `m` (minute), `H`, `D`, `W`, `M`, `Y`.
     */
    unit: string;
}

/**
 * Shares one horizontal viewport and up to two vertical scales across caller-supplied series.
 */
export class LineComparisonHandle {
    free(): void;
    [Symbol.dispose](): void;
    add(x: BigInt64Array | bigint[], value: Float64Array | number[], present: Uint8Array | number[], right: boolean, visible: boolean): void;
    add_horizontal_annotation(right: boolean, value: number): void;
    add_region(start: bigint, end: bigint): void;
    autoscale(): void;
    clear_fixed_axis(right: boolean): void;
    configure_area(index: number, baseline: number): void;
    configure_band(index: number, lower: Float64Array | number[]): void;
    configure_bar(index: number, group: number): void;
    configure_floating_bar(index: number, group: number, lower: Float64Array | number[]): void;
    event_groups_v1(width: number, pitch: number): number;
    extent(right: boolean, high: boolean): number;
    fills_v1(index: number, w: number, h: number): number;
    fraction_at(t: number): number;
    hit(f: number): number | undefined;
    navigate(anchor: number, factor: number, shift: number): void;
    constructor();
    rectangles_v1(index: number, w: number, h: number): number;
    reference_y(right: boolean, h: number): number | undefined;
    regions_v1(w: number): number;
    row(index: number, time: bigint): number | undefined;
    set_category_axis(count: number): void;
    set_event_times(times: BigInt64Array | bigint[]): void;
    set_fixed_axis(right: boolean, low: number, high: number): void;
    set_navigation_domain(start: number, end: number): void;
    set_numeric_axis(): void;
    set_reference(right: boolean, value: number): void;
    set_visible(index: number, visible: boolean): void;
    set_visible_time(start: number, end: number): boolean;
    step(from: bigint | null | undefined, forward: boolean): number | undefined;
    styled_rectangles_v1(index: number, w: number, h: number): number;
    time_at(f: number): number;
    value_y(right: boolean, value: number, height: number): number | undefined;
    vertices_v1(index: number, w: number, h: number): number;
    words(): number;
    x_ticks_v1(width: number): number;
}

export class MatrixAxisHandle {
    free(): void;
    [Symbol.dispose](): void;
    first(): number;
    geometry_v1(size: number): number;
    hit(fraction: number): number | undefined;
    load_projection(values: Float64Array | number[]): void;
    navigate(anchor: number, factor: number, shift: number): void;
    constructor(count: number, coordinates: Float64Array | number[]);
    /**
     * Borrow one projected coordinate per requested column. NaN encodes a gap.
     */
    project_v1(size: number, first: number, count: number): number;
    range(): Float64Array;
    reset(): void;
    reveal(index: number): void;
    words(): number;
}

export class StatisticalAxisHandle {
    free(): void;
    [Symbol.dispose](): void;
    bin(edge_count: number, x: number, include_tails: boolean): number | undefined;
    layout_v1(size: number): number;
    nearest(y: StatisticalAxisHandle, count: number, x: number, y_px: number, radius: number): number | undefined;
    constructor(min: number, max: number, reversed: boolean, values: Float64Array | number[]);
    ticks(size: number, min_gap: number): Float64Array;
}

/**
 * Parses a chart interval token, case-insensitively; throws
 * with an explanation for invalid input.
 */
export function parse_interval(token: string): IntervalInfo;

/**
 * Render geometry protocol version written in every buffer header.
 */
export function protocol_version(): number;

/**
 * Version of the chart core compiled into this WASM module.
 */
export function version(): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_charthandle_free: (a: number, b: number) => void;
    readonly __wbg_get_intervalinfo_count: (a: number) => number;
    readonly __wbg_get_intervalinfo_label: (a: number) => [number, number];
    readonly __wbg_get_intervalinfo_token: (a: number) => [number, number];
    readonly __wbg_get_intervalinfo_unit: (a: number) => [number, number];
    readonly __wbg_intervalinfo_free: (a: number, b: number) => void;
    readonly __wbg_linecomparisonhandle_free: (a: number, b: number) => void;
    readonly __wbg_matrixaxishandle_free: (a: number, b: number) => void;
    readonly __wbg_set_intervalinfo_count: (a: number, b: number) => void;
    readonly __wbg_set_intervalinfo_label: (a: number, b: number, c: number) => void;
    readonly __wbg_set_intervalinfo_token: (a: number, b: number, c: number) => void;
    readonly __wbg_set_intervalinfo_unit: (a: number, b: number, c: number) => void;
    readonly __wbg_statisticalaxishandle_free: (a: number, b: number) => void;
    readonly charthandle_bar_count: (a: number) => number;
    readonly charthandle_buffer_len: (a: number, b: number) => number;
    readonly charthandle_drag: (a: number, b: number, c: number) => number;
    readonly charthandle_event_time_to_x: (a: number, b: number) => number;
    readonly charthandle_fallback: (a: number) => number;
    readonly charthandle_fit_all: (a: number) => number;
    readonly charthandle_follow_latest: (a: number) => number;
    readonly charthandle_hit_region: (a: number, b: number, c: number) => number;
    readonly charthandle_is_dirty: (a: number, b: number) => number;
    readonly charthandle_load_ohlcv: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number, q: number, r: bigint, s: number) => [number, number, number];
    readonly charthandle_memory_bytes: (a: number) => number;
    readonly charthandle_new: () => [number, number, number];
    readonly charthandle_pan: (a: number, b: number) => number;
    readonly charthandle_pointer_leave: (a: number) => number;
    readonly charthandle_pointer_move: (a: number, b: number, c: number) => number;
    readonly charthandle_price_axis_pan: (a: number, b: number) => number;
    readonly charthandle_price_axis_zoom: (a: number, b: number, c: number) => number;
    readonly charthandle_price_mode: (a: number) => number;
    readonly charthandle_range_auto: (a: number) => number;
    readonly charthandle_render: (a: number, b: number) => number;
    readonly charthandle_reset: (a: number) => number;
    readonly charthandle_resize: (a: number, b: number, c: number, d: number) => number;
    readonly charthandle_scroll_to_latest: (a: number) => number;
    readonly charthandle_set_auto: (a: number) => number;
    readonly charthandle_set_legend_title: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly charthandle_set_linked_logical: (a: number, b: number) => number;
    readonly charthandle_set_linked_time: (a: number, b: number) => number;
    readonly charthandle_set_price_mode: (a: number, b: number) => number;
    readonly charthandle_set_text_metrics: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly charthandle_set_visible_logical: (a: number, b: number, c: number) => number;
    readonly charthandle_set_visible_time: (a: number, b: number, c: number) => number;
    readonly charthandle_time_to_x: (a: number, b: number) => number;
    readonly charthandle_visible_bars: (a: number) => [number, number];
    readonly charthandle_visible_logical: (a: number) => [number, number];
    readonly charthandle_visible_time: (a: number) => [number, number];
    readonly charthandle_x_to_time: (a: number, b: number) => number;
    readonly charthandle_zoom: (a: number, b: number, c: number) => number;
    readonly linecomparisonhandle_add: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number];
    readonly linecomparisonhandle_add_horizontal_annotation: (a: number, b: number, c: number) => [number, number];
    readonly linecomparisonhandle_add_region: (a: number, b: bigint, c: bigint) => [number, number];
    readonly linecomparisonhandle_autoscale: (a: number) => void;
    readonly linecomparisonhandle_clear_fixed_axis: (a: number, b: number) => void;
    readonly linecomparisonhandle_configure_area: (a: number, b: number, c: number) => [number, number];
    readonly linecomparisonhandle_configure_band: (a: number, b: number, c: number, d: number) => [number, number];
    readonly linecomparisonhandle_configure_bar: (a: number, b: number, c: number) => void;
    readonly linecomparisonhandle_configure_floating_bar: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly linecomparisonhandle_event_groups_v1: (a: number, b: number, c: number) => number;
    readonly linecomparisonhandle_extent: (a: number, b: number, c: number) => number;
    readonly linecomparisonhandle_fills_v1: (a: number, b: number, c: number, d: number) => number;
    readonly linecomparisonhandle_fraction_at: (a: number, b: number) => number;
    readonly linecomparisonhandle_hit: (a: number, b: number) => [number, number];
    readonly linecomparisonhandle_navigate: (a: number, b: number, c: number, d: number) => void;
    readonly linecomparisonhandle_new: () => number;
    readonly linecomparisonhandle_rectangles_v1: (a: number, b: number, c: number, d: number) => number;
    readonly linecomparisonhandle_reference_y: (a: number, b: number, c: number) => [number, number];
    readonly linecomparisonhandle_regions_v1: (a: number, b: number) => number;
    readonly linecomparisonhandle_row: (a: number, b: number, c: bigint) => number;
    readonly linecomparisonhandle_set_category_axis: (a: number, b: number) => [number, number];
    readonly linecomparisonhandle_set_event_times: (a: number, b: number, c: number) => [number, number];
    readonly linecomparisonhandle_set_fixed_axis: (a: number, b: number, c: number, d: number) => [number, number];
    readonly linecomparisonhandle_set_navigation_domain: (a: number, b: number, c: number) => void;
    readonly linecomparisonhandle_set_numeric_axis: (a: number) => void;
    readonly linecomparisonhandle_set_reference: (a: number, b: number, c: number) => void;
    readonly linecomparisonhandle_set_visible: (a: number, b: number, c: number) => void;
    readonly linecomparisonhandle_set_visible_time: (a: number, b: number, c: number) => [number, number, number];
    readonly linecomparisonhandle_step: (a: number, b: number, c: bigint, d: number) => [number, number];
    readonly linecomparisonhandle_styled_rectangles_v1: (a: number, b: number, c: number, d: number) => number;
    readonly linecomparisonhandle_time_at: (a: number, b: number) => number;
    readonly linecomparisonhandle_value_y: (a: number, b: number, c: number, d: number) => [number, number];
    readonly linecomparisonhandle_vertices_v1: (a: number, b: number, c: number, d: number) => number;
    readonly linecomparisonhandle_words: (a: number) => number;
    readonly linecomparisonhandle_x_ticks_v1: (a: number, b: number) => number;
    readonly matrixaxishandle_first: (a: number) => number;
    readonly matrixaxishandle_geometry_v1: (a: number, b: number) => number;
    readonly matrixaxishandle_hit: (a: number, b: number) => number;
    readonly matrixaxishandle_load_projection: (a: number, b: number, c: number) => void;
    readonly matrixaxishandle_navigate: (a: number, b: number, c: number, d: number) => void;
    readonly matrixaxishandle_new: (a: number, b: number, c: number) => [number, number, number];
    readonly matrixaxishandle_project_v1: (a: number, b: number, c: number, d: number) => number;
    readonly matrixaxishandle_range: (a: number) => [number, number];
    readonly matrixaxishandle_reset: (a: number) => void;
    readonly matrixaxishandle_reveal: (a: number, b: number) => void;
    readonly matrixaxishandle_words: (a: number) => number;
    readonly parse_interval: (a: number, b: number) => [number, number, number];
    readonly protocol_version: () => number;
    readonly statisticalaxishandle_bin: (a: number, b: number, c: number, d: number) => number;
    readonly statisticalaxishandle_layout_v1: (a: number, b: number) => number;
    readonly statisticalaxishandle_nearest: (a: number, b: number, c: number, d: number, e: number, f: number) => number;
    readonly statisticalaxishandle_new: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly statisticalaxishandle_ticks: (a: number, b: number, c: number) => [number, number];
    readonly version: () => [number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
