// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! wasm-bindgen boundary for `chart-core`. Only marshalling lives here; no chart logic.
//!
//! One `ChartHandle` per chart. Data enters in one call (typed arrays copied
//! once into WASM memory); every input returns `Changes` bits; `render(layer)`
//! returns a pointer into WASM memory and `buffer_len(layer)` its length in
//! 32-bit words (ADR-003). These numeric buffers are owned by Rust. JavaScript
//! must read them synchronously and never write them or retain views across
//! chart calls, callbacks, memory growth or free. JavaScript must reacquire
//! the pointer, length and memory.buffer for each draw. WASM memory is unshared
//! and the renderer runs on the same thread, outside any Rust borrow.

use chart_core::render::{Chart, ChartError, Layer, RenderConfig, TextMetrics};
use chart_core::{
    Fallback, Interval, IntervalUnit, OhlcvColumns, PriceMode, PriceScaleConfig, RangeMode,
    TimeScaleConfig, UtcOffsets,
};
use wasm_bindgen::prelude::*;

mod matrix;
mod statistical;

/// Version of the chart core compiled into this WASM module.
#[wasm_bindgen]
pub fn version() -> String {
    chart_core::VERSION.to_owned()
}

/// Render geometry protocol version written in every buffer header.
#[wasm_bindgen]
pub fn protocol_version() -> u32 {
    chart_core::render::protocol::PROTOCOL_VERSION
}

/// A parsed timeframe token (CHART_FEEL_SPEC §5). The only timeframe parser
/// is `chart_core::Interval::parse`; TS calls it through [`parse_interval`].
#[wasm_bindgen(getter_with_clone)]
#[derive(Clone, Debug, PartialEq)]
pub struct IntervalInfo {
    /// Canonical token: `30S`, `5`, `4H`, `1D`, `1W`, `3M`, `1Y`.
    pub token: String,
    /// English description: "5 minutes", "1 month".
    pub label: String,
    /// Count after normalization (`60` → 1 hour).
    pub count: u32,
    /// Unit letter: `S`, `m` (minute), `H`, `D`, `W`, `M`, `Y`.
    pub unit: String,
}

impl IntervalInfo {
    /// Native parse (tests and the wasm export); the error is a user-facing message.
    pub fn parse(token: &str) -> Result<IntervalInfo, String> {
        let i = Interval::parse(token).map_err(|e| e.to_string())?;
        let unit = match i.unit() {
            IntervalUnit::Second => "S",
            IntervalUnit::Minute => "m",
            IntervalUnit::Hour => "H",
            IntervalUnit::Day => "D",
            IntervalUnit::Week => "W",
            IntervalUnit::Month => "M",
            IntervalUnit::Year => "Y",
        };
        Ok(IntervalInfo {
            token: i.to_string(),
            label: i.describe().to_string(),
            count: u32::from(i.count()),
            unit: unit.to_owned(),
        })
    }
}

/// Parses a chart interval token, case-insensitively; throws
/// with an explanation for invalid input.
#[wasm_bindgen]
pub fn parse_interval(token: &str) -> Result<IntervalInfo, JsError> {
    IntervalInfo::parse(token).map_err(|e| JsError::new(&e))
}

fn layer(l: u8) -> Layer {
    if l == 1 { Layer::Overlay } else { Layer::Main }
}

#[wasm_bindgen]
pub struct ChartHandle {
    chart: Chart,
}

impl ChartHandle {
    /// Native constructor (tests and the wasm constructor).
    pub fn create() -> Result<ChartHandle, ChartError> {
        Ok(ChartHandle {
            chart: Chart::new(
                RenderConfig::default(),
                TimeScaleConfig::default(),
                PriceScaleConfig::default(),
            )?,
        })
    }

    #[allow(clippy::too_many_arguments)]
    pub fn load_columns(
        &mut self,
        time: Vec<i64>,
        open: Vec<f64>,
        high: Vec<f64>,
        low: Vec<f64>,
        close: Vec<f64>,
        volume: Option<Vec<f64>>,
        tz_at: Vec<i64>,
        tz_offset_min: Vec<i32>,
        tz_until: i64,
        decimals: u8,
    ) -> Result<u32, String> {
        let cols = OhlcvColumns::from_columns(time, open, high, low, close, volume)
            .map_err(|e| e.to_string())?;
        let tz = UtcOffsets::new(tz_at, tz_offset_min, tz_until).map_err(|e| e.to_string())?;
        self.chart
            .load(cols, tz, decimals)
            .map(|c| c.0)
            .map_err(|e| e.to_string())
    }

    pub fn chart(&self) -> &Chart {
        &self.chart
    }
}

fn js(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

#[wasm_bindgen]
impl ChartHandle {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Result<ChartHandle, JsError> {
        Self::create().map_err(js)
    }

    /// Replaces the series in one call. `time` is UTC ms (BigInt64Array);
    /// `volume` may be omitted, NaN = missing per bar. The offset table
    /// (`tz_at` UTC ms, `tz_offset_min` minutes, valid until `tz_until`) must
    /// cover every bar. Returns `Changes` bits.
    #[allow(clippy::too_many_arguments)]
    pub fn load_ohlcv(
        &mut self,
        time: Vec<i64>,
        open: Vec<f64>,
        high: Vec<f64>,
        low: Vec<f64>,
        close: Vec<f64>,
        volume: Option<Vec<f64>>,
        tz_at: Vec<i64>,
        tz_offset_min: Vec<i32>,
        tz_until: i64,
        decimals: u8,
    ) -> Result<u32, JsError> {
        self.load_columns(
            time,
            open,
            high,
            low,
            close,
            volume,
            tz_at,
            tz_offset_min,
            tz_until,
            decimals,
        )
        .map_err(js)
    }

    /// Per-character advances for ASCII 0x20..=0x7E (95 values) of the loaded
    /// chart font, plus ascent/descent, all in CSS px.
    pub fn set_text_metrics(
        &mut self,
        advances: &[f32],
        ascent: f32,
        descent: f32,
    ) -> Result<u32, JsError> {
        let m = TextMetrics::new(advances, ascent, descent)
            .ok_or_else(|| JsError::new("invalid text metrics"))?;
        Ok(self.chart.set_text_metrics(m).0)
    }

    /// Legend title (symbol, interval label), printable ASCII ≤ 32 bytes each.
    /// Non-ASCII names belong in DOM, not the canvas legend (ADR-004).
    pub fn set_legend_title(&mut self, symbol: &str, interval: &str) -> Result<u32, JsError> {
        self.chart
            .set_legend_title(symbol, interval)
            .map(|c| c.0)
            .map_err(js)
    }

    pub fn resize(&mut self, css_w: f64, css_h: f64, dpr: f64) -> u32 {
        self.chart.resize(css_w, css_h, dpr).0
    }
    pub fn pan(&mut self, dx: f64) -> u32 {
        self.chart.pan(dx).0
    }
    pub fn drag(&mut self, dx: f64, dy: f64) -> u32 {
        self.chart.drag(dx, dy).0
    }
    pub fn zoom(&mut self, anchor_x: f64, factor: f64) -> u32 {
        self.chart.zoom(anchor_x, factor).0
    }
    pub fn pointer_move(&mut self, x: f64, y: f64) -> u32 {
        self.chart.pointer_move(x, y).0
    }
    pub fn pointer_leave(&mut self) -> u32 {
        self.chart.pointer_leave().0
    }
    /// Crosshair time (UTC ms) published by a linked chart; NaN clears it.
    pub fn set_linked_time(&mut self, t: f64) -> u32 {
        let t = t.is_finite().then_some(t as i64);
        self.chart.set_linked_time(t).0
    }
    /// Canvas x (CSS px) of the bar at or before `t` (UTC ms); NaN before the data.
    pub fn time_to_x(&self, t: f64) -> f64 {
        if !t.is_finite() {
            return f64::NAN;
        }
        self.chart.time_to_x(t as i64).unwrap_or(f64::NAN)
    }
    /// Canvas x of the first bar starting at or after an event within the data.
    pub fn event_time_to_x(&self, t: f64) -> f64 {
        if !t.is_finite() {
            return f64::NAN;
        }
        self.chart
            .event_time_to_x(t.ceil() as i64)
            .unwrap_or(f64::NAN)
    }
    /// Start time (UTC ms) of the bar nearest canvas `x`; NaN in whitespace.
    pub fn x_to_time(&self, x: f64) -> f64 {
        self.chart.x_to_time(x).map_or(f64::NAN, |t| t as f64)
    }
    /// `[first, last]` visible bar start times (UTC ms); empty without bars.
    pub fn visible_time(&self) -> Vec<f64> {
        self.chart
            .visible_time()
            .map_or_else(Vec::new, |(a, b)| vec![a as f64, b as f64])
    }
    /// Fits the bars starting in `[start, end]` (UTC ms) to the plot. Returns `Changes` bits.
    pub fn set_visible_time(&mut self, start: f64, end: f64) -> u32 {
        if !start.is_finite() || !end.is_finite() {
            return 0;
        }
        self.chart.set_visible_time(start as i64, end as i64).0
    }
    /// Crosshair at a fractional logical position (bar `i` centered at `i`) from
    /// a chart sharing this chart's session axis; NaN clears it.
    pub fn set_linked_logical(&mut self, l: f64) -> u32 {
        self.chart.set_linked_logical(l.is_finite().then_some(l)).0
    }
    /// `[left, right]` logical positions at the plot edges; empty without bars.
    pub fn visible_logical(&self) -> Vec<f64> {
        self.chart
            .visible_logical()
            .map_or_else(Vec::new, |(a, b)| vec![a, b])
    }
    /// Shows exactly the logical range `[left, right]` unless the spacing or pan
    /// limits clamp it (read back with `visible_logical`). Returns `Changes` bits.
    pub fn set_visible_logical(&mut self, left: f64, right: f64) -> u32 {
        self.chart.set_visible_logical(left, right).0
    }
    pub fn reset(&mut self) -> u32 {
        self.chart.reset().0
    }
    pub fn fit_all(&mut self) -> u32 {
        self.chart.fit_all().0
    }
    pub fn scroll_to_latest(&mut self) -> u32 {
        self.chart.scroll_to_latest().0
    }
    /// 0 = linear, 1 = log, 2 = percent; anything else is ignored.
    pub fn set_price_mode(&mut self, mode: u8) -> u32 {
        match mode {
            0 => self.chart.set_price_mode(PriceMode::Linear).0,
            1 => self.chart.set_price_mode(PriceMode::Log).0,
            2 => self.chart.set_price_mode(PriceMode::Percent).0,
            _ => 0,
        }
    }
    pub fn price_axis_zoom(&mut self, anchor_y: f64, factor: f64) -> u32 {
        self.chart.price_axis_zoom(anchor_y, factor).0
    }
    pub fn price_axis_pan(&mut self, dy: f64) -> u32 {
        self.chart.price_axis_pan(dy).0
    }
    pub fn set_auto(&mut self) -> u32 {
        self.chart.set_auto().0
    }

    /// 0 none, 1 plot, 2 price axis, 3 time axis.
    pub fn hit_region(&self, x: f64, y: f64) -> u8 {
        self.chart.hit_region(x, y) as u8
    }

    /// Rebuilds `layer` (0 main, 1 overlay) if dirty; returns its pointer.
    pub fn render(&mut self, layer_id: u8) -> u32 {
        self.chart.render(layer(layer_id)).as_ptr() as u32
    }
    /// Length in 32-bit words of the last rendered `layer` buffer.
    pub fn buffer_len(&self, layer_id: u8) -> u32 {
        self.chart.rendered_buffer(layer(layer_id)).len() as u32
    }
    pub fn is_dirty(&self, layer_id: u8) -> bool {
        self.chart.is_dirty(layer(layer_id))
    }

    pub fn follow_latest(&self) -> bool {
        self.chart.follow_latest()
    }
    /// 0 none, 1 log unavailable (non-positive prices), 2 percent reference invalid.
    pub fn fallback(&self) -> u8 {
        match self.chart.viewport().price().fallback() {
            None => 0,
            Some(Fallback::LogNonPositive) => 1,
            Some(Fallback::PercentInvalidReference) => 2,
        }
    }
    /// Requested mode: 0 linear, 1 log, 2 percent.
    pub fn price_mode(&self) -> u8 {
        match self.chart.viewport().price().mode() {
            PriceMode::Linear => 0,
            PriceMode::Log => 1,
            PriceMode::Percent => 2,
        }
    }
    pub fn range_auto(&self) -> bool {
        self.chart.viewport().price().range_mode() == RangeMode::Auto
    }
    pub fn bar_count(&self) -> u32 {
        self.chart.series().len() as u32
    }
    /// Inclusive indices of visible bars, queried on demand by consumers.
    pub fn visible_bars(&self) -> Vec<u32> {
        let times = self.chart.series().columns().time();
        self.chart
            .viewport()
            .time()
            .visible_bars(times)
            .map_or_else(Vec::new, |bars| vec![bars.first as u32, bars.last as u32])
    }

    /// Estimated chart-owned bytes, including render buffers and spare capacity.
    pub fn memory_bytes(&self) -> f64 {
        self.chart.memory_bytes() as f64
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use chart_core::render::protocol as p;

    #[test]
    fn version_matches_core() {
        assert_eq!(super::version(), chart_core::VERSION);
        assert_eq!(super::protocol_version(), 3);
    }

    #[test]
    fn load_columns_validates_and_reports_changes() {
        let mut h = ChartHandle::create().unwrap();
        let _ = h.resize(800.0, 400.0, 1.0);
        let t: Vec<i64> = (0..100).map(|i| 1_700_000_000_000 + i * 60_000).collect();
        let px = vec![10.0; 100];
        let ok = h
            .load_columns(
                t.clone(),
                px.clone(),
                px.clone(),
                px.clone(),
                px.clone(),
                None,
                vec![0],
                vec![0],
                2_000_000_000_000,
                2,
            )
            .unwrap();
        assert_ne!(ok & 1, 0, "main dirty");
        assert_eq!(h.bar_count(), 100);
        // Table ending before the last bar: rejected, never UTC.
        let err = h
            .load_columns(
                t,
                px.clone(),
                px.clone(),
                px.clone(),
                px,
                None,
                vec![0],
                vec![0],
                1_700_000_000_000,
                2,
            )
            .unwrap_err();
        assert!(err.contains("does not cover"), "{err}");
        assert_eq!(h.bar_count(), 100, "failed load keeps the previous series");
    }

    #[test]
    fn render_pointer_and_len_describe_a_valid_buffer() {
        let mut h = ChartHandle::create().unwrap();
        let _ = h.resize(800.0, 400.0, 2.0);
        let ptr = h.render(0);
        let len = h.buffer_len(0);
        let b = h.chart.render(Layer::Main);
        assert_eq!(ptr, b.as_ptr() as u32);
        assert_eq!(len as usize, b.len());
        assert_eq!(b[0], p::MAGIC);
    }

    #[test]
    fn legend_title_dirties_only_the_overlay() {
        let mut h = ChartHandle::create().unwrap();
        let _ = h.render(0);
        let _ = h.render(1);
        // Valid input only: JsError (the invalid path) needs a JS host.
        assert_eq!(h.set_legend_title("AAPL", "1m").unwrap(), 2);
        assert!(!h.is_dirty(0) && h.is_dirty(1));
    }

    const DAY: i64 = 86_400_000;

    /// 300 weekday sessions from Monday 2024-01-01 (weekends absent).
    fn weekday_chart() -> (ChartHandle, Vec<i64>) {
        let mut h = ChartHandle::create().unwrap();
        let _ = h.resize(800.0, 400.0, 1.0);
        let t: Vec<i64> = (0..420)
            .map(|d| 1_704_067_200_000 + d * DAY)
            .filter(|t| ((t / DAY) + 4) % 7 < 5)
            .take(300)
            .collect();
        let n = t.len();
        let px: Vec<f64> = (0..n).map(|i| 50.0 + i as f64 * 0.1).collect();
        h.load_columns(
            t.clone(),
            px.clone(),
            px.iter().map(|p| p + 1.0).collect(),
            px.iter().map(|p| p - 1.0).collect(),
            px,
            None,
            vec![0],
            vec![0],
            4_000_000_000_000,
            2,
        )
        .unwrap();
        (h, t)
    }

    #[test]
    fn caller_events_never_snap_backwards_or_outside_the_data() {
        let (h, t) = weekday_chart();
        let friday = t
            .windows(2)
            .rposition(|pair| pair[1] - pair[0] > DAY)
            .unwrap();
        let monday = t[friday + 1] as f64;
        let friday = t[friday] as f64;
        assert_eq!(h.event_time_to_x(friday), h.time_to_x(friday));
        assert_eq!(h.event_time_to_x(friday + 1.0), h.time_to_x(monday));
        for time in [t[0] as f64 - 1.0, t[t.len() - 1] as f64 + 1.0, f64::NAN] {
            assert!(h.event_time_to_x(time).is_nan());
        }
        assert!(
            ChartHandle::create()
                .unwrap()
                .event_time_to_x(friday)
                .is_nan()
        );
    }

    #[test]
    fn time_and_x_round_trip_on_bars() {
        let (h, t) = weekday_chart();
        let [first, last] = h.visible_time()[..] else {
            panic!("no visible bars")
        };
        let i = t.iter().position(|&x| x as f64 == last).unwrap();
        let x = h.time_to_x(t[i] as f64);
        assert!(x.is_finite());
        assert_eq!(h.x_to_time(x), t[i] as f64);
        // A weekend time maps to the Friday bar (at or before).
        let friday = t
            .iter()
            .rposition(|&x| ((x / DAY) + 4) % 7 == 4 && x as f64 <= last)
            .unwrap();
        assert_eq!(
            h.time_to_x((t[friday] + DAY + 3_600_000) as f64),
            h.time_to_x(t[friday] as f64)
        );
        assert!(h.time_to_x((t[0] - DAY) as f64).is_nan(), "before the data");
        assert!(first <= last);
    }

    #[test]
    fn set_visible_time_fits_the_requested_bars() {
        let (mut h, t) = weekday_chart();
        let changes = h.set_visible_time(t[100] as f64, t[159] as f64);
        assert_ne!(changes & 1, 0, "main dirty");
        let v = h.visible_time();
        assert_eq!(v, vec![t[100] as f64, t[159] as f64]);
        // Range edges between sessions snap inward to bars.
        let _ = h.set_visible_time((t[10] - 3_600_000) as f64, (t[40] + 3_600_000) as f64);
        assert_eq!(h.visible_time(), vec![t[10] as f64, t[40] as f64]);
        assert_eq!(
            h.set_visible_time((t[0] - 10 * DAY) as f64, (t[0] - DAY) as f64),
            0
        );
    }

    #[test]
    fn set_visible_logical_is_exact_and_round_trips() {
        let (mut h, _) = weekday_chart();
        let changes = h.set_visible_logical(100.3, 159.7);
        assert_ne!(changes & 1, 0, "main dirty");
        let v = h.visible_logical();
        assert!(
            (v[0] - 100.3).abs() < 1e-9 && (v[1] - 159.7).abs() < 1e-9,
            "{v:?}"
        );
        // Unchanged request: nothing to redraw.
        assert_eq!(h.set_visible_logical(v[0], v[1]) & 1, 0);
        // Beyond the spacing limit (50 px per bar): the span widens to plot / 50.
        let _ = h.set_visible_logical(100.0, 101.0);
        let v = h.visible_logical();
        assert!(
            v[1] - v[0] > 14.0 && v[1] - v[0] < 16.0,
            "spacing clamped: {v:?}"
        );
        assert!(h.visible_logical().len() == 2 && h.set_visible_logical(5.0, 5.0) == 0);
    }

    #[test]
    fn linked_logical_draws_between_bars() {
        let (mut h, _) = weekday_chart();
        let _ = h.set_visible_logical(100.0, 160.0);
        let _ = h.render(1);
        assert_eq!(h.set_linked_logical(120.5), 2, "overlay only");
        let _ = h.render(1);
        assert_eq!(
            h.chart.hover_index_for_tests(),
            Some(120),
            "bar at or before"
        );
        let _ = h.set_linked_logical(121.0);
        let _ = h.render(1);
        assert_eq!(h.chart.hover_index_for_tests(), Some(121));
        let _ = h.set_linked_logical(f64::NAN);
        let _ = h.render(1);
        assert_eq!(h.chart.hover_index_for_tests(), None);
    }

    #[test]
    fn linked_time_draws_a_vertical_crosshair_without_pointer() {
        let (mut h, t) = weekday_chart();
        let _ = h.render(1);
        let last = h.visible_time()[1];
        assert_eq!(h.set_linked_time(last), 2, "overlay only");
        assert_eq!(h.set_linked_time(last), 0, "unchanged");
        let _ = h.render(1);
        assert_eq!(
            h.chart.hover_index_for_tests(),
            t.iter().position(|&x| x as f64 == last)
        );
        let _ = h.set_linked_time(f64::NAN);
        let _ = h.render(1);
        assert_eq!(h.chart.hover_index_for_tests(), None);
    }

    #[test]
    fn parse_interval_uses_the_core_parser() {
        let i = IntervalInfo::parse("1d").unwrap();
        assert_eq!((i.token.as_str(), i.label.as_str()), ("1D", "1 day"));
        let h = IntervalInfo::parse("60").unwrap();
        assert_eq!((h.token.as_str(), h.count, h.unit.as_str()), ("1H", 1, "H"));
        let m = IntervalInfo::parse("1m").unwrap();
        assert_eq!((m.token.as_str(), m.unit.as_str()), ("1M", "M"));
        assert_eq!(IntervalInfo::parse("5").unwrap().unit, "m");
        let e = IntervalInfo::parse("5x").unwrap_err();
        assert!(e.contains("unknown unit"), "{e}");
    }
}

/// Shares one horizontal viewport and up to two vertical scales across caller-supplied series.
#[wasm_bindgen]
#[derive(Default)]
pub struct LineComparisonHandle {
    chart: chart_core::line::LineComparison,
    x_ticks: Vec<f64>,
    words: usize,
}

#[wasm_bindgen]
impl LineComparisonHandle {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }
    pub fn set_numeric_axis(&mut self) {
        self.set_x_axis(chart_core::line::ComparisonXAxis::Numeric);
    }
    pub fn set_category_axis(&mut self, count: u32) -> Result<(), JsError> {
        let count = std::num::NonZeroU32::new(count)
            .ok_or_else(|| JsError::new("Expected at least one category"))?;
        self.set_x_axis(chart_core::line::ComparisonXAxis::Categories(count));
        Ok(())
    }
    fn set_x_axis(&mut self, axis: chart_core::line::ComparisonXAxis) {
        self.chart.set_x_axis(axis);
        self.x_ticks.reserve(chart_core::render::ticks::MAX_TICKS);
    }
    pub fn x_ticks_v1(&mut self, width: u32) -> usize {
        self.chart.x_ticks(width, &mut self.x_ticks);
        self.words = self.x_ticks.len();
        self.x_ticks.as_ptr() as usize
    }
    pub fn add(
        &mut self,
        x: Vec<i64>,
        value: Vec<f64>,
        present: Vec<u8>,
        right: bool,
        visible: bool,
    ) -> Result<(), JsError> {
        let points = chart_core::PointColumns::from_columns(x, value)
            .map_err(|e| JsError::new(&e.to_string()))?;
        self.chart.push(
            chart_core::line::LineSeries::new(points, present).map_err(JsError::new)?,
            right,
            visible,
        );
        Ok(())
    }
    pub fn configure_bar(&mut self, index: usize, group: usize) {
        self.chart.configure_bar(index, group);
    }
    pub fn configure_floating_bar(
        &mut self,
        index: usize,
        group: usize,
        lower: Vec<f64>,
    ) -> Result<(), JsError> {
        self.chart
            .configure_floating_bar(index, group, lower)
            .map_err(JsError::new)
    }
    pub fn rectangles_v1(&mut self, index: usize, w: u32, h: u32) -> usize {
        let words = self.chart.rectangles(index, w, h);
        self.words = words.len();
        words.as_ptr() as usize
    }
    pub fn styled_rectangles_v1(&mut self, index: usize, w: u32, h: u32) -> usize {
        let words = self.chart.styled_rectangles(index, w, h);
        self.words = words.len();
        words.as_ptr() as usize
    }
    pub fn configure_area(&mut self, index: usize, baseline: f64) -> Result<(), JsError> {
        self.chart
            .configure_area(index, baseline)
            .map_err(JsError::new)
    }
    pub fn configure_band(&mut self, index: usize, lower: Vec<f64>) -> Result<(), JsError> {
        self.chart
            .configure_band(index, lower)
            .map_err(JsError::new)
    }
    pub fn add_region(&mut self, start: i64, end: i64) -> Result<(), JsError> {
        self.chart.add_region(start, end).map_err(JsError::new)
    }
    pub fn set_event_times(&mut self, times: Vec<i64>) -> Result<(), JsError> {
        self.chart.set_event_times(times).map_err(JsError::new)
    }
    pub fn event_groups_v1(&mut self, width: u32, pitch: f64) -> usize {
        let words = self.chart.event_groups(width, pitch);
        self.words = words.len();
        words.as_ptr() as usize
    }
    pub fn add_horizontal_annotation(&mut self, right: bool, value: f64) -> Result<(), JsError> {
        self.chart
            .add_horizontal_annotation(right, value)
            .map_err(JsError::new)
    }
    pub fn value_y(&self, right: bool, value: f64, height: u32) -> Option<f64> {
        self.chart.value_y(right, value, height)
    }
    pub fn fills_v1(&mut self, index: usize, w: u32, h: u32) -> usize {
        let words = self.chart.fill_geometry(index, w, h);
        self.words = words.len();
        words.as_ptr() as usize
    }
    pub fn regions_v1(&mut self, w: u32) -> usize {
        let words = self.chart.region_geometry(w);
        self.words = words.len();
        words.as_ptr() as usize
    }
    pub fn set_reference(&mut self, right: bool, value: f64) {
        self.chart.set_reference(right, value);
    }
    pub fn reference_y(&self, right: bool, h: u32) -> Option<f64> {
        self.chart.reference_y(right, h)
    }
    pub fn set_visible(&mut self, index: usize, visible: bool) {
        self.chart.set_visible(index, visible);
    }
    pub fn set_fixed_axis(&mut self, right: bool, low: f64, high: f64) -> Result<(), JsError> {
        self.chart
            .set_fixed_axis(right, low, high)
            .map_err(JsError::new)
    }
    pub fn clear_fixed_axis(&mut self, right: bool) {
        self.chart.clear_fixed_axis(right);
    }
    pub fn autoscale(&mut self) {
        self.chart.autoscale();
    }
    pub fn extent(&self, right: bool, high: bool) -> f64 {
        self.chart
            .extent(right)
            .map_or(f64::NAN, |e| e[usize::from(high)])
    }
    pub fn vertices_v1(&mut self, index: usize, w: u32, h: u32) -> usize {
        let words = self.chart.geometry(index, w, h);
        self.words = words.len();
        words.as_ptr() as usize
    }
    pub fn words(&self) -> usize {
        self.words
    }
    pub fn navigate(&mut self, anchor: f64, factor: f64, shift: f64) {
        self.chart.navigate(anchor, factor, shift);
    }
    pub fn set_visible_time(&mut self, start: f64, end: f64) -> Result<bool, JsError> {
        self.chart
            .set_visible_time(start, end)
            .map_err(JsError::new)
    }
    pub fn set_navigation_domain(&mut self, start: f64, end: f64) {
        self.chart.set_navigation_domain(start, end);
    }
    pub fn time_at(&self, f: f64) -> f64 {
        self.chart.viewport().map_or(f64::NAN, |v| v.time_at(f))
    }
    pub fn fraction_at(&self, t: f64) -> f64 {
        self.chart.viewport().map_or(f64::NAN, |v| v.fraction_at(t))
    }
    pub fn hit(&self, f: f64) -> Option<f64> {
        self.chart.hit(f).map(|t| t as f64)
    }
    pub fn step(&self, from: Option<i64>, forward: bool) -> Option<f64> {
        self.chart.step(from, forward).map(|t| t as f64)
    }
    pub fn row(&self, index: usize, time: i64) -> Option<usize> {
        self.chart.row(index, time)
    }
}
