// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! `Chart`: the per-chart render state machine. Owns the series, viewport,
//! layout, crosshair, text metrics, both layer buffers and their dirty flags.
//!
//! Inputs return [`Changes`] bits. `render(layer)` rebuilds a layer only when it
//! is dirty; otherwise it returns the previous buffer untouched (same `seq`).
//! Crosshair input dirties only the overlay layer.
//!
//! Per-frame work is O(pixel columns): candles/bars/ranges and time ticks come
//! from LOD buckets (≥ 1 device px each), price ticks from the visible range.
//! Scratch vectors are reused, so steady-state rendering does not allocate.

use super::format;
use super::legend::{self, LegendBounds, LegendLayout, LegendStyle, LegendValues};
use super::markers::{self, EventStyle, Group, TipContext, TipText};
use super::protocol::{self as p, Writer, stride};
use super::text::TextMetrics;
use super::ticks::{self, PriceTickParams, StepMemory, TimeCandidate, TimeStats};
use crate::events::{BarClock, EventColumns, EventStats, EventsError, PlacedEvents};
use crate::lod::LodSeries;
use crate::price_scale::{PriceMode, PriceScale, PriceScaleConfig, PriceScaleError, RangeMode};
use crate::series::{OhlcvColumns, SessionColumns};
use crate::time::{Interval, UtcMillis};
use crate::time_scale::{
    HorizontalMode, TimeScale, TimeScaleConfig, TimeScaleError, TimeSnap, index_at_or_after,
    index_at_or_before,
};
use crate::tz::UtcOffsets;
use crate::viewport::{ViewChange, Viewport};
use std::fmt;

/// Tunable render constants (ADR-003). Thresholds are in **device** px per bar.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct RenderConfig {
    /// Candles at ≥ this many device px per bar.
    pub candle_min_dev_px: f64,
    /// OHLC bars at ≥ this; below: range bars (LOD buckets ≥ 1 device px).
    pub bar_min_dev_px: f64,
    /// Candle body width as a fraction of bar spacing (rounded down to odd device px).
    pub body_fraction: f64,
    /// Volume histogram height as a fraction of plot height.
    pub volume_fraction: f64,
    pub price_ticks: PriceTickParams,
    /// Average px between time ticks used to pick the tick level.
    pub time_tick_min_gap: f64,
    /// Minimum px between neighbouring time labels (box to box).
    pub time_label_gap: f64,
    /// Extra px beyond each plot edge searched for time-tick candidates.
    pub time_tick_margin: f64,
    pub label_pad_x: f64,
    pub label_pad_y: f64,
    pub min_price_axis_w: f64,
    /// The price axis width grows in steps of this many px.
    pub price_axis_step: f64,
    /// Font size for the placeholder metrics used before the platform's arrive.
    pub fallback_font_px: f32,
    /// OHLCV legend spacing (ADR-004).
    pub legend: LegendStyle,
    /// Release-event markers and tooltip (ADR-005).
    pub events: EventStyle,
}

impl Default for RenderConfig {
    fn default() -> Self {
        RenderConfig {
            candle_min_dev_px: 5.0,
            bar_min_dev_px: 2.5,
            body_fraction: 0.75,
            volume_fraction: 0.18,
            price_ticks: PriceTickParams {
                min_gap: 32.0,
                keep_lo: 0.8,
                keep_hi: 3.0,
            },
            time_tick_min_gap: 80.0,
            time_label_gap: 8.0,
            time_tick_margin: 160.0,
            label_pad_x: 6.0,
            label_pad_y: 3.0,
            min_price_axis_w: 48.0,
            price_axis_step: 8.0,
            fallback_font_px: 11.0,
            legend: LegendStyle::default(),
            events: EventStyle::default(),
        }
    }
}

impl RenderConfig {
    fn valid(&self) -> bool {
        let pos = |v: f64| v.is_finite() && v > 0.0;
        let nonneg = |v: f64| v.is_finite() && v >= 0.0;
        pos(self.candle_min_dev_px)
            && pos(self.bar_min_dev_px)
            && self.bar_min_dev_px <= self.candle_min_dev_px
            && self.body_fraction > 0.0
            && self.body_fraction <= 1.0
            && self.volume_fraction >= 0.0
            && self.volume_fraction <= 1.0
            && pos(self.price_ticks.min_gap)
            && pos(self.price_ticks.keep_lo)
            && self.price_ticks.keep_lo <= 1.0
            && self.price_ticks.keep_hi >= 2.5
            && pos(self.time_tick_min_gap)
            && nonneg(self.time_label_gap)
            && nonneg(self.time_tick_margin)
            && nonneg(self.label_pad_x)
            && nonneg(self.label_pad_y)
            && nonneg(self.min_price_axis_w)
            && pos(self.price_axis_step)
            && self.fallback_font_px.is_finite()
            && self.fallback_font_px > 0.0
            && self.legend.valid()
            && self.events.valid()
    }
}

/// Bits returned by every input.
#[must_use]
#[derive(Copy, Clone, PartialEq, Eq, Debug, Default)]
pub struct Changes(pub u32);

impl Changes {
    pub const MAIN_DIRTY: u32 = 1;
    pub const OVERLAY_DIRTY: u32 = 1 << 1;
    /// `follow_latest` flipped ("scroll to latest" button).
    pub const FOLLOW_CHANGED: u32 = 1 << 2;
    /// Log/percent fallback flipped.
    pub const FALLBACK_CHANGED: u32 = 1 << 3;
    /// Requested price mode or Auto/Manual range mode changed.
    pub const MODE_CHANGED: u32 = 1 << 4;
    /// Pan limits altered the requested position.
    pub const CLAMPED: u32 = 1 << 5;

    pub fn has(self, bit: u32) -> bool {
        self.0 & bit != 0
    }
}

/// View applied by [`Chart::load_with`].
#[derive(Copy, Clone, PartialEq, Eq, Debug, Default)]
pub enum LoadView {
    /// Default bar spacing, latest bar + right margin (new chart, new interval).
    #[default]
    Reset,
    /// Keep the current bar spacing, latest bar + right margin (symbol switch).
    KeepSpacing,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Layer {
    Main,
    Overlay,
}

/// Pointer hit regions.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum Region {
    None = 0,
    Plot = 1,
    PriceAxis = 2,
    TimeAxis = 3,
}

#[derive(Clone, PartialEq, Debug)]
pub enum ChartError {
    InvalidConfig,
    TimeScale(TimeScaleError),
    PriceScale(PriceScaleError),
    /// The UTC-offset table doesn't cover every bar (never falls back to UTC).
    TzDoesNotCover {
        first: i64,
        last: i64,
        start: i64,
        until: i64,
    },
    /// Price decimals > [`MAX_DECIMALS`].
    InvalidDecimals(u8),
    /// Legend symbol/interval must be printable ASCII of at most
    /// [`MAX_LEGEND_TITLE`] bytes (the canvas legend is ASCII-only; other text goes in DOM).
    InvalidLegendTitle,
    /// Events can't be placed: see [`EventsError`].
    Events(EventsError),
    /// Events need a loaded series (its bars and time-zone table).
    NoSeries,
}

pub const MAX_LEGEND_TITLE: usize = 32;

pub const MAX_DECIMALS: u8 = 10;

/// A linked chart's crosshair: a time (drawn on the bar at or before it) or a
/// logical position on a shared session axis (drawn exactly there).
#[derive(Copy, Clone, PartialEq, Debug)]
enum LinkedCrosshair {
    Time(i64),
    Logical(f64),
}

impl fmt::Display for ChartError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ChartError::InvalidConfig => f.write_str("invalid render configuration"),
            ChartError::TimeScale(e) => write!(f, "{e}"),
            ChartError::PriceScale(e) => write!(f, "{e}"),
            ChartError::TzDoesNotCover {
                first,
                last,
                start,
                until,
            } => write!(
                f,
                "UTC-offset table [{start}, {until}) does not cover bars [{first}, {last}]"
            ),
            ChartError::InvalidDecimals(d) => write!(f, "price decimals {d} > {MAX_DECIMALS}"),
            ChartError::InvalidLegendTitle => write!(
                f,
                "legend symbol/interval must be printable ASCII, at most {MAX_LEGEND_TITLE} bytes"
            ),
            ChartError::Events(e) => write!(f, "{e}"),
            ChartError::NoSeries => f.write_str("load a series before its events"),
        }
    }
}

impl std::error::Error for ChartError {}

/// Canvas layout in CSS px.
#[derive(Copy, Clone, PartialEq, Debug, Default)]
pub struct Layout {
    pub css_w: f64,
    pub css_h: f64,
    pub dpr: f64,
    pub plot_w: f64,
    pub plot_h: f64,
    pub price_axis_w: f64,
    pub time_axis_h: f64,
}

#[derive(Copy, Clone, PartialEq, Debug)]
struct Label {
    anchor_x: f32,
    anchor_y: f32,
    bx: f32,
    by: f32,
    bw: f32,
    bh: f32,
    off: u32,
    len: u32,
    style: u32,
}

#[derive(Default)]
struct Scratch {
    values: Vec<f64>,
    cands: Vec<TimeCandidate>,
    /// Accepted time labels: (index, weight, box x0, box x1, text off, text len).
    accepted: Vec<(usize, u8, f64, f64, u32, u32)>,
    labels: Vec<Label>,
    text: Vec<u8>,
    s: String,
    /// Volume records before scaling: (x, volume, flags).
    vols: Vec<(f32, f64, u32)>,
    /// Event tooltip text.
    tip: TipText,
}

impl Scratch {
    fn push_text(&mut self) -> (u32, u32) {
        let off = self.text.len() as u32;
        self.text.extend_from_slice(self.s.as_bytes());
        (off, self.s.len() as u32)
    }
}

pub struct Chart {
    cfg: RenderConfig,
    vp: Viewport,
    series: LodSeries,
    tz: Option<UtcOffsets>,
    stats: Option<TimeStats>,
    decimals: u8,
    metrics: TextMetrics,
    layout: Layout,
    pointer: Option<(f64, f64)>,
    /// Crosshair published by a linked chart. Drawn as a vertical line while
    /// the local pointer is off the plot.
    linked: Option<LinkedCrosshair>,
    main: Vec<u32>,
    overlay: Vec<u32>,
    main_seq: u32,
    overlay_seq: u32,
    dirty: u32,
    step_mem: StepMemory,
    step_mode: Option<PriceMode>,
    scratch: Scratch,
    /// Data was loaded while the plot had no width: the load's view (latest
    /// bar + right margin, default or kept spacing) is applied once the plot
    /// gets a size.
    pending_reset: Option<LoadView>,
    legend_symbol: String,
    legend_interval: String,
    /// Per-series value bounds (slot widths); set by `load`.
    legend_bounds: Option<LegendBounds>,
    // Adjacent pointer positions often land in the same LOD bucket.
    legend_values: Option<LegendValues>,
    /// Cached slot layout and the plot width it was made for. Cleared when the
    /// metrics, title or series change.
    legend_layout: Option<(f64, LegendLayout)>,
    /// Bar under the crosshair at the last overlay build (`None` off the plot).
    hover_index: Option<usize>,
    /// Release events of the loaded series and their bar slots (ADR-005).
    events: Option<EventColumns>,
    placed: PlacedEvents,
    /// Marker groups for `groups_spacing` (NaN = stale).
    groups: Vec<Group>,
    groups_spacing: f64,
}

impl Chart {
    /// Inline state and owned heap capacities. Excludes allocator overhead and browser memory.
    pub fn memory_bytes(&self) -> usize {
        use crate::reserved;
        let scratch = &self.scratch;
        size_of::<Self>()
            + self.series.heap_bytes()
            + self.tz.as_ref().map_or(0, UtcOffsets::heap_bytes)
            + reserved(&self.main)
            + reserved(&self.overlay)
            + reserved(&scratch.values)
            + reserved(&scratch.cands)
            + reserved(&scratch.accepted)
            + reserved(&scratch.labels)
            + reserved(&scratch.text)
            + scratch.s.capacity()
            + reserved(&scratch.vols)
            + scratch.tip.heap_bytes()
            + self.legend_symbol.capacity()
            + self.legend_interval.capacity()
            + self.events.as_ref().map_or(0, EventColumns::heap_bytes)
            + reserved(&self.placed.slots)
            + reserved(&self.groups)
    }

    pub fn new(
        cfg: RenderConfig,
        time_cfg: TimeScaleConfig,
        price_cfg: PriceScaleConfig,
    ) -> Result<Self, ChartError> {
        if !cfg.valid() {
            return Err(ChartError::InvalidConfig);
        }
        let ts = TimeScale::new(time_cfg, HorizontalMode::LogicalBars, 0.0)
            .map_err(ChartError::TimeScale)?;
        let ps =
            PriceScale::new(price_cfg, PriceMode::Linear, 0.0).map_err(ChartError::PriceScale)?;
        let metrics = TextMetrics::uniform(cfg.fallback_font_px);
        let mut c = Chart {
            cfg,
            vp: Viewport::new(ts, ps),
            series: LodSeries::new(OhlcvColumns::default()),
            tz: None,
            stats: None,
            decimals: 2,
            metrics,
            layout: Layout {
                dpr: 1.0,
                price_axis_w: cfg.min_price_axis_w,
                ..Layout::default()
            },
            pointer: None,
            linked: None,
            main: Vec::new(),
            overlay: Vec::new(),
            main_seq: 0,
            overlay_seq: 0,
            dirty: Changes::MAIN_DIRTY | Changes::OVERLAY_DIRTY,
            step_mem: StepMemory::default(),
            step_mode: None,
            scratch: Scratch::default(),
            pending_reset: None,
            legend_symbol: String::new(),
            legend_interval: String::new(),
            legend_bounds: None,
            legend_values: None,
            legend_layout: None,
            hover_index: None,
            events: None,
            placed: PlacedEvents::default(),
            groups: Vec::new(),
            groups_spacing: f64::NAN,
        };
        let _ = c.relayout();
        Ok(c)
    }

    // ── queries ─────────────────────────────────────────────────────────

    pub fn viewport(&self) -> &Viewport {
        &self.vp
    }
    pub fn series(&self) -> &LodSeries {
        &self.series
    }
    pub fn layout(&self) -> Layout {
        self.layout
    }
    pub fn config(&self) -> &RenderConfig {
        &self.cfg
    }
    pub fn follow_latest(&self) -> bool {
        self.vp.time().follow_latest()
    }
    pub fn seq(&self, layer: Layer) -> u32 {
        match layer {
            Layer::Main => self.main_seq,
            Layer::Overlay => self.overlay_seq,
        }
    }
    pub fn is_dirty(&self, layer: Layer) -> bool {
        self.dirty & layer_bit(layer) != 0
    }

    pub fn hit_region(&self, x: f64, y: f64) -> Region {
        let l = &self.layout;
        if !(x.is_finite() && y.is_finite()) || x < 0.0 || y < 0.0 {
            return Region::None;
        }
        let in_x = x < l.plot_w;
        let in_y = y < l.plot_h;
        match (in_x, in_y) {
            (true, true) => Region::Plot,
            (false, true) if x < l.css_w => Region::PriceAxis,
            (true, false) if y < l.css_h => Region::TimeAxis,
            _ => Region::None,
        }
    }

    // ── change tracking ─────────────────────────────────────────────────

    /// Runs `f`, re-lays out, and reports what changed.
    fn track(&mut self, f: impl FnOnce(&mut Self) -> ViewChange) -> Changes {
        let vp0 = self.vp.clone();
        let l0 = self.layout;
        let follow0 = self.follow_latest();
        let mode0 = (self.vp.price().mode(), self.vp.price().range_mode());
        let fb0 = self.vp.price().fallback();
        let mut ch = f(self);
        let r = self.relayout();
        ch.clamped |= r.clamped;
        let mut bits = 0;
        if self.vp != vp0 || self.layout != l0 {
            bits |= Changes::MAIN_DIRTY | Changes::OVERLAY_DIRTY;
        }
        if self.follow_latest() != follow0 {
            bits |= Changes::FOLLOW_CHANGED;
        }
        if self.vp.price().fallback() != fb0 {
            bits |= Changes::FALLBACK_CHANGED;
        }
        if (self.vp.price().mode(), self.vp.price().range_mode()) != mode0 {
            bits |= Changes::MODE_CHANGED;
        }
        if ch.clamped {
            bits |= Changes::CLAMPED;
        }
        self.dirty |= bits & (Changes::MAIN_DIRTY | Changes::OVERLAY_DIRTY);
        Changes(bits)
    }

    fn mark_all(&mut self) -> Changes {
        self.dirty |= Changes::MAIN_DIRTY | Changes::OVERLAY_DIRTY;
        Changes(Changes::MAIN_DIRTY | Changes::OVERLAY_DIRTY)
    }

    /// Price-axis width (grows only, until reset) and plot size.
    fn relayout(&mut self) -> ViewChange {
        let mut out = ViewChange::default();
        let lh = f64::from(self.metrics.line_height());
        self.layout.time_axis_h = (lh + 2.0 * self.cfg.label_pad_y + 4.0).ceil();
        for _ in 0..2 {
            let need = self.needed_axis_width();
            if need > self.layout.price_axis_w {
                self.layout.price_axis_w = need;
            }
            let pw = (self.layout.css_w - self.layout.price_axis_w).max(0.0);
            let ph = (self.layout.css_h - self.layout.time_axis_h).max(0.0);
            if pw == self.layout.plot_w && ph == self.layout.plot_h {
                break;
            }
            self.layout.plot_w = pw;
            self.layout.plot_h = ph;
            let ch = self.vp.resize(&self.series, pw, ph);
            out.clamped |= ch.clamped;
            if pw > 0.0
                && let Some(view) = self.pending_reset.take()
            {
                // A zero-width reset clamps the right edge (pan limits); redo it.
                let ch = match view {
                    LoadView::Reset => self.vp.reset(&self.series),
                    LoadView::KeepSpacing => self.vp.scroll_to_latest(&self.series),
                };
                out.clamped |= ch.clamped;
            }
        }
        out
    }

    fn needed_axis_width(&mut self) -> f64 {
        let mut w: f32 = 0.0;
        if !self.series.is_empty() && self.layout.plot_h > 0.0 {
            let ps = self.vp.price();
            let last = self.series.columns().close().last().copied();
            for price in [ps.y_to_price(0.0), ps.y_to_price(ps.height()), last]
                .into_iter()
                .flatten()
            {
                self.fmt_price_display(price);
                w = w.max(self.metrics.width(&self.scratch.s));
            }
        }
        let need = f64::from(w) + 2.0 * self.cfg.label_pad_x;
        let step = self.cfg.price_axis_step;
        ((need / step).ceil() * step).max(self.cfg.min_price_axis_w)
    }

    fn reset_axis_width(&mut self) {
        self.layout.price_axis_w = self.cfg.min_price_axis_w;
    }

    /// Price as shown on the axis in the effective mode (percent vs reference).
    fn fmt_price_display(&mut self, price: f64) {
        let ps = self.vp.price();
        match (ps.effective_mode(), ps.reference()) {
            (PriceMode::Percent, Some(r)) => {
                format::percent(&mut self.scratch.s, 100.0 * (price / r - 1.0))
            }
            (PriceMode::Log, _) => format::log_price(&mut self.scratch.s, price, self.decimals),
            _ => format::price(&mut self.scratch.s, price, self.decimals),
        }
    }

    // ── data ────────────────────────────────────────────────────────────

    /// Replace the series. `tz` must cover every bar; `decimals` is the price
    /// display precision (≤ [`MAX_DECIMALS`]). The view resets to the latest bar
    /// at the default bar spacing.
    pub fn load(
        &mut self,
        cols: OhlcvColumns,
        tz: UtcOffsets,
        decimals: u8,
    ) -> Result<Changes, ChartError> {
        self.load_with(cols, tz, decimals, LoadView::Reset)
    }

    /// [`Chart::load`] with a choice of view: `KeepSpacing` keeps the current
    /// bar spacing (zoom level) and scrolls to the latest bar, as on a symbol
    /// switch (CHART_FEEL_SPEC §6). A failed load leaves everything unchanged.
    pub fn load_with(
        &mut self,
        cols: OhlcvColumns,
        tz: UtcOffsets,
        decimals: u8,
        view: LoadView,
    ) -> Result<Changes, ChartError> {
        if decimals > MAX_DECIMALS {
            return Err(ChartError::InvalidDecimals(decimals));
        }
        let times = cols.time();
        if let (Some(&first), Some(&last)) = (times.first(), times.last())
            && !tz.covers(first, last)
        {
            return Err(ChartError::TzDoesNotCover {
                first,
                last,
                start: tz.start(),
                until: tz.until(),
            });
        }
        let stats = TimeStats::compute(times, &tz).ok_or(ChartError::TzDoesNotCover {
            first: times.first().copied().unwrap_or(0),
            last: times.last().copied().unwrap_or(0),
            start: tz.start(),
            until: tz.until(),
        })?;
        Ok(self.track(|c| {
            // Events belong to the previous series' bars.
            c.events = None;
            c.placed = PlacedEvents::default();
            c.groups_spacing = f64::NAN;
            c.legend_bounds = Some(LegendBounds::compute(&cols, decimals));
            c.legend_layout = None;
            c.legend_values = None;
            c.series = LodSeries::new(cols);
            c.tz = Some(tz);
            c.stats = Some(stats);
            c.decimals = decimals;
            c.reset_axis_width();
            c.step_mem.reset();
            c.dirty |= Changes::MAIN_DIRTY | Changes::OVERLAY_DIRTY;
            c.pending_reset = (c.layout.plot_w <= 0.0).then_some(view);
            match view {
                LoadView::Reset => c.vp.reset(&c.series),
                LoadView::KeepSpacing => c.vp.scroll_to_latest(&c.series),
            }
        }))
    }

    /// Platform text metrics (after the chart font has loaded).
    pub fn set_text_metrics(&mut self, m: TextMetrics) -> Changes {
        if m == self.metrics {
            return Changes::default();
        }
        let ch = self.track(|c| {
            c.metrics = m;
            c.legend_layout = None;
            c.reset_axis_width();
            ViewChange::default()
        });
        Changes(ch.0 | self.mark_all().0)
    }

    /// Legend title: symbol and interval label (e.g. `AAPL`, `1m`). Printable
    /// ASCII only, at most [`MAX_LEGEND_TITLE`] bytes each. Dirties the overlay only.
    pub fn set_legend_title(
        &mut self,
        symbol: &str,
        interval: &str,
    ) -> Result<Changes, ChartError> {
        let ok =
            |s: &str| s.len() <= MAX_LEGEND_TITLE && s.bytes().all(|b| (0x20..=0x7e).contains(&b));
        if !(ok(symbol) && ok(interval)) {
            return Err(ChartError::InvalidLegendTitle);
        }
        if symbol == self.legend_symbol && interval == self.legend_interval {
            return Ok(Changes::default());
        }
        self.legend_symbol.clear();
        self.legend_symbol.push_str(symbol);
        self.legend_interval.clear();
        self.legend_interval.push_str(interval);
        self.legend_layout = None;
        self.dirty |= Changes::OVERLAY_DIRTY;
        Ok(Changes(Changes::OVERLAY_DIRTY))
    }

    /// Release events of the loaded series (ADR-005). Each is placed once on the
    /// first bar whose end is after its release; bar ends come from `sessions`
    /// (every bar must start inside one) and `interval`. Replaces earlier events;
    /// a new `load` clears them. A failed call changes nothing.
    pub fn set_events(
        &mut self,
        events: EventColumns,
        sessions: &SessionColumns,
        interval: Interval,
    ) -> Result<Changes, ChartError> {
        let tz = self.tz.as_ref().ok_or(ChartError::NoSeries)?;
        let clock = BarClock::new(self.series.columns().time(), interval, sessions, tz);
        let placed = PlacedEvents::place(&events, &clock).map_err(ChartError::Events)?;
        self.events = Some(events);
        self.placed = placed;
        self.groups_spacing = f64::NAN;
        Ok(self.mark_all())
    }

    pub fn clear_events(&mut self) -> Changes {
        if self.events.is_none() {
            return Changes::default();
        }
        self.events = None;
        self.placed = PlacedEvents::default();
        self.groups_spacing = f64::NAN;
        self.mark_all()
    }

    /// Placement counts of the current events (`None` without events).
    pub fn event_stats(&self) -> Option<EventStats> {
        self.events.as_ref().map(|_| self.placed.stats)
    }

    /// Current events and their slots (tests, debugging).
    pub fn events(&self) -> Option<(&EventColumns, &PlacedEvents)> {
        self.events.as_ref().map(|e| (e, &self.placed))
    }

    // ── input ───────────────────────────────────────────────────────────

    /// Canvas size in CSS px and device-pixel ratio. Invalid values are ignored.
    pub fn resize(&mut self, css_w: f64, css_h: f64, dpr: f64) -> Changes {
        let dimension =
            |v: f64| v >= 0.0 && (v as f32).is_finite() && v * dpr <= f64::from(u32::MAX);
        if !(dimension(css_w)
            && dimension(css_h)
            && (dpr as f32).is_finite()
            && dpr as f32 > 0.0
            && TimeScale::valid_width(self.vp.time().config(), css_w))
        {
            return Changes::default();
        }
        self.track(|c| {
            c.layout.css_w = css_w;
            c.layout.css_h = css_h;
            c.layout.dpr = dpr;
            ViewChange::default()
        })
    }

    /// Horizontal pan; positive `dx` drags content right.
    pub fn pan(&mut self, dx: f64) -> Changes {
        self.track(|c| c.vp.pan(&c.series, dx))
    }

    /// Plot drag: pans time; in Manual range mode also pans price (`dy` > 0 drags
    /// content down). In Auto mode a drag is time-only.
    pub fn drag(&mut self, dx: f64, dy: f64) -> Changes {
        self.track(|c| {
            let mut ch = c.vp.pan(&c.series, dx);
            if c.vp.price().range_mode() == RangeMode::Manual && dy != 0.0 {
                let p = c.vp.pan_price_axis(&c.series, dy);
                ch.clamped |= p.clamped;
                ch.fallback_changed |= p.fallback_changed;
            }
            ch
        })
    }

    /// Horizontal zoom anchored at canvas `anchor_x`; `factor` > 1 zooms in.
    pub fn zoom(&mut self, anchor_x: f64, factor: f64) -> Changes {
        self.track(|c| c.vp.zoom(&c.series, anchor_x, factor))
    }

    pub fn reset(&mut self) -> Changes {
        self.track(|c| c.vp.reset(&c.series))
    }
    pub fn fit_all(&mut self) -> Changes {
        self.track(|c| c.vp.fit_all(&c.series))
    }
    pub fn scroll_to_latest(&mut self) -> Changes {
        self.track(|c| c.vp.scroll_to_latest(&c.series))
    }

    pub fn set_price_mode(&mut self, mode: PriceMode) -> Changes {
        self.track(|c| {
            if c.vp.price().mode() != mode {
                c.reset_axis_width();
            }
            c.vp.set_price_mode(&c.series, mode)
        })
    }

    /// Vertical zoom around canvas `anchor_y` (price-axis drag). Switches to Manual.
    pub fn price_axis_zoom(&mut self, anchor_y: f64, factor: f64) -> Changes {
        self.track(|c| c.vp.zoom_price_axis(&c.series, anchor_y, factor))
    }

    /// Vertical pan of the price range. Switches to Manual.
    pub fn price_axis_pan(&mut self, dy: f64) -> Changes {
        self.track(|c| c.vp.pan_price_axis(&c.series, dy))
    }

    /// "Auto" toggle / price-axis double-click.
    pub fn set_auto(&mut self) -> Changes {
        self.track(|c| c.vp.set_price_auto(&c.series))
    }

    /// Crosshair position in canvas CSS px. Dirties the overlay only.
    pub fn pointer_move(&mut self, x: f64, y: f64) -> Changes {
        let p = (x.is_finite() && y.is_finite()).then_some((x, y));
        self.set_pointer(p)
    }

    pub fn pointer_leave(&mut self) -> Changes {
        self.set_pointer(None)
    }

    /// Bar under the crosshair at the last overlay build (tests of the WASM boundary).
    #[doc(hidden)]
    pub fn hover_index_for_tests(&self) -> Option<usize> {
        self.hover_index
    }

    /// Crosshair time from a linked chart (`None` clears), drawn on the bar at
    /// or before it. Shown only while the local pointer is off the plot.
    /// Dirties the overlay only.
    pub fn set_linked_time(&mut self, t: Option<i64>) -> Changes {
        self.set_linked(t.map(LinkedCrosshair::Time))
    }

    /// Crosshair at a fractional logical position (bar `i` is centered at
    /// `i`) from a linked chart that shares this chart's session axis: drawn
    /// exactly there, between bars when `l` is not whole. `None` clears.
    pub fn set_linked_logical(&mut self, l: Option<f64>) -> Changes {
        self.set_linked(l.filter(|l| l.is_finite()).map(LinkedCrosshair::Logical))
    }

    fn set_linked(&mut self, next: Option<LinkedCrosshair>) -> Changes {
        if next == self.linked {
            return Changes::default();
        }
        self.linked = next;
        self.dirty |= Changes::OVERLAY_DIRTY;
        Changes(Changes::OVERLAY_DIRTY)
    }

    /// Logical positions at the plot's left and right edges (bar `i` is
    /// centered at `i`). `None` without bars or plot.
    pub fn visible_logical(&self) -> Option<(f64, f64)> {
        let times = self.series.columns().time();
        if times.is_empty() || self.layout.plot_w <= 0.0 {
            return None;
        }
        let tf = self.vp.time().transform(times)?;
        Some((tf.x_to_logical(0.0), tf.x_to_logical(self.layout.plot_w)))
    }

    /// Shows exactly the logical range `[left, right]` across the plot width,
    /// unless the spacing or pan limits clamp it: read the result back with
    /// `visible_logical` (only pan clamps set `Changes::CLAMPED`).
    pub fn set_visible_logical(&mut self, left: f64, right: f64) -> Changes {
        if !(left.is_finite() && right.is_finite() && right > left)
            || self.layout.plot_w <= 0.0
            || self.series.is_empty()
        {
            return Changes::default();
        }
        self.track(|c| {
            let times = c.series.columns().time();
            let mut moved = ViewChange::default();
            for _ in 0..2 {
                let Some(tf) = c.vp.time().transform(times) else {
                    break;
                };
                let (x0, x1) = (tf.logical_to_x(left), tf.logical_to_x(right));
                if x1 > x0 && (x1 - x0 - c.layout.plot_w).abs() > 1e-9 {
                    let z = c.vp.zoom(&c.series, x0, c.layout.plot_w / (x1 - x0));
                    moved.clamped |= z.clamped;
                }
                let Some(tf) = c.vp.time().transform(times) else {
                    break;
                };
                let x0 = tf.logical_to_x(left);
                if x0 != 0.0 {
                    let p = c.vp.pan(&c.series, -x0);
                    moved.clamped |= p.clamped;
                }
            }
            moved
        })
    }

    /// Canvas x of the bar at or before `t` (`None` before the data or without a plot).
    pub fn time_to_x(&self, t: i64) -> Option<f64> {
        let times = self.series.columns().time();
        self.vp
            .time()
            .time_to_x(times, UtcMillis(t), TimeSnap::AtOrBefore)
    }

    /// Canvas x of the first bar starting at or after a caller event.
    /// Events outside the loaded time domain have no marker.
    pub fn event_time_to_x(&self, t: i64) -> Option<f64> {
        let times = self.series.columns().time();
        if t < *times.first()? {
            return None;
        }
        self.vp
            .time()
            .time_to_x(times, UtcMillis(t), TimeSnap::AtOrAfter)
    }

    /// Start time of the bar nearest canvas `x` (`None` in whitespace).
    pub fn x_to_time(&self, x: f64) -> Option<i64> {
        let times = self.series.columns().time();
        self.vp.time().x_to_time(times, x).map(|t| t.0)
    }

    /// Start times of the first and last visible bars.
    pub fn visible_time(&self) -> Option<(i64, i64)> {
        let times = self.series.columns().time();
        let bars = self.vp.time().visible_bars(times)?;
        Some((times[bars.first], times[bars.last]))
    }

    /// Fits the bars starting in `[start, end]` to the plot width (within the
    /// time scale's spacing and pan limits). Bars, not elapsed time, take the
    /// width: missing sessions consume no space. No-op without bars in range.
    pub fn set_visible_time(&mut self, start: i64, end: i64) -> Changes {
        let times = self.series.columns().time();
        let (Some(i0), Some(i1)) = (
            index_at_or_after(times, UtcMillis(start)),
            index_at_or_before(times, UtcMillis(end)),
        ) else {
            return Changes::default();
        };
        if i1 < i0 || self.layout.plot_w <= 0.0 {
            return Changes::default();
        }
        self.track(|c| {
            let times = c.series.columns().time();
            let mut moved = ViewChange::default();
            // Edges a quarter bar inside the outer bars, so `visible_bars` (which
            // counts bars within half a slot of the plot) reports exactly i0..=i1.
            let (l0, l1) = (i0 as f64 - 0.25, i1 as f64 + 0.25);
            // Two passes: a clamped zoom changes the pan target.
            for _ in 0..2 {
                let Some(tf) = c.vp.time().transform(times) else {
                    break;
                };
                let (x0, x1) = (tf.logical_to_x(l0), tf.logical_to_x(l1));
                if x1 > x0 {
                    let z = c.vp.zoom(&c.series, x0, c.layout.plot_w / (x1 - x0));
                    moved.clamped |= z.clamped;
                }
                let Some(tf) = c.vp.time().transform(times) else {
                    break;
                };
                let left = tf.logical_to_x(l0);
                if left != 0.0 {
                    let p = c.vp.pan(&c.series, -left);
                    moved.clamped |= p.clamped;
                }
            }
            moved
        })
    }

    fn set_pointer(&mut self, p: Option<(f64, f64)>) -> Changes {
        if p == self.pointer {
            return Changes::default();
        }
        self.pointer = p;
        self.dirty |= Changes::OVERLAY_DIRTY;
        Changes(Changes::OVERLAY_DIRTY)
    }

    // ── rendering ───────────────────────────────────────────────────────

    /// The layer's buffer, rebuilt only if dirty.
    pub fn render(&mut self, layer: Layer) -> &[u32] {
        if self.dirty & layer_bit(layer) != 0 {
            match layer {
                Layer::Main => self.build_main(),
                Layer::Overlay => self.build_overlay(),
            }
            self.dirty &= !layer_bit(layer);
        }
        self.rendered_buffer(layer)
    }

    /// Last rendered words, without updating the layer.
    pub fn rendered_buffer(&self, layer: Layer) -> &[u32] {
        match layer {
            Layer::Main => &self.main,
            Layer::Overlay => &self.overlay,
        }
    }

    /// (price style, body width in device px) at the current spacing and DPR.
    pub fn bar_style(&self) -> (u32, u32) {
        let s_dev = self.vp.time().spacing() * self.layout.dpr;
        let odd = |v: f64| {
            let f = v.floor().max(1.0) as u32;
            if f.is_multiple_of(2) { f - 1 } else { f }
        };
        if s_dev >= self.cfg.candle_min_dev_px {
            (p::style::CANDLE, odd(s_dev * self.cfg.body_fraction))
        } else if s_dev >= self.cfg.bar_min_dev_px {
            (p::style::OHLC_BAR, odd(s_dev))
        } else {
            (p::style::RANGE, 1)
        }
    }

    fn frame_flags(&self, uncovered: bool) -> u32 {
        let mut f = 0;
        if !self.series.is_empty() {
            f |= p::frame_flags::HAS_DATA;
        }
        if uncovered {
            f |= p::frame_flags::TZ_UNCOVERED;
        }
        if self.vp.price().fallback().is_some() {
            f |= p::frame_flags::FALLBACK;
        }
        if self.vp.price().range_mode() == RangeMode::Manual {
            f |= p::frame_flags::RANGE_MANUAL;
        }
        f
    }

    fn write_frame(&self, w: &mut Writer<'_>, flags: u32) {
        let l = &self.layout;
        let (style, body) = self.bar_style();
        w.section(0, stride::FRAME);
        for v in [
            l.css_w, l.css_h, l.dpr, 0.0, 0.0, l.plot_w, l.plot_h, l.plot_w,
        ] {
            w.f(v as f32);
        }
        w.f(l.price_axis_w as f32);
        w.f(l.plot_h as f32);
        w.f(l.time_axis_h as f32);
        w.f(self.vp.time().spacing() as f32);
        w.u(body);
        w.u(style);
        w.f(l.plot_h as f32);
        w.u(flags);
        w.rec();
        w.end_section();
    }

    fn label_box_h(&self) -> f64 {
        f64::from(self.metrics.line_height()) + 2.0 * self.cfg.label_pad_y
    }

    /// Baseline y that vertically centers text on `cy`.
    fn baseline_for_center(&self, cy: f64) -> f64 {
        cy + f64::from(self.metrics.ascent - self.metrics.descent) / 2.0
    }

    /// Price-axis label centered at `cy`; text from `scratch.s`.
    fn axis_label(&mut self, cy: f64, style: u32) -> Label {
        let bh = self.label_box_h();
        let (off, len) = self.scratch.push_text();
        let ax = self.layout.plot_w;
        Label {
            anchor_x: (ax + self.cfg.label_pad_x) as f32,
            anchor_y: self.baseline_for_center(cy) as f32,
            bx: ax as f32,
            by: (cy - bh / 2.0) as f32,
            bw: self.layout.price_axis_w as f32,
            bh: bh as f32,
            off,
            len,
            style: style | (p::label::ALIGN_LEFT << p::label::ALIGN_SHIFT),
        }
    }

    fn build_main(&mut self) {
        self.main_seq = self.main_seq.wrapping_add(1);
        let mut main = std::mem::take(&mut self.main);
        self.scratch.labels.clear();
        self.scratch.text.clear();

        let has_view = !self.series.is_empty()
            && self.layout.plot_w > 0.0
            && self.layout.plot_h > 0.0
            && self.tz.is_some();
        let mut uncovered = false;

        // Price ticks (values in display units) → scratch.values.
        if has_view {
            self.compute_price_ticks();
        } else {
            self.scratch.values.clear();
        }

        // Last price.
        let last_price = if has_view { self.last_price() } else { None };

        let mut w = Writer::begin(&mut main, p::LAYER_MAIN, self.main_seq, &p::MAIN_SECTIONS);
        // Time ticks first: FRAME carries the TZ_UNCOVERED flag they detect.
        if has_view {
            self.compute_time_ticks(&mut uncovered);
        } else {
            self.scratch.accepted.clear();
        }
        self.write_frame(&mut w, self.frame_flags(uncovered));

        // GRID_H + price labels.
        w.section(1, stride::GRID_H);
        let last_box = last_price.map(|(y, _)| {
            let h = self.label_box_h();
            (y - h / 2.0, y + h / 2.0)
        });
        let bh = self.label_box_h();
        let n_ticks = self.scratch.values.len();
        for i in 0..n_ticks {
            let v = self.scratch.values[i];
            let Some(y) = self.tick_y(v) else { continue };
            if !(0.0..=self.layout.plot_h).contains(&y) {
                continue;
            }
            w.f(y as f32);
            w.u(0);
            w.rec();
            if y - bh / 2.0 < 0.0 || y + bh / 2.0 > self.layout.plot_h {
                continue;
            }
            if let Some((a, b)) = last_box
                && y + bh / 2.0 > a
                && y - bh / 2.0 < b
            {
                continue; // grid label yields to the last-price label
            }
            self.fmt_tick(v);
            let l = self.axis_label(y, p::label::PRICE_TICK);
            self.scratch.labels.push(l);
        }
        w.end_section();

        // GRID_V + time labels.
        w.section(2, stride::GRID_V);
        let ty = self.layout.plot_h;
        let baseline = ty + self.cfg.label_pad_y + 2.0 + f64::from(self.metrics.ascent);
        let tf = self.vp.time().transform(self.series.columns().time());
        if let Some(tf) = tf {
            for k in 0..self.scratch.accepted.len() {
                let (idx, wt, x0, x1, off, len) = self.scratch.accepted[k];
                let x = tf.logical_to_x(idx as f64);
                if (0.0..=self.layout.plot_w).contains(&x) {
                    w.f(x as f32);
                    w.u(u32::from(wt));
                    w.rec();
                }
                if x0 >= 0.0 && x1 <= self.layout.plot_w {
                    self.scratch.labels.push(Label {
                        anchor_x: x as f32,
                        anchor_y: baseline as f32,
                        bx: x0 as f32,
                        by: ty as f32,
                        bw: (x1 - x0) as f32,
                        bh: self.layout.time_axis_h as f32,
                        off,
                        len,
                        style: p::label::TIME_TICK
                            | (p::label::ALIGN_CENTER << p::label::ALIGN_SHIFT)
                            | (u32::from(wt) << p::label::EXTRA_SHIFT),
                    });
                }
            }
        }
        w.end_section();

        // PRICE_BARS + VOLUME.
        w.section(3, stride::PRICE_BARS);
        self.scratch.vols.clear();
        if has_view {
            self.write_bars(&mut w);
        }
        w.end_section();
        w.section(4, stride::VOLUME);
        let vmax = self.scratch.vols.iter().fold(0.0f64, |m, v| m.max(v.1));
        let base = self.layout.plot_h;
        let vh = self.layout.plot_h * self.cfg.volume_fraction;
        for &(x, v, flags) in &self.scratch.vols {
            let top = if vmax > 0.0 {
                base - v / vmax * vh
            } else {
                base
            };
            w.f(x);
            w.f(top as f32);
            w.u(flags);
            w.rec();
        }
        w.end_section();

        // LAST_PRICE + its label.
        w.section(5, stride::LAST_PRICE);
        if let Some((y, d)) = last_price {
            w.f(y as f32);
            w.u(d);
            w.rec();
            if let Some(&c) = self.series.columns().close().last() {
                self.fmt_price_display(c);
                let l = self.axis_label(y, p::label::LAST_PRICE | (d << p::label::EXTRA_SHIFT));
                self.scratch.labels.push(l);
            }
        }
        w.end_section();

        w.section(6, stride::EVENT_MARKERS);
        if has_view {
            self.write_markers(&mut w);
        }
        w.end_section();

        write_labels(&mut w, 7, &self.scratch.labels, &self.scratch.text);
        w.finish();
        self.main = main;
    }

    fn tick_y(&self, v: f64) -> Option<f64> {
        let ps = self.vp.price();
        match ps.effective_mode() {
            PriceMode::Log => ps.price_to_y(v),
            _ => Some(ps.u_to_y(v)),
        }
    }

    fn fmt_tick(&mut self, v: f64) {
        match self.vp.price().effective_mode() {
            PriceMode::Percent => format::percent(&mut self.scratch.s, v),
            PriceMode::Log => format::log_price(&mut self.scratch.s, v, self.decimals),
            _ => format::price(&mut self.scratch.s, v, self.decimals),
        }
    }

    fn compute_price_ticks(&mut self) {
        let ps = self.vp.price();
        let mode = ps.effective_mode();
        if self.step_mode != Some(mode) {
            self.step_mem.reset();
            self.step_mode = Some(mode);
        }
        let (lo, hi) = ps.u_range();
        let h = ps.height();
        let quantum = 10f64.powi(-i32::from(self.decimals));
        let out = &mut self.scratch.values;
        match mode {
            PriceMode::Linear => ticks::linear_ticks(
                lo,
                hi,
                h,
                quantum,
                &self.cfg.price_ticks,
                &mut self.step_mem,
                out,
            ),
            PriceMode::Percent => ticks::linear_ticks(
                lo,
                hi,
                h,
                0.01,
                &self.cfg.price_ticks,
                &mut self.step_mem,
                out,
            ),
            PriceMode::Log => {
                let ps = self.vp.price();
                ticks::log_ticks(
                    crate::price_scale::log_price(lo),
                    crate::price_scale::log_price(hi),
                    h,
                    quantum,
                    self.cfg.price_ticks.min_gap,
                    |v| ps.price_to_y(v).unwrap_or(f64::NAN),
                    out,
                )
            }
        }
    }

    /// (y, direction) of the latest close if it's inside the plot.
    fn last_price(&self) -> Option<(f64, u32)> {
        let c = self.series.columns().close();
        let last = *c.last()?;
        let y = self.vp.price().price_to_y(last)?;
        if !(0.0..=self.layout.plot_h).contains(&y) {
            return None;
        }
        let d = match c.len().checked_sub(2).map(|i| c[i]) {
            Some(prev) if last > prev => p::dir::UP,
            Some(prev) if last < prev => p::dir::DOWN,
            _ => p::dir::FLAT,
        };
        Some((y, d))
    }

    /// Bucket range covering the visible bars, extended to the bucket grid.
    fn bucket_range(&self, extra_bars: usize, shift: u32) -> Option<std::ops::Range<usize>> {
        let v = self.vp.time().visible_bars(self.series.columns().time())?;
        let size = 1usize << shift;
        let start = v.first.saturating_sub(extra_bars) / size * size;
        let end = (v.last + 1 + extra_bars)
            .div_ceil(size)
            .saturating_mul(size)
            .min(self.series.len());
        Some(start..end)
    }

    fn bucket_shift(&self) -> u32 {
        let s_dev = self.vp.time().spacing() * self.layout.dpr;
        if s_dev >= 1.0 {
            0
        } else {
            LodSeries::bucket_shift(s_dev)
        }
    }

    fn write_bars(&mut self, w: &mut Writer<'_>) {
        let shift = self.bucket_shift();
        let Some(range) = self.bucket_range(0, shift) else {
            return;
        };
        let Some(tf) = self.vp.time().transform(self.series.columns().time()) else {
            return;
        };
        let ps = self.vp.price();
        for b in self.series.buckets_with_shift(range, shift) {
            let x = tf.logical_to_x((b.first + b.last) as f64 / 2.0) as f32;
            let d = if b.close > b.open {
                p::dir::UP
            } else if b.close < b.open {
                p::dir::DOWN
            } else {
                p::dir::FLAT
            };
            if let (Some(oy), Some(hy), Some(ly), Some(cy)) = (
                ps.price_to_y(b.open),
                ps.price_to_y(b.max),
                ps.price_to_y(b.min),
                ps.price_to_y(b.close),
            ) {
                w.f(x);
                for y in [oy, hy, ly, cy] {
                    w.f(y as f32);
                }
                let agg = if b.last > b.first {
                    p::bar_flags::AGGREGATED
                } else {
                    0
                };
                w.u(d | agg);
                w.rec();
            }
            if let Some(v) = b.volume {
                let partial = if b.volume_missing > 0 {
                    p::volume_flags::PARTIAL
                } else {
                    0
                };
                self.scratch.vols.push((x, v, d | partial));
            }
        }
    }

    fn compute_time_ticks(&mut self, uncovered: &mut bool) {
        self.scratch.accepted.clear();
        let (Some(tz), Some(stats)) = (&self.tz, &self.stats) else {
            return;
        };
        let spacing = self.vp.time().spacing();
        let shift = self.bucket_shift();
        let margin = (self.cfg.time_tick_margin / spacing).ceil().min(1e9) as usize;
        let Some(range) = self.bucket_range(margin, shift) else {
            return;
        };
        let level = stats.level(spacing, self.cfg.time_tick_min_gap);
        ticks::time_candidates(
            &self.series,
            tz,
            range,
            shift,
            level,
            &mut self.scratch.cands,
            uncovered,
        );
        let Some(tf) = self.vp.time().transform(self.series.columns().time()) else {
            return;
        };
        // Priority: higher weight first, then earlier bar. Total order → deterministic.
        self.scratch
            .cands
            .sort_unstable_by(|a, b| b.weight.cmp(&a.weight).then(a.index.cmp(&b.index)));
        let times = self.series.columns().time();
        let gap = self.cfg.time_label_gap;
        let pad = self.cfg.label_pad_x;
        for k in 0..self.scratch.cands.len() {
            let c = self.scratch.cands[k];
            let Some(civil) = tz.civil(times[c.index]) else {
                *uncovered = true;
                continue;
            };
            format::time_tick(&mut self.scratch.s, &civil, c.weight);
            let half = f64::from(self.metrics.width(&self.scratch.s)) / 2.0 + pad;
            let x = tf.logical_to_x(c.index as f64);
            let (x0, x1) = (x - half, x + half);
            let clash = self
                .scratch
                .accepted
                .iter()
                .any(|a| x0 < a.3 + gap && x1 > a.2 - gap);
            if !clash {
                let (off, len) = self.scratch.push_text();
                self.scratch
                    .accepted
                    .push((c.index, c.weight, x0, x1, off, len));
            }
        }
        self.scratch.accepted.sort_unstable_by_key(|a| a.0);
    }

    fn build_overlay(&mut self) {
        self.overlay_seq = self.overlay_seq.wrapping_add(1);
        let mut buf = std::mem::take(&mut self.overlay);
        self.scratch.labels.clear();
        self.scratch.text.clear();
        let mut w = Writer::begin(
            &mut buf,
            p::LAYER_OVERLAY,
            self.overlay_seq,
            &p::OVERLAY_SECTIONS,
        );
        self.write_frame(&mut w, self.frame_flags(false));

        w.section(1, stride::CROSSHAIR);
        self.hover_index = None;
        if let Some((px, py)) = self.pointer
            && !self.series.is_empty()
            && self.hit_region(px, py) == Region::Plot
        {
            let times = self.series.columns().time();
            let idx = self.vp.time().x_to_index(times, px);
            self.hover_index = idx;
            let tf = self.vp.time().transform(times);
            let hover_time = idx.map(|i| times[i]);
            let (x, snapped) = match (idx, tf) {
                (Some(i), Some(tf)) => (tf.logical_to_x(i as f64), true),
                _ => (px, false),
            };
            let mut flags = p::crosshair_flags::V_LINE | p::crosshair_flags::H_LINE;
            if snapped {
                flags |= p::crosshair_flags::SNAPPED;
            }
            let hover = idx.map_or(u64::from(p::NO_INDEX) << 32 | u64::from(p::NO_INDEX), |i| {
                i as u64
            });
            w.f(x as f32);
            w.f(py as f32);
            w.u(flags);
            w.u(hover as u32);
            w.u((hover >> 32) as u32);
            w.rec();

            // Price label on the axis, kept inside the plot's vertical extent.
            if let Some(price) = self.vp.price().y_to_price(py) {
                self.fmt_price_display(price);
                let bh = self.label_box_h();
                let cy = py.clamp(bh / 2.0, (self.layout.plot_h - bh / 2.0).max(bh / 2.0));
                let l = self.axis_label(cy, p::label::CROSSHAIR_PRICE);
                self.scratch.labels.push(l);
            }
            // Time label on the time axis (bars only; whitespace has no time in v1).
            if let (Some(t), Some(tz), Some(stats)) = (hover_time, &self.tz, &self.stats)
                && let Some(c) = tz.civil(t)
            {
                format::crosshair_time(&mut self.scratch.s, &c, stats.intraday);
                let half =
                    f64::from(self.metrics.width(&self.scratch.s)) / 2.0 + self.cfg.label_pad_x;
                let pw = self.layout.plot_w;
                let cx = x.clamp(half, (pw - half).max(half));
                let ty = self.layout.plot_h;
                let (off, len) = self.scratch.push_text();
                self.scratch.labels.push(Label {
                    anchor_x: cx as f32,
                    anchor_y: (ty + self.cfg.label_pad_y + 2.0 + f64::from(self.metrics.ascent))
                        as f32,
                    bx: (cx - half) as f32,
                    by: ty as f32,
                    bw: (2.0 * half) as f32,
                    bh: self.layout.time_axis_h as f32,
                    off,
                    len,
                    style: p::label::CROSSHAIR_TIME
                        | (p::label::ALIGN_CENTER << p::label::ALIGN_SHIFT),
                });
            }
        }
        if self.hover_index.is_none()
            && let Some(linked) = self.linked
            && !self
                .pointer
                .is_some_and(|(px, py)| self.hit_region(px, py) == Region::Plot)
            && !self.series.is_empty()
        {
            let times = self.series.columns().time();
            if let Some(tf) = self.vp.time().transform(times) {
                // (logical x, bar at or before it, drawn on that bar's center)
                let at = match linked {
                    LinkedCrosshair::Time(t) => {
                        index_at_or_before(times, UtcMillis(t)).map(|i| (i as f64, i, true))
                    }
                    LinkedCrosshair::Logical(l) => {
                        let whole = l.round();
                        let snapped = (l - whole).abs() < 1e-6;
                        let floor = if snapped { whole } else { l.floor() };
                        (floor >= 0.0 && floor < times.len() as f64).then_some((
                            if snapped { whole } else { l },
                            floor as usize,
                            snapped,
                        ))
                    }
                };
                if let Some((l, i, snapped)) = at {
                    let x = tf.logical_to_x(l);
                    if (0.0..=self.layout.plot_w).contains(&x) {
                        self.hover_index = Some(i);
                        w.f(x as f32);
                        w.f(f32::NAN);
                        w.u(p::crosshair_flags::V_LINE
                            | if snapped {
                                p::crosshair_flags::SNAPPED
                            } else {
                                0
                            });
                        w.u(i as u32);
                        w.u(0);
                        w.rec();
                    }
                }
            }
        }
        w.end_section();
        self.write_legend(&mut w);
        self.write_event_tip(&mut w);
        write_labels(&mut w, 4, &self.scratch.labels, &self.scratch.text);
        w.finish();
        self.overlay = buf;
    }
}

impl Chart {
    /// Bars the legend summarises: the LOD bucket drawn under the crosshair (one
    /// bar when zoomed in), or the latest bar. `(first, last, hovered)`.
    fn legend_range(&self) -> Option<(usize, usize, bool)> {
        let n = self.series.len();
        if n == 0 {
            return None;
        }
        if let Some(i) = self.hover_index {
            // Same shift and grid as `write_bars` (buckets are aligned to their size).
            let size = self
                .series
                .buckets_with_shift(0..0, self.bucket_shift())
                .bucket_size();
            let first = i / size * size;
            return Some((first, (first + size).min(n) - 1, true));
        }
        Some((n - 1, n - 1, false))
    }

    fn legend_layout(&mut self, bounds: &LegendBounds) -> LegendLayout {
        let pw = self.layout.plot_w;
        if let Some((w, l)) = self.legend_layout
            && w == pw
        {
            return l;
        }
        let l = legend::layout(
            &self.metrics,
            bounds,
            &self.cfg.legend,
            &self.legend_symbol,
            &self.legend_interval,
            pw,
        );
        self.legend_layout = Some((pw, l));
        l
    }

    /// Pushes a legend label for `slot` with text from `scratch.s`.
    fn legend_label(&mut self, lay: &LegendLayout, slot: usize, style: u32, right: bool) {
        let sl = lay.slots[slot];
        if !sl.present {
            return;
        }
        let (off, len) = self.scratch.push_text();
        let align = if right {
            p::label::ALIGN_RIGHT
        } else {
            p::label::ALIGN_LEFT
        };
        self.scratch.labels.push(Label {
            anchor_x: (if right { sl.x + sl.w } else { sl.x }) as f32,
            anchor_y: (sl.y + lay.baseline) as f32,
            bx: sl.x as f32,
            by: sl.y as f32,
            bw: sl.w as f32,
            bh: lay.line_h as f32,
            off,
            len,
            style: style | (align << p::label::ALIGN_SHIFT),
        });
    }

    fn legend_text(&mut self, slot: usize, style: u32, text: &str, lay: &LegendLayout) {
        self.scratch.s.clear();
        self.scratch.s.push_str(text);
        self.legend_label(lay, slot, style, false);
    }

    /// LEGEND section (index 2) and its labels (appended to `scratch.labels`).
    fn write_legend(&mut self, w: &mut Writer<'_>) {
        use legend::slot;
        use p::legend_flags as lf;
        w.section(2, stride::LEGEND);
        let (Some((first, last, hovered)), Some(bounds)) = (
            self.legend_range(),
            self.legend_bounds.filter(|_| self.layout.plot_w > 0.0),
        ) else {
            w.end_section();
            return;
        };
        let Some(v) = self
            .legend_values
            .filter(|v| v.first == first && v.last == last)
            .or_else(|| legend::values(self.series.columns(), first, last))
        else {
            w.end_section();
            return;
        };
        self.legend_values = Some(v);
        let lay = self.legend_layout(&bounds);
        let dir = if v.close > v.open {
            p::dir::UP
        } else if v.close < v.open {
            p::dir::DOWN
        } else {
            p::dir::FLAT
        };
        let mut flags = dir;
        let set = |f: &mut u32, on: bool, bit: u32| {
            if on {
                *f |= bit;
            }
        };
        set(&mut flags, hovered, lf::HOVERED);
        set(&mut flags, last > first, lf::AGGREGATED);
        let partial = v.volume.is_some() && v.volume_missing > 0;
        set(&mut flags, partial, lf::VOLUME_PARTIAL);
        set(
            &mut flags,
            v.has_volume_column && v.volume.is_none(),
            lf::VOLUME_MISSING,
        );
        set(&mut flags, v.suspect, lf::SUSPECT);
        set(&mut flags, v.change.is_none(), lf::NO_CHANGE);
        set(&mut flags, !v.has_volume_column, lf::NO_VOLUME_COLUMN);
        for idx in [first, last] {
            w.u(idx as u32);
            w.u((idx as u64 >> 32) as u32);
        }
        w.u(flags);
        for b in lay.bbox {
            w.f(b as f32);
        }
        w.rec();
        w.end_section();

        // Labels: fixed slots; values right-aligned so they never move.
        let key = p::label::LEGEND_KEY;
        let value = |d: u32| p::label::LEGEND_VALUE | (d << p::label::EXTRA_SHIFT);
        let badge = |b: u32| p::label::LEGEND_BADGE | (b << p::label::EXTRA_SHIFT);
        let symbol = std::mem::take(&mut self.legend_symbol);
        let interval = std::mem::take(&mut self.legend_interval);
        self.legend_text(slot::SYMBOL, p::label::LEGEND_TITLE, &symbol, &lay);
        self.legend_text(slot::INTERVAL, key, &interval, &lay);
        self.legend_symbol = symbol;
        self.legend_interval = interval;
        for (i, price) in [v.open, v.high, v.low, v.close].into_iter().enumerate() {
            self.legend_text(slot::KEY + 2 * i, key, legend::KEYS[i], &lay);
            format::price(&mut self.scratch.s, price, self.decimals);
            self.legend_label(&lay, slot::KEY + 2 * i + 1, value(dir), true);
        }
        // Change and percent: colored by their sign as displayed ("0.00" is flat).
        match v.change {
            Some(d) => format::signed_price(&mut self.scratch.s, d, self.decimals),
            None => {
                self.scratch.s.clear();
                self.scratch.s.push_str(legend::NO_VALUE);
            }
        }
        let cd = match (v.change, self.scratch.s.as_bytes().first()) {
            (Some(_), Some(b'+')) => p::dir::UP,
            (Some(_), Some(b'-')) => p::dir::DOWN,
            _ => p::dir::FLAT,
        };
        self.legend_label(&lay, slot::CHANGE, value(cd), true);
        match v.change_pct {
            Some(pct) => {
                format::percent(&mut self.scratch.s, pct);
                self.scratch.s.insert(0, '(');
                self.scratch.s.push(')');
            }
            None => {
                self.scratch.s.clear();
                self.scratch.s.push_str(legend::NO_VALUE);
            }
        }
        self.legend_label(&lay, slot::PCT, value(cd), true);
        if v.has_volume_column {
            self.legend_text(slot::VOLUME_KEY, key, legend::VOLUME_KEY, &lay);
            match v.volume {
                Some(vol) => format::volume(&mut self.scratch.s, vol),
                None => {
                    self.scratch.s.clear();
                    self.scratch.s.push_str(legend::NO_VOLUME);
                }
            }
            let vd = if v.volume.is_some() {
                dir
            } else {
                p::dir::FLAT
            };
            self.legend_label(&lay, slot::VOLUME, value(vd), true);
        }
        if last > first {
            self.scratch.s.clear();
            let _ = std::fmt::Write::write_fmt(
                &mut self.scratch.s,
                format_args!("{} bars", last - first + 1),
            );
            self.legend_label(&lay, slot::BARS, badge(p::badge::BARS), false);
        }
        if partial {
            self.legend_text(
                slot::PARTIAL,
                badge(p::badge::PARTIAL_VOLUME),
                legend::PARTIAL_VOLUME,
                &lay,
            );
        }
        if v.suspect {
            self.legend_text(
                slot::SUSPECT,
                badge(p::badge::SUSPECT),
                legend::SUSPECT,
                &lay,
            );
        }
    }
}

impl Chart {
    /// Recomputes marker groups if the bar spacing or the events changed.
    fn refresh_groups(&mut self) {
        let spacing = self.vp.time().spacing();
        if spacing == self.groups_spacing {
            return;
        }
        self.groups_spacing = spacing;
        match &self.events {
            Some(ev) => markers::group(
                &self.placed,
                ev,
                spacing,
                self.cfg.events.pitch,
                &mut self.groups,
            ),
            None => self.groups.clear(),
        }
    }

    /// Center y of the marker strip.
    fn marker_y(&self) -> f64 {
        let e = &self.cfg.events;
        self.layout.plot_h - e.bottom_pad - e.size / 2.0
    }

    fn marker_flags(&self, g: &Group) -> u32 {
        let mut f = 0;
        if g.observed {
            f |= p::marker_flags::OBSERVED;
        }
        if g.count > 1 {
            f |= p::marker_flags::GROUPED;
        }
        if g.slot >= self.placed.n_bars {
            f |= p::marker_flags::AFTER_LAST_BAR;
        }
        f
    }

    /// EVENT_MARKERS records (section already started) and their glyph labels.
    fn write_markers(&mut self, w: &mut Writer<'_>) {
        if self.events.is_none() {
            return;
        }
        self.refresh_groups();
        let Some(tf) = self.vp.time().transform(self.series.columns().time()) else {
            return;
        };
        let size = self.cfg.events.size;
        let y = self.marker_y();
        let baseline = self.baseline_for_center(y);
        let x_at = |g: &Group| tf.logical_to_x(g.slot as f64);
        let first = self.groups.partition_point(|g| x_at(g) < -size);
        let right = self.layout.plot_w + size;
        for g in &self.groups[first..] {
            let x = x_at(g);
            if x > right {
                break;
            }
            let flags = self.marker_flags(g);
            let first_event = self.placed.slots[g.first].1;
            w.f(x as f32);
            w.f(y as f32);
            w.f(size as f32);
            w.u(flags);
            w.u(first_event);
            w.u(g.count as u32);
            w.rec();
            markers::glyph(&mut self.scratch.s, g.count);
            let (off, len) = self.scratch.push_text();
            self.scratch.labels.push(Label {
                anchor_x: x as f32,
                anchor_y: baseline as f32,
                bx: (x - size / 2.0) as f32,
                by: (y - size / 2.0) as f32,
                bw: size as f32,
                bh: size as f32,
                off,
                len,
                style: p::label::MARKER_GLYPH
                    | (p::label::ALIGN_CENTER << p::label::ALIGN_SHIFT)
                    | (u32::from(g.observed) << p::label::EXTRA_SHIFT),
            });
        }
    }

    /// The hovered marker group: the one under the pointer, else the one with a
    /// member on the crosshair's bar or LOD bucket. `(group index, by pointer)`.
    fn hovered_group(&mut self) -> Option<(usize, bool)> {
        self.events.as_ref()?;
        self.refresh_groups();
        let (px, py) = self.pointer?;
        if self.hit_region(px, py) != Region::Plot {
            return None;
        }
        let tf = self.vp.time().transform(self.series.columns().time())?;
        let e = &self.cfg.events;
        let reach = e.size / 2.0 + e.hit_pad;
        if (py - self.marker_y()).abs() <= reach {
            // Group centers are sorted. The nearest candidate is on either side of px.
            let split = self
                .groups
                .partition_point(|g| tf.logical_to_x(g.slot as f64) < px);
            let best = (split.saturating_sub(1)..(split + 1).min(self.groups.len()))
                .map(|i| (i, (tf.logical_to_x(self.groups[i].slot as f64) - px).abs()))
                .min_by(|a, b| a.1.total_cmp(&b.1));
            if let Some((i, d)) = best
                && d <= reach
            {
                return Some((i, true));
            }
        }
        let (first, last, hovered) = self.legend_range()?;
        if !hovered {
            return None;
        }
        let slots = &self.placed.slots;
        let k = slots.partition_point(|s| s.0 < first);
        if k < slots.len() && slots[k].0 <= last {
            let gi = self.groups.partition_point(|g| g.first + g.count <= k);
            return (gi < self.groups.len()).then_some((gi, false));
        }
        None
    }

    /// EVENT_TIP section (index 3) and its labels.
    fn write_event_tip(&mut self, w: &mut Writer<'_>) {
        w.section(3, stride::EVENT_TIP);
        let hovered = if self.layout.plot_w > 0.0 && self.layout.plot_h > 0.0 {
            self.hovered_group()
        } else {
            None
        };
        let (Some((gi, by_pointer)), Some(tz), Some(ev)) = (hovered, &self.tz, &self.events) else {
            w.end_section();
            return;
        };
        let g = self.groups[gi];
        let ctx = TipContext {
            events: ev,
            placed: &self.placed,
            times: self.series.columns().time(),
            tz,
        };
        let st = self.cfg.events;
        if g.count == 1 {
            ctx.single(
                &mut self.scratch.tip,
                self.placed.slots[g.first].1 as usize,
                g.slot,
            );
        } else {
            ctx.grouped(&mut self.scratch.tip, g.first, g.count, st.tip_max_rows);
        }

        // Layout: title row, then key/value rows; box above the marker, in the plot.
        let m = &self.metrics;
        let tip = &self.scratch.tip;
        let title_w = f64::from(m.width(&tip.title));
        let key_w = tip
            .rows()
            .iter()
            .map(|r| f64::from(m.width(&r.0)))
            .fold(0.0, f64::max);
        let val_w = tip
            .rows()
            .iter()
            .map(|r| f64::from(m.width(&r.1)))
            .fold(0.0, f64::max);
        let line = f64::from(m.line_height()) + st.tip_row_extra;
        let n_rows = tip.rows().len();
        let bw = 2.0 * st.tip_pad_x + title_w.max(key_w + st.tip_col_gap + val_w);
        let bh = 2.0 * st.tip_pad_y + line * (1 + n_rows) as f64;
        let x = self
            .vp
            .time()
            .transform(self.series.columns().time())
            .map_or(0.0, |tf| tf.logical_to_x(g.slot as f64));
        let y = self.marker_y();
        let pw = self.layout.plot_w;
        let bx = (x - bw / 2.0).clamp(0.0, (pw - bw).max(0.0));
        let by = (y - st.size / 2.0 - st.tip_gap - bh).max(0.0);

        let mut flags = self.marker_flags(&g);
        if by_pointer {
            flags |= p::tip_flags::POINTER;
        }
        w.u(self.placed.slots[g.first].1);
        w.u(g.count as u32);
        w.u(flags);
        for v in [x, y, st.size, bx, by, bw, bh] {
            w.f(v as f32);
        }
        w.rec();
        w.end_section();

        // Row 0 is the title; rows 1.. are key/value pairs.
        let status: u32 = if g.observed { 1 } else { 2 };
        let key_x = bx + st.tip_pad_x;
        let val_x = key_x + key_w + st.tip_col_gap;
        for r in 0..=n_rows {
            let top = by + st.tip_pad_y + line * r as f64;
            let base = self.baseline_for_center(top + line / 2.0);
            if r == 0 {
                let style = p::label::TIP_TITLE | (status << p::label::EXTRA_SHIFT);
                self.tip_label(key_x, base, top, line, title_w, None, style);
            } else {
                let row = r - 1;
                let (kt, vt) = (p::label::TIP_KEY, p::label::TIP_VALUE);
                self.tip_label(key_x, base, top, line, key_w, Some((row, false)), kt);
                self.tip_label(val_x, base, top, line, val_w, Some((row, true)), vt);
            }
        }
    }

    /// Pushes one left-aligned tooltip label: the title (`row` None) or a row's
    /// key/value cell.
    #[allow(clippy::too_many_arguments)]
    fn tip_label(
        &mut self,
        x: f64,
        baseline: f64,
        top: f64,
        line: f64,
        width: f64,
        row: Option<(usize, bool)>,
        style: u32,
    ) {
        let text = match row {
            None => &self.scratch.tip.title,
            Some((r, false)) => &self.scratch.tip.rows()[r].0,
            Some((r, true)) => &self.scratch.tip.rows()[r].1,
        };
        let off = self.scratch.text.len() as u32;
        self.scratch.text.extend_from_slice(text.as_bytes());
        let len = text.len() as u32;
        self.scratch.labels.push(Label {
            anchor_x: x as f32,
            anchor_y: baseline as f32,
            bx: x as f32,
            by: top as f32,
            bw: width as f32,
            bh: line as f32,
            off,
            len,
            style: style | (p::label::ALIGN_LEFT << p::label::ALIGN_SHIFT),
        });
    }
}

fn layer_bit(layer: Layer) -> u32 {
    match layer {
        Layer::Main => Changes::MAIN_DIRTY,
        Layer::Overlay => Changes::OVERLAY_DIRTY,
    }
}

/// LABELS section `i` followed by TEXT section `i + 1`.
fn write_labels(w: &mut Writer<'_>, i: usize, labels: &[Label], text: &[u8]) {
    w.section(i, stride::LABELS);
    for l in labels {
        for v in [l.anchor_x, l.anchor_y, l.bx, l.by, l.bw, l.bh] {
            w.f(v);
        }
        w.u(l.off);
        w.u(l.len);
        w.u(l.style);
        w.rec();
    }
    w.end_section();
    w.section(i + 1, stride::TEXT);
    w.bytes(text);
    w.end_section();
}
