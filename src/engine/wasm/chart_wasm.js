/* @ts-self-types="./chart_wasm.d.ts" */

export class ChartHandle {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        ChartHandleFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_charthandle_free(ptr, 0);
    }
    /**
     * @returns {number}
     */
    bar_count() {
        const ret = wasm.charthandle_bar_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Length in 32-bit words of the last rendered `layer` buffer.
     * @param {number} layer_id
     * @returns {number}
     */
    buffer_len(layer_id) {
        const ret = wasm.charthandle_buffer_len(this.__wbg_ptr, layer_id);
        return ret >>> 0;
    }
    /**
     * @param {number} dx
     * @param {number} dy
     * @returns {number}
     */
    drag(dx, dy) {
        const ret = wasm.charthandle_drag(this.__wbg_ptr, dx, dy);
        return ret >>> 0;
    }
    /**
     * Canvas x of the first bar starting at or after an event within the data.
     * @param {number} t
     * @returns {number}
     */
    event_time_to_x(t) {
        const ret = wasm.charthandle_event_time_to_x(this.__wbg_ptr, t);
        return ret;
    }
    /**
     * 0 none, 1 log unavailable (non-positive prices), 2 percent reference invalid.
     * @returns {number}
     */
    fallback() {
        const ret = wasm.charthandle_fallback(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    fit_all() {
        const ret = wasm.charthandle_fit_all(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {boolean}
     */
    follow_latest() {
        const ret = wasm.charthandle_follow_latest(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * 0 none, 1 plot, 2 price axis, 3 time axis.
     * @param {number} x
     * @param {number} y
     * @returns {number}
     */
    hit_region(x, y) {
        const ret = wasm.charthandle_hit_region(this.__wbg_ptr, x, y);
        return ret;
    }
    /**
     * @param {number} layer_id
     * @returns {boolean}
     */
    is_dirty(layer_id) {
        const ret = wasm.charthandle_is_dirty(this.__wbg_ptr, layer_id);
        return ret !== 0;
    }
    /**
     * Replaces the series in one call. `time` is UTC ms (BigInt64Array);
     * `volume` may be omitted, NaN = missing per bar. The offset table
     * (`tz_at` UTC ms, `tz_offset_min` minutes, valid until `tz_until`) must
     * cover every bar. Returns `Changes` bits.
     * @param {BigInt64Array | bigint[]} time
     * @param {Float64Array | number[]} open
     * @param {Float64Array | number[]} high
     * @param {Float64Array | number[]} low
     * @param {Float64Array | number[]} close
     * @param {Float64Array | number[] | null | undefined} volume
     * @param {BigInt64Array | bigint[]} tz_at
     * @param {Int32Array | number[]} tz_offset_min
     * @param {bigint} tz_until
     * @param {number} decimals
     * @returns {number}
     */
    load_ohlcv(time, open, high, low, close, volume, tz_at, tz_offset_min, tz_until, decimals) {
        const val9 = BigInt.asIntN(64, tz_until);
        const val10 = +decimals;
        let ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3, ptr4, len4, ptr5, len5, ptr6, len6, ptr7, len7;
        try {
            ptr0 = passArray64ToWasm0(time, wasm.__wbindgen_malloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF64ToWasm0(open, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
            ptr2 = passArrayF64ToWasm0(high, wasm.__wbindgen_malloc);
            len2 = WASM_VECTOR_LEN;
            ptr3 = passArrayF64ToWasm0(low, wasm.__wbindgen_malloc);
            len3 = WASM_VECTOR_LEN;
            ptr4 = passArrayF64ToWasm0(close, wasm.__wbindgen_malloc);
            len4 = WASM_VECTOR_LEN;
            ptr5 = isLikeNone(volume) ? 0 : passArrayF64ToWasm0(volume, wasm.__wbindgen_malloc);
            len5 = WASM_VECTOR_LEN;
            ptr6 = passArray64ToWasm0(tz_at, wasm.__wbindgen_malloc);
            len6 = WASM_VECTOR_LEN;
            ptr7 = passArray32ToWasm0(tz_offset_min, wasm.__wbindgen_malloc);
            len7 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr7) { wasm.__wbindgen_free(ptr7, len7 * 4, 4); }
            if (ptr6) { wasm.__wbindgen_free(ptr6, len6 * 8, 8); }
            if (ptr5) { wasm.__wbindgen_free(ptr5, len5 * 8, 8); }
            if (ptr4) { wasm.__wbindgen_free(ptr4, len4 * 8, 8); }
            if (ptr3) { wasm.__wbindgen_free(ptr3, len3 * 8, 8); }
            if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 8, 8); }
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
            throw e;
        }
        const ret = wasm.charthandle_load_ohlcv(this.__wbg_ptr, ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3, ptr4, len4, ptr5, len5, ptr6, len6, ptr7, len7, val9, val10);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * Estimated chart-owned bytes, including render buffers and spare capacity.
     * @returns {number}
     */
    memory_bytes() {
        const ret = wasm.charthandle_memory_bytes(this.__wbg_ptr);
        return ret;
    }
    constructor() {
        const ret = wasm.charthandle_new();
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        this.__wbg_ptr = ret[0];
        ChartHandleFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * @param {number} dx
     * @returns {number}
     */
    pan(dx) {
        const ret = wasm.charthandle_pan(this.__wbg_ptr, dx);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    pointer_leave() {
        const ret = wasm.charthandle_pointer_leave(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @param {number} x
     * @param {number} y
     * @returns {number}
     */
    pointer_move(x, y) {
        const ret = wasm.charthandle_pointer_move(this.__wbg_ptr, x, y);
        return ret >>> 0;
    }
    /**
     * @param {number} dy
     * @returns {number}
     */
    price_axis_pan(dy) {
        const ret = wasm.charthandle_price_axis_pan(this.__wbg_ptr, dy);
        return ret >>> 0;
    }
    /**
     * @param {number} anchor_y
     * @param {number} factor
     * @returns {number}
     */
    price_axis_zoom(anchor_y, factor) {
        const ret = wasm.charthandle_price_axis_zoom(this.__wbg_ptr, anchor_y, factor);
        return ret >>> 0;
    }
    /**
     * Requested mode: 0 linear, 1 log, 2 percent.
     * @returns {number}
     */
    price_mode() {
        const ret = wasm.charthandle_price_mode(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {boolean}
     */
    range_auto() {
        const ret = wasm.charthandle_range_auto(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Rebuilds `layer` (0 main, 1 overlay) if dirty; returns its pointer.
     * @param {number} layer_id
     * @returns {number}
     */
    render(layer_id) {
        const ret = wasm.charthandle_render(this.__wbg_ptr, layer_id);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    reset() {
        const ret = wasm.charthandle_reset(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @param {number} css_w
     * @param {number} css_h
     * @param {number} dpr
     * @returns {number}
     */
    resize(css_w, css_h, dpr) {
        const ret = wasm.charthandle_resize(this.__wbg_ptr, css_w, css_h, dpr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    scroll_to_latest() {
        const ret = wasm.charthandle_scroll_to_latest(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    set_auto() {
        const ret = wasm.charthandle_set_auto(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Legend title (symbol, interval label), printable ASCII ≤ 32 bytes each.
     * Non-ASCII names belong in DOM, not the canvas legend (ADR-004).
     * @param {string} symbol
     * @param {string} interval
     * @returns {number}
     */
    set_legend_title(symbol, interval) {
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passStringToWasm0(symbol, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passStringToWasm0(interval, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 1, 1); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
            throw e;
        }
        const ret = wasm.charthandle_set_legend_title(this.__wbg_ptr, ptr0, len0, ptr1, len1);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * Crosshair at a fractional logical position (bar `i` centered at `i`) from
     * a chart sharing this chart's session axis; NaN clears it.
     * @param {number} l
     * @returns {number}
     */
    set_linked_logical(l) {
        const ret = wasm.charthandle_set_linked_logical(this.__wbg_ptr, l);
        return ret >>> 0;
    }
    /**
     * Crosshair time (UTC ms) published by a linked chart; NaN clears it.
     * @param {number} t
     * @returns {number}
     */
    set_linked_time(t) {
        const ret = wasm.charthandle_set_linked_time(this.__wbg_ptr, t);
        return ret >>> 0;
    }
    /**
     * 0 = linear, 1 = log, 2 = percent; anything else is ignored.
     * @param {number} mode
     * @returns {number}
     */
    set_price_mode(mode) {
        const ret = wasm.charthandle_set_price_mode(this.__wbg_ptr, mode);
        return ret >>> 0;
    }
    /**
     * Per-character advances for ASCII 0x20..=0x7E (95 values) of the loaded
     * chart font, plus ascent/descent, all in CSS px.
     * @param {Float32Array | number[]} advances
     * @param {number} ascent
     * @param {number} descent
     * @returns {number}
     */
    set_text_metrics(advances, ascent, descent) {
        const val2 = +ascent;
        const val3 = +descent;
        const ptr0 = passArrayF32ToWasm0(advances, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.charthandle_set_text_metrics(this.__wbg_ptr, ptr0, len0, val2, val3);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * Shows exactly the logical range `[left, right]` unless the spacing or pan
     * limits clamp it (read back with `visible_logical`). Returns `Changes` bits.
     * @param {number} left
     * @param {number} right
     * @returns {number}
     */
    set_visible_logical(left, right) {
        const ret = wasm.charthandle_set_visible_logical(this.__wbg_ptr, left, right);
        return ret >>> 0;
    }
    /**
     * Fits the bars starting in `[start, end]` (UTC ms) to the plot. Returns `Changes` bits.
     * @param {number} start
     * @param {number} end
     * @returns {number}
     */
    set_visible_time(start, end) {
        const ret = wasm.charthandle_set_visible_time(this.__wbg_ptr, start, end);
        return ret >>> 0;
    }
    /**
     * Canvas x (CSS px) of the bar at or before `t` (UTC ms); NaN before the data.
     * @param {number} t
     * @returns {number}
     */
    time_to_x(t) {
        const ret = wasm.charthandle_time_to_x(this.__wbg_ptr, t);
        return ret;
    }
    /**
     * Inclusive indices of visible bars, queried on demand by consumers.
     * @returns {Uint32Array}
     */
    visible_bars() {
        const ret = wasm.charthandle_visible_bars(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * `[left, right]` logical positions at the plot edges; empty without bars.
     * @returns {Float64Array}
     */
    visible_logical() {
        const ret = wasm.charthandle_visible_logical(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * `[first, last]` visible bar start times (UTC ms); empty without bars.
     * @returns {Float64Array}
     */
    visible_time() {
        const ret = wasm.charthandle_visible_time(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Start time (UTC ms) of the bar nearest canvas `x`; NaN in whitespace.
     * @param {number} x
     * @returns {number}
     */
    x_to_time(x) {
        const ret = wasm.charthandle_x_to_time(this.__wbg_ptr, x);
        return ret;
    }
    /**
     * @param {number} anchor_x
     * @param {number} factor
     * @returns {number}
     */
    zoom(anchor_x, factor) {
        const ret = wasm.charthandle_zoom(this.__wbg_ptr, anchor_x, factor);
        return ret >>> 0;
    }
}
if (Symbol.dispose) ChartHandle.prototype[Symbol.dispose] = ChartHandle.prototype.free;

/**
 * A parsed timeframe token (CHART_FEEL_SPEC §5). The only timeframe parser
 * is `chart_core::Interval::parse`; TS calls it through [`parse_interval`].
 */
export class IntervalInfo {
    static __wrap(ptr) {
        const obj = Object.create(IntervalInfo.prototype);
        obj.__wbg_ptr = ptr;
        IntervalInfoFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        IntervalInfoFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_intervalinfo_free(ptr, 0);
    }
    /**
     * Count after normalization (`60` → 1 hour).
     * @returns {number}
     */
    get count() {
        const ret = wasm.__wbg_get_intervalinfo_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * English description: "5 minutes", "1 month".
     * @returns {string}
     */
    get label() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.__wbg_get_intervalinfo_label(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * Canonical token: `30S`, `5`, `4H`, `1D`, `1W`, `3M`, `1Y`.
     * @returns {string}
     */
    get token() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.__wbg_get_intervalinfo_token(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * Unit letter: `S`, `m` (minute), `H`, `D`, `W`, `M`, `Y`.
     * @returns {string}
     */
    get unit() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.__wbg_get_intervalinfo_unit(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * Count after normalization (`60` → 1 hour).
     * @param {number} arg0
     */
    set count(arg0) {
        wasm.__wbg_set_intervalinfo_count(this.__wbg_ptr, arg0);
    }
    /**
     * English description: "5 minutes", "1 month".
     * @param {string} arg0
     */
    set label(arg0) {
        const ptr0 = passStringToWasm0(arg0, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.__wbg_set_intervalinfo_label(this.__wbg_ptr, ptr0, len0);
    }
    /**
     * Canonical token: `30S`, `5`, `4H`, `1D`, `1W`, `3M`, `1Y`.
     * @param {string} arg0
     */
    set token(arg0) {
        const ptr0 = passStringToWasm0(arg0, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.__wbg_set_intervalinfo_token(this.__wbg_ptr, ptr0, len0);
    }
    /**
     * Unit letter: `S`, `m` (minute), `H`, `D`, `W`, `M`, `Y`.
     * @param {string} arg0
     */
    set unit(arg0) {
        const ptr0 = passStringToWasm0(arg0, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.__wbg_set_intervalinfo_unit(this.__wbg_ptr, ptr0, len0);
    }
}
if (Symbol.dispose) IntervalInfo.prototype[Symbol.dispose] = IntervalInfo.prototype.free;

/**
 * Shares one horizontal viewport and up to two vertical scales across caller-supplied series.
 */
export class LineComparisonHandle {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        LineComparisonHandleFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_linecomparisonhandle_free(ptr, 0);
    }
    /**
     * @param {BigInt64Array | bigint[]} x
     * @param {Float64Array | number[]} value
     * @param {Uint8Array | number[]} present
     * @param {boolean} right
     * @param {boolean} visible
     */
    add(x, value, present, right, visible) {
        const val4 = +right;
        const val5 = +visible;
        let ptr0, len0, ptr1, len1, ptr2, len2;
        try {
            ptr0 = passArray64ToWasm0(x, wasm.__wbindgen_malloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF64ToWasm0(value, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
            ptr2 = passArray8ToWasm0(present, wasm.__wbindgen_malloc);
            len2 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 1, 1); }
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
            throw e;
        }
        const ret = wasm.linecomparisonhandle_add(this.__wbg_ptr, ptr0, len0, ptr1, len1, ptr2, len2, val4, val5);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * @param {boolean} right
     * @param {number} value
     */
    add_horizontal_annotation(right, value) {
        const ret = wasm.linecomparisonhandle_add_horizontal_annotation(this.__wbg_ptr, right, value);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * @param {bigint} start
     * @param {bigint} end
     */
    add_region(start, end) {
        const ret = wasm.linecomparisonhandle_add_region(this.__wbg_ptr, start, end);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    autoscale() {
        wasm.linecomparisonhandle_autoscale(this.__wbg_ptr);
    }
    /**
     * @param {boolean} right
     */
    clear_fixed_axis(right) {
        wasm.linecomparisonhandle_clear_fixed_axis(this.__wbg_ptr, right);
    }
    /**
     * @param {number} index
     * @param {number} baseline
     */
    configure_area(index, baseline) {
        const ret = wasm.linecomparisonhandle_configure_area(this.__wbg_ptr, index, baseline);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * @param {number} index
     * @param {Float64Array | number[]} lower
     */
    configure_band(index, lower) {
        const val2 = +index;
        const ptr0 = passArrayF64ToWasm0(lower, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.linecomparisonhandle_configure_band(this.__wbg_ptr, val2, ptr0, len0);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * @param {number} index
     * @param {number} group
     */
    configure_bar(index, group) {
        wasm.linecomparisonhandle_configure_bar(this.__wbg_ptr, index, group);
    }
    /**
     * @param {number} index
     * @param {number} group
     * @param {Float64Array | number[]} lower
     */
    configure_floating_bar(index, group, lower) {
        const val2 = +index;
        const val3 = +group;
        const ptr0 = passArrayF64ToWasm0(lower, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.linecomparisonhandle_configure_floating_bar(this.__wbg_ptr, val2, val3, ptr0, len0);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * @param {number} width
     * @param {number} pitch
     * @returns {number}
     */
    event_groups_v1(width, pitch) {
        const ret = wasm.linecomparisonhandle_event_groups_v1(this.__wbg_ptr, width, pitch);
        return ret >>> 0;
    }
    /**
     * @param {boolean} right
     * @param {boolean} high
     * @returns {number}
     */
    extent(right, high) {
        const ret = wasm.linecomparisonhandle_extent(this.__wbg_ptr, right, high);
        return ret;
    }
    /**
     * @param {number} index
     * @param {number} w
     * @param {number} h
     * @returns {number}
     */
    fills_v1(index, w, h) {
        const ret = wasm.linecomparisonhandle_fills_v1(this.__wbg_ptr, index, w, h);
        return ret >>> 0;
    }
    /**
     * @param {number} t
     * @returns {number}
     */
    fraction_at(t) {
        const ret = wasm.linecomparisonhandle_fraction_at(this.__wbg_ptr, t);
        return ret;
    }
    /**
     * @param {number} f
     * @returns {number | undefined}
     */
    hit(f) {
        const ret = wasm.linecomparisonhandle_hit(this.__wbg_ptr, f);
        return ret[0] === 0 ? undefined : ret[1];
    }
    /**
     * @param {number} anchor
     * @param {number} factor
     * @param {number} shift
     */
    navigate(anchor, factor, shift) {
        wasm.linecomparisonhandle_navigate(this.__wbg_ptr, anchor, factor, shift);
    }
    constructor() {
        const ret = wasm.linecomparisonhandle_new();
        this.__wbg_ptr = ret;
        LineComparisonHandleFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * @param {number} index
     * @param {number} w
     * @param {number} h
     * @returns {number}
     */
    rectangles_v1(index, w, h) {
        const ret = wasm.linecomparisonhandle_rectangles_v1(this.__wbg_ptr, index, w, h);
        return ret >>> 0;
    }
    /**
     * @param {boolean} right
     * @param {number} h
     * @returns {number | undefined}
     */
    reference_y(right, h) {
        const ret = wasm.linecomparisonhandle_reference_y(this.__wbg_ptr, right, h);
        return ret[0] === 0 ? undefined : ret[1];
    }
    /**
     * @param {number} w
     * @returns {number}
     */
    regions_v1(w) {
        const ret = wasm.linecomparisonhandle_regions_v1(this.__wbg_ptr, w);
        return ret >>> 0;
    }
    /**
     * @param {number} index
     * @param {bigint} time
     * @returns {number | undefined}
     */
    row(index, time) {
        const ret = wasm.linecomparisonhandle_row(this.__wbg_ptr, index, time);
        return ret === Number.MAX_SAFE_INTEGER ? undefined : ret;
    }
    /**
     * @param {number} count
     */
    set_category_axis(count) {
        const ret = wasm.linecomparisonhandle_set_category_axis(this.__wbg_ptr, count);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * @param {BigInt64Array | bigint[]} times
     */
    set_event_times(times) {
        const ptr0 = passArray64ToWasm0(times, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.linecomparisonhandle_set_event_times(this.__wbg_ptr, ptr0, len0);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * @param {boolean} right
     * @param {number} low
     * @param {number} high
     */
    set_fixed_axis(right, low, high) {
        const ret = wasm.linecomparisonhandle_set_fixed_axis(this.__wbg_ptr, right, low, high);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * @param {number} start
     * @param {number} end
     */
    set_navigation_domain(start, end) {
        wasm.linecomparisonhandle_set_navigation_domain(this.__wbg_ptr, start, end);
    }
    set_numeric_axis() {
        wasm.linecomparisonhandle_set_numeric_axis(this.__wbg_ptr);
    }
    /**
     * @param {boolean} right
     * @param {number} value
     */
    set_reference(right, value) {
        wasm.linecomparisonhandle_set_reference(this.__wbg_ptr, right, value);
    }
    /**
     * @param {number} index
     * @param {boolean} visible
     */
    set_visible(index, visible) {
        wasm.linecomparisonhandle_set_visible(this.__wbg_ptr, index, visible);
    }
    /**
     * @param {number} start
     * @param {number} end
     * @returns {boolean}
     */
    set_visible_time(start, end) {
        const ret = wasm.linecomparisonhandle_set_visible_time(this.__wbg_ptr, start, end);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * @param {bigint | null | undefined} from
     * @param {boolean} forward
     * @returns {number | undefined}
     */
    step(from, forward) {
        const ret = wasm.linecomparisonhandle_step(this.__wbg_ptr, !isLikeNone(from), isLikeNone(from) ? BigInt(0) : from, forward);
        return ret[0] === 0 ? undefined : ret[1];
    }
    /**
     * @param {number} index
     * @param {number} w
     * @param {number} h
     * @returns {number}
     */
    styled_rectangles_v1(index, w, h) {
        const ret = wasm.linecomparisonhandle_styled_rectangles_v1(this.__wbg_ptr, index, w, h);
        return ret >>> 0;
    }
    /**
     * @param {number} f
     * @returns {number}
     */
    time_at(f) {
        const ret = wasm.linecomparisonhandle_time_at(this.__wbg_ptr, f);
        return ret;
    }
    /**
     * @param {boolean} right
     * @param {number} value
     * @param {number} height
     * @returns {number | undefined}
     */
    value_y(right, value, height) {
        const ret = wasm.linecomparisonhandle_value_y(this.__wbg_ptr, right, value, height);
        return ret[0] === 0 ? undefined : ret[1];
    }
    /**
     * @param {number} index
     * @param {number} w
     * @param {number} h
     * @returns {number}
     */
    vertices_v1(index, w, h) {
        const ret = wasm.linecomparisonhandle_vertices_v1(this.__wbg_ptr, index, w, h);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    words() {
        const ret = wasm.linecomparisonhandle_words(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @param {number} width
     * @returns {number}
     */
    x_ticks_v1(width) {
        const ret = wasm.linecomparisonhandle_x_ticks_v1(this.__wbg_ptr, width);
        return ret >>> 0;
    }
}
if (Symbol.dispose) LineComparisonHandle.prototype[Symbol.dispose] = LineComparisonHandle.prototype.free;

export class MatrixAxisHandle {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        MatrixAxisHandleFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_matrixaxishandle_free(ptr, 0);
    }
    /**
     * @returns {number}
     */
    first() {
        const ret = wasm.matrixaxishandle_first(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @param {number} size
     * @returns {number}
     */
    geometry_v1(size) {
        const ret = wasm.matrixaxishandle_geometry_v1(this.__wbg_ptr, size);
        return ret >>> 0;
    }
    /**
     * @param {number} fraction
     * @returns {number | undefined}
     */
    hit(fraction) {
        const ret = wasm.matrixaxishandle_hit(this.__wbg_ptr, fraction);
        return ret === Number.MAX_SAFE_INTEGER ? undefined : ret;
    }
    /**
     * @param {Float64Array | number[]} values
     */
    load_projection(values) {
        const ptr0 = passArrayF64ToWasm0(values, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.matrixaxishandle_load_projection(this.__wbg_ptr, ptr0, len0);
    }
    /**
     * @param {number} anchor
     * @param {number} factor
     * @param {number} shift
     */
    navigate(anchor, factor, shift) {
        wasm.matrixaxishandle_navigate(this.__wbg_ptr, anchor, factor, shift);
    }
    /**
     * @param {number} count
     * @param {Float64Array | number[]} coordinates
     */
    constructor(count, coordinates) {
        const val2 = +count;
        const ptr0 = passArrayF64ToWasm0(coordinates, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.matrixaxishandle_new(val2, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        this.__wbg_ptr = ret[0];
        MatrixAxisHandleFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * Borrow one projected coordinate per requested column. NaN encodes a gap.
     * @param {number} size
     * @param {number} first
     * @param {number} count
     * @returns {number}
     */
    project_v1(size, first, count) {
        const ret = wasm.matrixaxishandle_project_v1(this.__wbg_ptr, size, first, count);
        return ret >>> 0;
    }
    /**
     * @returns {Float64Array}
     */
    range() {
        const ret = wasm.matrixaxishandle_range(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    reset() {
        wasm.matrixaxishandle_reset(this.__wbg_ptr);
    }
    /**
     * @param {number} index
     */
    reveal(index) {
        wasm.matrixaxishandle_reveal(this.__wbg_ptr, index);
    }
    /**
     * @returns {number}
     */
    words() {
        const ret = wasm.matrixaxishandle_words(this.__wbg_ptr);
        return ret >>> 0;
    }
}
if (Symbol.dispose) MatrixAxisHandle.prototype[Symbol.dispose] = MatrixAxisHandle.prototype.free;

export class StatisticalAxisHandle {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        StatisticalAxisHandleFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_statisticalaxishandle_free(ptr, 0);
    }
    /**
     * @param {number} edge_count
     * @param {number} x
     * @param {boolean} include_tails
     * @returns {number | undefined}
     */
    bin(edge_count, x, include_tails) {
        const ret = wasm.statisticalaxishandle_bin(this.__wbg_ptr, edge_count, x, include_tails);
        return ret === Number.MAX_SAFE_INTEGER ? undefined : ret;
    }
    /**
     * @param {number} size
     * @returns {number}
     */
    layout_v1(size) {
        const ret = wasm.statisticalaxishandle_layout_v1(this.__wbg_ptr, size);
        return ret >>> 0;
    }
    /**
     * @param {StatisticalAxisHandle} y
     * @param {number} count
     * @param {number} x
     * @param {number} y_px
     * @param {number} radius
     * @returns {number | undefined}
     */
    nearest(y, count, x, y_px, radius) {
        _assertClass(y, StatisticalAxisHandle);
        const ret = wasm.statisticalaxishandle_nearest(this.__wbg_ptr, y.__wbg_ptr, count, x, y_px, radius);
        return ret === Number.MAX_SAFE_INTEGER ? undefined : ret;
    }
    /**
     * @param {number} min
     * @param {number} max
     * @param {boolean} reversed
     * @param {Float64Array | number[]} values
     */
    constructor(min, max, reversed, values) {
        const val2 = +min;
        const val3 = +max;
        const val4 = +reversed;
        const ptr0 = passArrayF64ToWasm0(values, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.statisticalaxishandle_new(val2, val3, val4, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        this.__wbg_ptr = ret[0];
        StatisticalAxisHandleFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * @param {number} size
     * @param {number} min_gap
     * @returns {Float64Array}
     */
    ticks(size, min_gap) {
        const ret = wasm.statisticalaxishandle_ticks(this.__wbg_ptr, size, min_gap);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
}
if (Symbol.dispose) StatisticalAxisHandle.prototype[Symbol.dispose] = StatisticalAxisHandle.prototype.free;

/**
 * Parses a chart interval token, case-insensitively; throws
 * with an explanation for invalid input.
 * @param {string} token
 * @returns {IntervalInfo}
 */
export function parse_interval(token) {
    const ptr0 = passStringToWasm0(token, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.parse_interval(ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return IntervalInfo.__wrap(ret[0]);
}

/**
 * Render geometry protocol version written in every buffer header.
 * @returns {number}
 */
export function protocol_version() {
    const ret = wasm.protocol_version();
    return ret >>> 0;
}

/**
 * Version of the chart core compiled into this WASM module.
 * @returns {string}
 */
export function version() {
    let deferred1_0;
    let deferred1_1;
    try {
        const ret = wasm.version();
        deferred1_0 = ret[0];
        deferred1_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
    }
}
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg_Error_208446807d0d1e30: function(arg0, arg1) {
            const ret = Error(getStringFromWasm0(arg0, arg1));
            return ret;
        },
        __wbg___wbindgen_throw_4c88d8bf264fd984: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            table.set(0, undefined);
            table.set(1024, undefined);
            table.set(1025, null);
            table.set(1026, true);
            table.set(1027, false);
        },
    };
    return {
        __proto__: null,
        "./chart_wasm_bg.js": import0,
    };
}

const ChartHandleFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_charthandle_free(ptr, 1));
const IntervalInfoFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_intervalinfo_free(ptr, 1));
const LineComparisonHandleFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_linecomparisonhandle_free(ptr, 1));
const MatrixAxisHandleFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_matrixaxishandle_free(ptr, 1));
const StatisticalAxisHandleFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_statisticalaxishandle_free(ptr, 1));

function _assertClass(instance, klass) {
    if (!(instance instanceof klass)) {
        throw new Error(`expected instance of ${klass.name}`);
    }
}

function getArrayF64FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat64ArrayMemory0().subarray(ptr / 8, ptr / 8 + len);
}

function getArrayU32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

let cachedBigUint64ArrayMemory0 = null;
function getBigUint64ArrayMemory0() {
    if (cachedBigUint64ArrayMemory0 === null || cachedBigUint64ArrayMemory0.byteLength === 0) {
        cachedBigUint64ArrayMemory0 = new BigUint64Array(wasm.memory.buffer);
    }
    return cachedBigUint64ArrayMemory0;
}

let cachedFloat32ArrayMemory0 = null;
function getFloat32ArrayMemory0() {
    if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) {
        cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
    }
    return cachedFloat32ArrayMemory0;
}

let cachedFloat64ArrayMemory0 = null;
function getFloat64ArrayMemory0() {
    if (cachedFloat64ArrayMemory0 === null || cachedFloat64ArrayMemory0.byteLength === 0) {
        cachedFloat64ArrayMemory0 = new Float64Array(wasm.memory.buffer);
    }
    return cachedFloat64ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let cachedUint32ArrayMemory0 = null;
function getUint32ArrayMemory0() {
    if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
        cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
    }
    return cachedUint32ArrayMemory0;
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function isLikeNone(x) {
    return x === undefined || x === null;
}

function passArray32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getUint32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArray64ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 8, 8) >>> 0;
    getBigUint64ArrayMemory0().set(arg, ptr / 8);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayF32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getFloat32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayF64ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 8, 8) >>> 0;
    getFloat64ArrayMemory0().set(arg, ptr / 8);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passStringToWasm0(arg, malloc, realloc) {
    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }
    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = cachedTextEncoder.encodeInto(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_externrefs.get(idx);
    wasm.__externref_table_dealloc(idx);
    return value;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(bytes) {
    numBytesDecoded += bytes.length;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
        cachedTextDecoder.decode();
        numBytesDecoded = bytes.length;
    }
    return cachedTextDecoder.decode(bytes);
}

const cachedTextEncoder = new TextEncoder();

if (!('encodeInto' in cachedTextEncoder)) {
    cachedTextEncoder.encodeInto = function (arg, view) {
        const buf = cachedTextEncoder.encode(arg);
        view.set(buf);
        return {
            read: arg.length,
            written: buf.length
        };
    };
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedBigUint64ArrayMemory0 = null;
    cachedFloat32ArrayMemory0 = null;
    cachedFloat64ArrayMemory0 = null;
    cachedUint32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (!module.ok) {
            throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
        }

        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

let __wbg_init_promise;
async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;
    if (__wbg_init_promise === undefined) {
        __wbg_init_promise = __wbg_init_once(module_or_path);
        __wbg_init_promise.catch(() => { __wbg_init_promise = undefined; });
    }
    return __wbg_init_promise;
}

async function __wbg_init_once(module_or_path) {

    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('chart_wasm_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
