// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Render protocol tests (ADR-003). Data is hand-built here; the 1M-bar
//! fixture runs in `crates/chart-fixtures/tests/render.rs`.

use super::protocol::{self as p, kind};
use super::scene::{Changes, Chart, ChartError, Layer, LoadView, Region, RenderConfig};
use super::text::{CHAR_COUNT, TextMetrics};
use crate::price_scale::{PriceMode, PriceScaleConfig};
use crate::series::OhlcvColumns;
use crate::time_scale::TimeScaleConfig;
use crate::tz::UtcOffsets;

// ── a minimal independent reader of the v3 layout ───────────────────────

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Section {
    pub kind: u32,
    pub count: u32,
    pub stride: u32,
    pub offset: usize,
}

pub(crate) struct Buf<'a> {
    pub w: &'a [u32],
    pub sections: Vec<Section>,
}

impl<'a> Buf<'a> {
    /// Parses and validates header, directory, bounds and section sizes.
    pub fn parse(w: &'a [u32], layer: u32) -> Self {
        assert!(w.len() >= p::HEADER_WORDS);
        assert_eq!(w[0], u32::from_le_bytes(*b"BTRG"), "magic");
        assert_eq!(w[1], 3, "version");
        assert_eq!(w[2], layer, "layer");
        assert_eq!(w[4] as usize, w.len(), "total_words");
        assert_eq!((w[6], w[7]), (0, 0), "reserved words");
        let n = w[5] as usize;
        let dir_end = p::HEADER_WORDS + 4 * n;
        let mut sections = Vec::new();
        for i in 0..n {
            let d = &w[p::HEADER_WORDS + 4 * i..p::HEADER_WORDS + 4 * i + 4];
            sections.push(Section {
                kind: d[0],
                count: d[1],
                stride: d[2],
                offset: d[3] as usize,
            });
        }
        // Contiguous, in order, no gaps or overlap, exact sizes.
        let mut at = dir_end;
        for s in &sections {
            assert_eq!(s.offset, at, "section {} offset", s.kind);
            let words = if s.kind == kind::TEXT {
                assert_eq!(s.stride, 0);
                (s.count as usize).div_ceil(4)
            } else {
                assert!(s.stride > 0);
                s.stride as usize * s.count as usize
            };
            at += words;
        }
        assert_eq!(at, w.len(), "sections fill the buffer exactly");
        Buf { w, sections }
    }

    pub fn section(&self, k: u32) -> Section {
        *self
            .sections
            .iter()
            .find(|s| s.kind == k)
            .expect("section present")
    }
    pub fn records(&self, k: u32) -> Vec<&'a [u32]> {
        let s = self.section(k);
        (0..s.count as usize)
            .map(|i| &self.w[s.offset + i * s.stride as usize..][..s.stride as usize])
            .collect()
    }
    pub fn text(&self) -> Vec<u8> {
        let s = self.section(kind::TEXT);
        let mut b: Vec<u8> = self.w[s.offset..s.offset + (s.count as usize).div_ceil(4)]
            .iter()
            .flat_map(|w| w.to_le_bytes())
            .collect();
        b.truncate(s.count as usize);
        b
    }
    pub fn frame(&self) -> &'a [u32] {
        self.records(kind::FRAME)[0]
    }
    /// Labels as (kind, anchor_x, box x0, box x1, box y0, box y1, text).
    pub fn labels(&self) -> Vec<Lbl> {
        let text = self.text();
        self.records(kind::LABELS)
            .into_iter()
            .map(|r| {
                let (off, len) = (r[6] as usize, r[7] as usize);
                assert!(off + len <= text.len(), "label text in bounds");
                Lbl {
                    kind: r[8] & p::label::KIND_MASK,
                    style: r[8],
                    x: f(r[0]),
                    y: f(r[1]),
                    x0: f(r[2]),
                    y0: f(r[3]),
                    x1: f(r[2]) + f(r[4]),
                    y1: f(r[3]) + f(r[5]),
                    text: String::from_utf8(text[off..off + len].to_vec()).expect("utf-8"),
                }
            })
            .collect()
    }
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Lbl {
    pub kind: u32,
    pub style: u32,
    pub x: f32,
    pub y: f32,
    pub x0: f32,
    pub y0: f32,
    pub x1: f32,
    pub y1: f32,
    pub text: String,
}

pub(crate) fn f(w: u32) -> f32 {
    f32::from_bits(w)
}

// ── data ────────────────────────────────────────────────────────────────

pub(crate) const MIN: i64 = 60_000;
pub(crate) const DAY: i64 = 86_400_000;
/// 2024-01-02T00:00Z (Tuesday).
pub(crate) const T0: i64 = 1_704_153_600_000;

/// Deterministic LCG in [0, 1).
struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> f64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1);
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
}

/// One-minute bars, 390 per weekday session from 14:30Z (09:30 at UTC−5).
pub(crate) fn minute_bars(n: usize) -> OhlcvColumns {
    let mut t = Vec::with_capacity(n);
    let mut day = T0;
    while t.len() < n {
        let wd = ((day / DAY) + 3).rem_euclid(7); // 0 = Monday
        if wd < 5 {
            for k in 0..390 {
                if t.len() == n {
                    break;
                }
                t.push(day + 14 * 60 * MIN + 30 * MIN + k * MIN);
            }
        }
        day += DAY;
    }
    walk(t, 7)
}

pub(crate) fn walk(time: Vec<i64>, seed: u64) -> OhlcvColumns {
    let n = time.len();
    let mut r = Lcg(seed);
    let (mut o, mut h, mut l, mut c, mut v) = (vec![], vec![], vec![], vec![], vec![]);
    let mut px = 100.0f64;
    for _ in 0..n {
        let open = px;
        let close = (open * (1.0 + 0.004 * (r.next() - 0.5))).max(1.0);
        o.push(open);
        c.push(close);
        h.push(open.max(close) * (1.0 + 0.001 * r.next()));
        l.push(open.min(close) * (1.0 - 0.001 * r.next()));
        v.push((1000.0 + 1000.0 * r.next()).round());
        px = close;
    }
    OhlcvColumns::from_columns(time, o, h, l, c, Some(v)).unwrap()
}

pub(crate) fn tz_minus5() -> UtcOffsets {
    UtcOffsets::fixed(-300, T0 - DAY, T0 + 4000 * DAY).unwrap()
}

pub(crate) fn metrics() -> TextMetrics {
    // Digits 6.5 px (tabular), others 7, space 3, punctuation 3.5.
    let mut a = [7.0f32; CHAR_COUNT];
    for (i, adv) in a.iter_mut().enumerate() {
        let ch = (0x20 + i) as u8;
        if ch.is_ascii_digit() {
            *adv = 6.5;
        } else if ch == b' ' {
            *adv = 3.0;
        } else if b".:,'%+-".contains(&ch) {
            *adv = 3.5;
        }
    }
    TextMetrics::new(&a, 9.0, 3.0).unwrap()
}

pub(crate) fn chart_with(spacing: f64, cols: OhlcvColumns, w: f64, h: f64, dpr: f64) -> Chart {
    let tcfg = TimeScaleConfig {
        default_spacing: spacing,
        min_spacing: spacing.min(0.01),
        max_spacing: spacing.max(50.0),
        ..TimeScaleConfig::default()
    };
    let mut c = Chart::new(RenderConfig::default(), tcfg, PriceScaleConfig::default()).unwrap();
    let _ = c.set_text_metrics(metrics());
    let _ = c.resize(w, h, dpr);
    let _ = c.load(cols, tz_minus5(), 2).unwrap();
    c
}

fn chart(spacing: f64) -> Chart {
    chart_with(spacing, minute_bars(20_000), 1000.0, 500.0, 1.0)
}

// ── layout / protocol ───────────────────────────────────────────────────

#[test]
fn allocated_memory_includes_both_geometry_buffers() {
    let mut chart = chart(6.0);
    let before = chart.memory_bytes();
    let main = size_of_val(chart.render(Layer::Main));
    let overlay = size_of_val(chart.render(Layer::Overlay));
    assert!(chart.memory_bytes() >= before + main + overlay);
}

#[test]
fn main_and_overlay_buffers_have_valid_headers_and_sections() {
    let mut c = chart(6.0);
    let _ = c.pointer_move(400.0, 200.0);
    let main = c.render(Layer::Main).to_vec();
    let b = Buf::parse(&main, p::LAYER_MAIN);
    let kinds: Vec<u32> = b.sections.iter().map(|s| s.kind).collect();
    assert_eq!(kinds, p::MAIN_SECTIONS);
    let strides: Vec<u32> = b.sections.iter().map(|s| s.stride).collect();
    assert_eq!(strides, [16, 2, 2, 6, 3, 2, 6, 9, 0]);
    assert_eq!(b.section(kind::EVENT_MARKERS).count, 0, "no events loaded");
    assert_eq!(b.section(kind::FRAME).count, 1);
    assert!(b.section(kind::PRICE_BARS).count > 100);
    assert_eq!(
        b.section(kind::VOLUME).count,
        b.section(kind::PRICE_BARS).count
    );
    assert!(b.section(kind::GRID_H).count >= 3);
    assert!(b.section(kind::GRID_V).count >= 3);
    assert!(b.labels().iter().all(|l| !l.text.is_empty()));

    let ov = c.render(Layer::Overlay).to_vec();
    let o = Buf::parse(&ov, p::LAYER_OVERLAY);
    let kinds: Vec<u32> = o.sections.iter().map(|s| s.kind).collect();
    assert_eq!(kinds, p::OVERLAY_SECTIONS);
    assert_eq!(o.section(kind::CROSSHAIR).count, 1);
    assert_eq!(o.section(kind::LEGEND).count, 1);
    assert_eq!(o.section(kind::LEGEND).stride, 9);
    assert_eq!(o.section(kind::EVENT_TIP).stride, 10);
    assert_eq!(o.section(kind::EVENT_TIP).count, 0);
    let kinds: Vec<u32> = o
        .labels()
        .iter()
        .map(|l| l.kind)
        .filter(|&k| k < p::label::LEGEND_TITLE)
        .collect();
    assert_eq!(kinds, [p::label::CROSSHAIR_PRICE, p::label::CROSSHAIR_TIME]);
}

#[test]
fn frame_describes_layout_and_plot_starts_at_origin() {
    let mut c = chart(6.0);
    let lay = c.layout();
    let buf = c.render(Layer::Main).to_vec();
    let fr = Buf::parse(&buf, 0).frame().to_vec();
    use p::frame as F;
    assert_eq!(f(fr[F::CSS_W]), 1000.0);
    assert_eq!(f(fr[F::CSS_H]), 500.0);
    assert_eq!(f(fr[F::DPR]), 1.0);
    assert_eq!((f(fr[F::PLOT_X]), f(fr[F::PLOT_Y])), (0.0, 0.0));
    assert_eq!(f(fr[F::PLOT_W]) + f(fr[F::PRICE_AXIS_W]), 1000.0);
    assert_eq!(f(fr[F::PLOT_H]) + f(fr[F::TIME_AXIS_H]), 500.0);
    assert_eq!(f(fr[F::PRICE_AXIS_X]), f(fr[F::PLOT_W]));
    assert_eq!(f(fr[F::TIME_AXIS_Y]), f(fr[F::PLOT_H]));
    assert_eq!(f(fr[F::VOLUME_BASE_Y]), f(fr[F::PLOT_H]));
    assert_eq!(f(fr[F::BAR_SPACING]), 6.0);
    assert_eq!(f64::from(f(fr[F::PLOT_W])), lay.plot_w);
    assert_eq!(
        fr[F::FLAGS] & p::frame_flags::HAS_DATA,
        p::frame_flags::HAS_DATA
    );
    // Price axis is a whole multiple of the 8 px step, at least the minimum.
    let aw = f(fr[F::PRICE_AXIS_W]);
    assert!(aw >= 48.0 && aw % 8.0 == 0.0, "{aw}");
    // Time axis: 12 px line + 2×3 pad + 4 = 22.
    assert_eq!(f(fr[F::TIME_AXIS_H]), 22.0);
}

#[test]
fn render_is_deterministic() {
    let run = || {
        let mut c = chart(3.3);
        let _ = c.zoom(321.0, 0.7);
        let _ = c.pan(-555.5);
        let _ = c.pointer_move(123.0, 77.0);
        (
            c.render(Layer::Main).to_vec(),
            c.render(Layer::Overlay).to_vec(),
        )
    };
    assert_eq!(run(), run());
}

#[test]
fn hit_regions() {
    let c = chart(6.0);
    let l = c.layout();
    assert_eq!(c.hit_region(1.0, 1.0), Region::Plot);
    assert_eq!(c.hit_region(l.plot_w + 1.0, 10.0), Region::PriceAxis);
    assert_eq!(c.hit_region(10.0, l.plot_h + 1.0), Region::TimeAxis);
    assert_eq!(c.hit_region(l.plot_w + 1.0, l.plot_h + 1.0), Region::None);
    assert_eq!(c.hit_region(-1.0, 10.0), Region::None);
    assert_eq!(c.hit_region(f64::NAN, 10.0), Region::None);
}

// ── bar-style thresholds ────────────────────────────────────────────────

#[test]
fn candle_bar_range_thresholds_in_device_px() {
    // (spacing CSS px, dpr) → (style, body device px). Thresholds: candle ≥ 5,
    // OHLC bar ≥ 2.5 device px per bar. Body = odd floor(0.75·s) for candles,
    // odd floor(s) for OHLC bars, 1 for ranges.
    let cases = [
        (2.49, 1.0, p::style::RANGE, 1),
        (2.5, 1.0, p::style::OHLC_BAR, 1),
        (3.0, 1.0, p::style::OHLC_BAR, 3),
        (4.99, 1.0, p::style::OHLC_BAR, 3),
        (5.0, 1.0, p::style::CANDLE, 3),
        (8.0, 1.0, p::style::CANDLE, 5),
        (10.0, 1.0, p::style::CANDLE, 7),
        (50.0, 1.0, p::style::CANDLE, 37),
        (1.24, 2.0, p::style::RANGE, 1),
        (1.25, 2.0, p::style::OHLC_BAR, 1),
        (2.5, 2.0, p::style::CANDLE, 3),
        (4.0, 2.0, p::style::CANDLE, 5),
        (0.05, 1.0, p::style::RANGE, 1),
    ];
    for (s, dpr, style, body) in cases {
        let mut c = chart_with(s, minute_bars(20_000), 1000.0, 500.0, dpr);
        assert_eq!(c.bar_style(), (style, body), "spacing {s} dpr {dpr}");
        let buf = c.render(Layer::Main).to_vec();
        let fr = Buf::parse(&buf, 0).frame().to_vec();
        assert_eq!(fr[p::frame::PRICE_STYLE], style);
        assert_eq!(fr[p::frame::BODY_WIDTH_DEV], body);
        assert_eq!(body % 2, 1, "body is odd");
    }
}

#[test]
fn range_style_aggregates_to_at_least_one_device_px_per_bucket() {
    let mut c = chart_with(0.05, minute_bars(60_000), 1000.0, 500.0, 2.0);
    let buf = c.render(Layer::Main).to_vec();
    let b = Buf::parse(&buf, 0);
    let bars = b.records(kind::PRICE_BARS);
    assert!(bars.iter().all(|r| r[5] & p::bar_flags::AGGREGATED != 0));
    let xs: Vec<f32> = bars.iter().map(|r| f(r[0])).collect();
    for w in xs.windows(2) {
        assert!(
            (w[1] - w[0]) * 2.0 >= 1.0 - 1e-3,
            "bucket < 1 device px: {w:?}"
        );
    }
    // O(pixel columns): bounded by the device width (+ edge buckets).
    assert!(bars.len() <= 2 * 1000 + 4, "{}", bars.len());
}

// ── extremes and volume ─────────────────────────────────────────────────

#[test]
fn range_bars_keep_the_true_extreme_of_a_suspect_bar() {
    let base = minute_bars(20_000);
    let n = base.len();
    let k = n - 3000;
    let (t, mut o, mut h, mut l, c, v) = (
        base.time().to_vec(),
        base.open().to_vec(),
        base.high().to_vec(),
        base.low().to_vec(),
        base.close().to_vec(),
        base.volume().unwrap().to_vec(),
    );
    // Suspect bar: open far above high (kept unmodified, must stay visible).
    o[k] = 500.0;
    h[k] = c[k].max(100.0);
    l[k] = l[k].min(h[k]);
    let cols = OhlcvColumns::from_columns(t, o, h, l, c, Some(v)).unwrap();
    let mut ch = chart_with(0.2, cols, 1000.0, 500.0, 1.0);
    // Autoscale includes 500 (all four of O/H/L/C).
    let top = ch.viewport().price().y_to_price(0.0).unwrap();
    assert!(top > 500.0, "{top}");
    let y500 = ch.viewport().price().price_to_y(500.0).unwrap() as f32;
    let buf = ch.render(Layer::Main).to_vec();
    let b = Buf::parse(&buf, 0);
    let min_high_y = b
        .records(kind::PRICE_BARS)
        .iter()
        .map(|r| f(r[2]))
        .fold(f32::INFINITY, f32::min);
    assert!((min_high_y - y500).abs() < 1e-3, "{min_high_y} vs {y500}");
}

#[test]
fn partial_volume_buckets_are_flagged_and_missing_volume_draws_nothing() {
    let base = minute_bars(4096);
    let mut v = base.volume().unwrap().to_vec();
    // Bars 4000..4004 missing (partial in any bucket ≥ 8), 4032..4096 all missing.
    for x in &mut v[4000..4004] {
        *x = f64::NAN;
    }
    for x in &mut v[4032..] {
        *x = f64::NAN;
    }
    let cols = OhlcvColumns::from_columns(
        base.time().to_vec(),
        base.open().to_vec(),
        base.high().to_vec(),
        base.low().to_vec(),
        base.close().to_vec(),
        Some(v),
    )
    .unwrap();
    // 0.125 px/bar at DPR 1 → 8-bar buckets.
    let mut c = chart_with(0.125, cols, 600.0, 400.0, 1.0);
    let _ = c.scroll_to_latest();
    let buf = c.render(Layer::Main).to_vec();
    let b = Buf::parse(&buf, 0);
    let bars = b.records(kind::PRICE_BARS);
    let vols = b.records(kind::VOLUME);
    // 8 buckets (4032..4096) have no volume at all → no records for them.
    assert_eq!(bars.len() - vols.len(), 8);
    let partial = vols
        .iter()
        .filter(|r| r[2] & p::volume_flags::PARTIAL != 0)
        .count();
    assert_eq!(partial, 1, "exactly bucket 4000..4008 is partial");
    let base_y = f(b.frame()[p::frame::VOLUME_BASE_Y]);
    assert!(vols.iter().all(|r| f(r[1]) <= base_y));
}

// ── load views ──────────────────────────────────────────────────────────

#[test]
fn load_keep_spacing_keeps_zoom_and_scrolls_to_latest() {
    let mut c = chart(6.0);
    // Zoom in (×2 at the plot centre) and pan far into history.
    let _ = c.zoom(400.0, 2.0);
    let _ = c.pan(3000.0);
    assert!(!c.follow_latest());
    let zoomed = c.viewport().time().spacing();
    assert_eq!(zoomed, 12.0);
    let ch = c
        .load_with(minute_bars(15_000), tz_minus5(), 2, LoadView::KeepSpacing)
        .unwrap();
    assert_ne!(ch.0 & Changes::MAIN_DIRTY, 0);
    assert_eq!(c.viewport().time().spacing(), 12.0, "spacing kept");
    assert!(c.follow_latest(), "latest bar in view");
    assert_eq!(c.series().len(), 15_000);
}

#[test]
fn load_reset_restores_default_spacing() {
    let mut c = chart(6.0);
    let _ = c.zoom(400.0, 2.0);
    let _ = c.pan(3000.0);
    let _ = c
        .load_with(minute_bars(15_000), tz_minus5(), 2, LoadView::Reset)
        .unwrap();
    assert_eq!(c.viewport().time().spacing(), 6.0);
    assert!(c.follow_latest());
    // `load` is the Reset view.
    let _ = c.zoom(400.0, 2.0);
    let _ = c.load(minute_bars(15_000), tz_minus5(), 2).unwrap();
    assert_eq!(c.viewport().time().spacing(), 6.0);
}

#[test]
fn keep_spacing_load_before_the_first_size_applies_once_sized() {
    let tcfg = TimeScaleConfig::default();
    let mut c = Chart::new(RenderConfig::default(), tcfg, PriceScaleConfig::default()).unwrap();
    let _ = c.set_text_metrics(metrics());
    let _ = c
        .load_with(minute_bars(5_000), tz_minus5(), 2, LoadView::KeepSpacing)
        .unwrap();
    let _ = c.resize(1000.0, 500.0, 1.0);
    assert_eq!(c.viewport().time().spacing(), tcfg.default_spacing);
    assert!(
        c.follow_latest(),
        "latest bar in view after the deferred scroll"
    );
}

#[test]
fn failed_keep_spacing_load_changes_nothing() {
    let mut c = chart(6.0);
    let _ = c.zoom(400.0, 2.0);
    let before = c.render(Layer::Main).to_vec();
    let short = UtcOffsets::fixed(-300, T0 - DAY, T0 + DAY).unwrap();
    assert!(
        c.load_with(minute_bars(5_000), short, 2, LoadView::KeepSpacing)
            .is_err()
    );
    assert_eq!(c.series().len(), 20_000);
    assert_eq!(c.viewport().time().spacing(), 12.0);
    assert_eq!(c.render(Layer::Main), &before[..]);
}

// ── dirty layers ────────────────────────────────────────────────────────

#[test]
fn crosshair_moves_leave_the_main_buffer_untouched() {
    let mut c = chart(6.0);
    let main0 = c.render(Layer::Main).to_vec();
    let seq0 = c.seq(Layer::Main);
    let _ = c.render(Layer::Overlay);
    let oseq0 = c.seq(Layer::Overlay);
    for i in 0..200 {
        let ch = c.pointer_move(10.0 + 4.0 * f64::from(i), 50.0 + f64::from(i));
        assert_eq!(ch, Changes(Changes::OVERLAY_DIRTY));
        assert!(!c.is_dirty(Layer::Main));
        assert_eq!(c.render(Layer::Main), &main0[..]);
        let _ = c.render(Layer::Overlay);
    }
    let _ = c.pointer_leave();
    assert_eq!(c.render(Layer::Main), &main0[..]);
    assert_eq!(c.seq(Layer::Main), seq0);
    assert_eq!(c.seq(Layer::Overlay), oseq0 + 200);
    let ov = c.render(Layer::Overlay).to_vec();
    assert_eq!(Buf::parse(&ov, 1).section(kind::CROSSHAIR).count, 0);
    // Same pointer twice: nothing dirty.
    let _ = c.pointer_move(5.0, 5.0);
    assert_eq!(c.pointer_move(5.0, 5.0), Changes(0));
}

#[test]
fn load_before_first_resize_still_shows_latest_bar_with_margin() {
    // The browser loads data before the first ResizeObserver callback.
    let mut c = Chart::new(
        RenderConfig::default(),
        TimeScaleConfig::default(),
        PriceScaleConfig::default(),
    )
    .unwrap();
    let _ = c.load(minute_bars(20_000), tz_minus5(), 2).unwrap();
    let _ = c.set_text_metrics(metrics());
    let ch = c.resize(1000.0, 500.0, 1.0);
    assert!(c.follow_latest());
    assert!(ch.has(Changes::FOLLOW_CHANGED));
    // Same view as resize-then-load: latest bar + 5-bar margin at the right edge.
    let reference = chart(6.0);
    assert_eq!(c.viewport(), reference.viewport());
}

#[test]
fn view_changes_dirty_both_layers_and_noops_dirty_nothing() {
    let mut c = chart(6.0);
    let _ = c.render(Layer::Main);
    let _ = c.render(Layer::Overlay);
    let ch = c.pan(-30.0);
    assert!(ch.has(Changes::MAIN_DIRTY) && ch.has(Changes::OVERLAY_DIRTY));
    let _ = c.render(Layer::Main);
    let _ = c.render(Layer::Overlay);
    assert_eq!(c.pan(0.0), Changes(0));
    assert_eq!(c.resize(1000.0, 500.0, 1.0), Changes(0));
    assert!(c.resize(1000.0, 500.0, 2.0).has(Changes::MAIN_DIRTY));
}

#[test]
fn discrete_flags_follow_mode_and_manual_drag() {
    let mut c = chart(6.0);
    assert!(c.follow_latest());
    let ch = c.pan(3000.0);
    assert!(ch.has(Changes::FOLLOW_CHANGED));
    assert!(!c.pan(10.0).has(Changes::FOLLOW_CHANGED));
    assert!(c.scroll_to_latest().has(Changes::FOLLOW_CHANGED));
    assert!(c.set_price_mode(PriceMode::Log).has(Changes::MODE_CHANGED));
    assert!(!c.set_price_mode(PriceMode::Log).has(Changes::MODE_CHANGED));
    let _ = c.set_price_mode(PriceMode::Linear);

    // Auto: plot drag is time-only.
    let r0 = c.viewport().price().u_range();
    let _ = c.drag(0.0, 40.0);
    assert_eq!(c.viewport().price().u_range(), r0);
    // Manual (axis zoom): plot drag pans price too.
    assert!(c.price_axis_zoom(200.0, 1.5).has(Changes::MODE_CHANGED));
    let r1 = c.viewport().price().u_range();
    let _ = c.drag(0.0, 40.0);
    assert_ne!(c.viewport().price().u_range(), r1);
    assert!(c.set_auto().has(Changes::MODE_CHANGED));
}

// ── price ticks ─────────────────────────────────────────────────────────

fn price_labels(c: &mut Chart) -> Vec<Lbl> {
    let buf = c.render(Layer::Main).to_vec();
    Buf::parse(&buf, 0)
        .labels()
        .into_iter()
        .filter(|l| l.kind == p::label::PRICE_TICK)
        .collect()
}

fn parse_num(s: &str) -> f64 {
    s.trim_end_matches('%').parse().unwrap()
}

fn assert_nice_ticks(labels: &[Lbl], min_gap: f32) {
    assert!(labels.len() >= 3, "{labels:?}");
    let vals: Vec<f64> = labels.iter().map(|l| parse_num(&l.text)).collect();
    let step = vals[1] - vals[0];
    // Step = m × 10^k, m ∈ {1, 2, 2.5, 5} (check in hundredths to stay exact).
    let mut m = (step.abs() * 100.0).round();
    assert!(m > 0.0);
    while m >= 10.0 && m % 10.0 == 0.0 {
        m /= 10.0;
    }
    assert!([1.0, 2.0, 25.0, 5.0].contains(&m), "step {step}");
    for w in vals.windows(2) {
        assert!(((w[1] - w[0]) - step).abs() < 1e-6, "uneven {vals:?}");
    }
    for v in &vals {
        let k = v / step;
        assert!((k - k.round()).abs() < 1e-6, "{v} not a multiple of {step}");
    }
    // Ascending values ⇒ descending y, at least the hysteresis floor apart.
    for w in labels.windows(2) {
        assert!(w[0].y - w[1].y >= min_gap, "{w:?}");
    }
    let mut texts: Vec<&str> = labels.iter().map(|l| l.text.as_str()).collect();
    texts.dedup();
    assert_eq!(texts.len(), labels.len(), "duplicates");
}

#[test]
fn price_ticks_are_nice_unique_and_spaced_in_linear_and_percent() {
    let gap = (32.0 * 0.8) as f32;
    let mut c = chart(6.0);
    assert_nice_ticks(&price_labels(&mut c), gap);
    let _ = c.set_price_mode(PriceMode::Percent);
    let pl = price_labels(&mut c);
    assert!(pl.iter().all(|l| l.text.ends_with('%')));
    assert_nice_ticks(&pl, gap);
}

#[test]
fn percent_ticks_include_zero_at_the_reference() {
    let mut c = chart(6.0);
    let _ = c.set_price_mode(PriceMode::Percent);
    // The reference is the first visible bar's close, so 0% is in the range
    // whenever that close is inside the autoscaled range (always: it's visible).
    let pl = price_labels(&mut c);
    let (lo, hi) = c.viewport().price().u_range();
    assert!(lo < 0.0 && hi > 0.0);
    let has_zero_grid = {
        let buf = c.render(Layer::Main).to_vec();
        let b = Buf::parse(&buf, 0);
        let y0 = c.viewport().price().u_to_y(0.0) as f32;
        b.records(kind::GRID_H)
            .iter()
            .any(|r| (f(r[0]) - y0).abs() < 1e-3)
    };
    assert!(
        has_zero_grid || pl.iter().any(|l| l.text == "0.00%"),
        "{pl:?}"
    );
}

#[test]
fn log_ticks_are_ascending_unique_and_spaced() {
    let mut c = chart(0.05);
    let _ = c.fit_all();
    let _ = c.set_price_mode(PriceMode::Log);
    let pl = price_labels(&mut c);
    assert!(pl.len() >= 3, "{pl:?}");
    for w in pl.windows(2) {
        assert!(parse_num(&w[1].text) > parse_num(&w[0].text));
        assert!(w[0].y - w[1].y >= 32.0 - 1e-3);
    }
}

#[test]
fn manual_range_price_labels_are_identical_while_panning() {
    let mut c = chart(6.0);
    let _ = c.price_axis_zoom(200.0, 1.0001); // switch to Manual, same range
    let ref_labels = price_labels(&mut c);
    for _ in 0..50 {
        let _ = c.pan(-13.7);
        assert_eq!(price_labels(&mut c), ref_labels);
    }
}

#[test]
fn auto_range_steps_do_not_flap_while_panning() {
    let mut c = chart(2.0);
    let mut steps = Vec::new();
    for _ in 0..400 {
        let _ = c.pan(-3.0);
        let pl = price_labels(&mut c);
        if pl.len() >= 2 {
            let s = parse_num(&pl[1].text) - parse_num(&pl[0].text);
            if steps.last().is_none_or(|&l: &f64| (l - s).abs() > 1e-9) {
                steps.push(s);
            }
        }
        // No label overlaps another (or the last-price label).
        let buf = c.render(Layer::Main).to_vec();
        assert_no_box_overlap(&Buf::parse(&buf, 0).labels(), p::label::PRICE_TICK, true);
    }
    // A→B→A within the sweep would be flapping; allow monotone changes only
    // (the range drifts) or rare reversals separated by real range changes.
    let flaps = steps
        .windows(3)
        .filter(|w| (w[0] - w[2]).abs() < 1e-9)
        .count();
    assert!(flaps <= steps.len() / 4, "steps {steps:?}");
}

fn assert_no_box_overlap(labels: &[Lbl], kind: u32, vertical: bool) {
    let ls: Vec<&Lbl> = labels
        .iter()
        .filter(|l| l.kind == kind || (vertical && l.kind == p::label::LAST_PRICE))
        .collect();
    for (i, a) in ls.iter().enumerate() {
        for b in &ls[i + 1..] {
            let overlap = if vertical {
                a.y0 < b.y1 - 1e-3 && b.y0 < a.y1 - 1e-3
            } else {
                a.x0 < b.x1 - 1e-3 && b.x0 < a.x1 - 1e-3
            };
            assert!(!overlap, "{a:?} overlaps {b:?}");
        }
    }
}

// ── time ticks ──────────────────────────────────────────────────────────

fn time_labels(c: &mut Chart) -> Vec<Lbl> {
    let buf = c.render(Layer::Main).to_vec();
    Buf::parse(&buf, 0)
        .labels()
        .into_iter()
        .filter(|l| l.kind == p::label::TIME_TICK)
        .collect()
}

/// Pans in `dx` steps; checks no overlaps and that interior labels persist
/// with the same text at the shifted position.
fn check_time_labels_stable(c: &mut Chart, dx: f64, steps: usize) {
    let w = c.layout().plot_w as f32;
    let mut prev = time_labels(c);
    assert!(prev.len() >= 3, "{prev:?}");
    for _ in 0..steps {
        let ch = c.pan(dx);
        let cur = time_labels(c);
        assert_no_box_overlap(&cur, p::label::TIME_TICK, false);
        for l in &cur {
            assert!(l.x0 >= 0.0 && l.x1 <= w, "label outside plot: {l:?}");
        }
        if !ch.has(Changes::CLAMPED) {
            for a in prev.iter().filter(|l| l.x0 > 0.2 * w && l.x1 < 0.8 * w) {
                let moved = a.x + dx as f32;
                let found = cur
                    .iter()
                    .find(|b| (b.x - moved).abs() < 0.01)
                    .unwrap_or_else(|| panic!("label {a:?} vanished after pan {dx}"));
                assert_eq!(found.text, a.text);
            }
        }
        prev = cur;
    }
}

#[test]
fn time_labels_stable_and_non_overlapping_while_panning_zoomed_in() {
    let mut c = chart(6.0);
    check_time_labels_stable(&mut c, 7.3, 120);
}

#[test]
fn time_labels_stable_while_panning_zoomed_out_on_buckets() {
    let mut c = chart_with(0.06, minute_bars(200_000), 1200.0, 500.0, 1.0);
    check_time_labels_stable(&mut c, 23.0, 120);
}

#[test]
fn time_labels_prefer_day_and_month_boundaries() {
    // At ~1 session per 100 px, day labels (day-of-month numbers) appear and
    // month names win collisions with them.
    let mut c = chart_with(0.25, minute_bars(200_000), 1200.0, 500.0, 1.0);
    let ls = time_labels(&mut c);
    let months = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    assert!(
        ls.iter()
            .any(|l| l.text.parse::<u32>().is_ok_and(|d| (1..=31).contains(&d))),
        "{ls:?}"
    );
    // Zoomed far out: month names / years only.
    let mut c = chart_with(0.01, minute_bars(200_000), 1200.0, 500.0, 1.0);
    let ls = time_labels(&mut c);
    assert!(!ls.is_empty());
    assert!(
        ls.iter()
            .all(|l| months.contains(&l.text.as_str()) || l.text.len() == 4),
        "{ls:?}"
    );
    // Zoomed in: HH:MM labels, plus the session's day number at its first bar.
    let mut c = chart(8.0);
    let ls = time_labels(&mut c);
    assert!(
        ls.iter()
            .any(|l| l.text.len() == 5 && l.text.as_bytes()[2] == b':')
    );
}

// ── time zone coverage ──────────────────────────────────────────────────

#[test]
fn load_fails_loudly_when_tz_table_does_not_cover_the_data() {
    let mut c = Chart::new(
        RenderConfig::default(),
        TimeScaleConfig::default(),
        PriceScaleConfig::default(),
    )
    .unwrap();
    let cols = minute_bars(1000);
    let last = *cols.time().last().unwrap();
    let short = UtcOffsets::fixed(-300, T0, last).unwrap(); // `until` == last bar
    assert!(matches!(
        c.load(cols.clone(), short, 2),
        Err(ChartError::TzDoesNotCover { .. })
    ));
    let late = UtcOffsets::fixed(-300, T0 + DAY, T0 + 100 * DAY).unwrap();
    assert!(matches!(
        c.load(cols.clone(), late, 2),
        Err(ChartError::TzDoesNotCover { .. })
    ));
    assert!(matches!(
        c.load(cols, tz_minus5(), 11),
        Err(ChartError::InvalidDecimals(11))
    ));
    assert!(
        c.series().is_empty(),
        "failed loads leave the chart unchanged"
    );
}

#[test]
fn crosshair_time_label_uses_exchange_time() {
    let mut c = chart(6.0);
    // Pointer on the latest bar: bar 19_999's start, 14:30Z + k min at UTC−5.
    let times = c.series().columns().time().to_vec();
    let x = c
        .viewport()
        .time()
        .time_to_x(
            &times,
            crate::UtcMillis(times[19_999]),
            crate::TimeSnap::AtOrBefore,
        )
        .unwrap();
    let _ = c.pointer_move(x + 1.0, 100.0);
    let ov = c.render(Layer::Overlay).to_vec();
    let o = Buf::parse(&ov, 1);
    let ch = o.records(kind::CROSSHAIR)[0];
    assert_eq!((ch[3], ch[4]), (19_999, 0));
    assert_eq!(f(ch[0]), x as f32, "snapped to the bar center");
    let t = o
        .labels()
        .into_iter()
        .find(|l| l.kind == p::label::CROSSHAIR_TIME)
        .unwrap();
    // 20_000 bars = 51 sessions + 110 bars → bar 19_999 is 09:30 + 109 min = 11:19
    // on the 52nd weekday from Tue 2024-01-02 = Wed 2024-03-13.
    assert_eq!(t.text, "Wed 13 Mar '24 11:19");
}

// ── golden buffers for the TS reader contract test ──────────────────────

/// Compare the deterministic geometry and labels against the source protocol fixtures.
#[test]
fn golden_v3_buffers() {
    check_golden(false);
}

#[test]
#[ignore = "explicit maintenance command to regenerate protocol fixtures"]
fn regenerate_golden_v3() {
    check_golden(true);
}

fn check_golden(write: bool) {
    let mut c = chart_with(8.0, minute_bars(600), 480.0, 240.0, 2.0);
    let _ = c.set_legend_title("AAPL", "1m").unwrap();
    let (mx, my) = super::event_tests::golden_events(&mut c);
    let _ = c.pointer_move(mx, my);
    let main = c.render(Layer::Main).to_vec();
    let ov = c.render(Layer::Overlay).to_vec();
    let bytes = |w: &[u32]| w.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<u8>>();
    let expected = expected_json(&main, &ov);

    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/render/v3");
    let files = [
        ("main.bin", bytes(&main)),
        ("overlay.bin", bytes(&ov)),
        ("expected.json", expected.into_bytes()),
    ];
    for (name, data) in &files {
        if write {
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join(name), data).unwrap();
        }
        let got = std::fs::read(dir.join(name)).unwrap_or_else(|_| panic!("missing golden {name}"));
        assert!(
            got == *data,
            "golden {name} differs; protocol change needs a version bump + ADR"
        );
    }
}

/// Hand-rolled JSON (no serde in chart-core) summarising the golden buffers.
fn expected_json(main: &[u32], ov: &[u32]) -> String {
    let mut s = String::from("{\n");
    for (name, w, layer) in [("main", main, 0), ("overlay", ov, 1)] {
        let b = Buf::parse(w, layer);
        s += &format!(
            "  \"{name}\": {{\n    \"seq\": {},\n    \"sections\": [",
            w[3]
        );
        let secs: Vec<String> = b
            .sections
            .iter()
            .map(|x| format!("[{}, {}, {}, {}]", x.kind, x.count, x.stride, x.offset))
            .collect();
        s += &secs.join(", ");
        s += "],\n    \"labels\": [";
        let ls: Vec<String> = b
            .labels()
            .iter()
            .map(|l| format!("[{}, {:?}, {:?}, {:?}]", l.style, l.x, l.y, l.text))
            .collect();
        s += &ls.join(", ");
        s += "]\n  }";
        s += if layer == 0 { ",\n" } else { "\n" };
    }
    s + "}\n"
}

// ── OHLCV legend (ADR-004) ──────────────────────────────────────────────

/// Bar i: open 100 + i, close open + 0.5, high close + 1, low open − 1, volume 10·(i + 1).
fn ramp(n: usize, vol: Option<&dyn Fn(usize) -> f64>) -> OhlcvColumns {
    let t = minute_bars(n).time().to_vec();
    let o: Vec<f64> = (0..n).map(|i| 100.0 + i as f64).collect();
    let c: Vec<f64> = o.iter().map(|x| x + 0.5).collect();
    let h: Vec<f64> = c.iter().map(|x| x + 1.0).collect();
    let l: Vec<f64> = o.iter().map(|x| x - 1.0).collect();
    let v = vol.map(|f| (0..n).map(f).collect());
    OhlcvColumns::from_columns(t, o, h, l, c, v).unwrap()
}

fn ramp_vol(i: usize) -> f64 {
    10.0 * (i + 1) as f64
}

struct Legend {
    first: u64,
    last: u64,
    flags: u32,
    bbox: [f32; 4],
    /// (kind, extra, text) of legend labels in order.
    labels: Vec<Lbl>,
}

impl Legend {
    fn texts(&self) -> Vec<&str> {
        self.labels.iter().map(|l| l.text.as_str()).collect()
    }
    fn has(&self, flag: u32) -> bool {
        self.flags & flag != 0
    }
    /// Text of the value following key `key`.
    fn value(&self, key: &str) -> &str {
        let i = self
            .labels
            .iter()
            .position(|l| l.kind == p::label::LEGEND_KEY && l.text == key)
            .unwrap_or_else(|| panic!("key {key} in {:?}", self.texts()));
        &self.labels[i + 1].text
    }
    /// The two value labels after `C`'s value: change and percent.
    fn change(&self) -> (&str, &str) {
        let i = self
            .labels
            .iter()
            .position(|l| l.kind == p::label::LEGEND_KEY && l.text == "C")
            .unwrap();
        (&self.labels[i + 2].text, &self.labels[i + 3].text)
    }
    fn badges(&self) -> Vec<&str> {
        self.labels
            .iter()
            .filter(|l| l.kind == p::label::LEGEND_BADGE)
            .map(|l| l.text.as_str())
            .collect()
    }
}

fn legend(c: &mut Chart) -> Legend {
    let ov = c.render(Layer::Overlay).to_vec();
    let b = Buf::parse(&ov, p::LAYER_OVERLAY);
    let recs = b.records(kind::LEGEND);
    assert_eq!(recs.len(), 1, "one legend record");
    let r = recs[0];
    use p::legend as L;
    Legend {
        first: u64::from(r[L::FIRST_LO]) | u64::from(r[L::FIRST_HI]) << 32,
        last: u64::from(r[L::LAST_LO]) | u64::from(r[L::LAST_HI]) << 32,
        flags: r[L::FLAGS],
        bbox: [
            f(r[L::BOX_X]),
            f(r[L::BOX_Y]),
            f(r[L::BOX_W]),
            f(r[L::BOX_H]),
        ],
        labels: b
            .labels()
            .into_iter()
            .filter(|l| l.kind >= p::label::LEGEND_TITLE)
            .collect(),
    }
}

/// x of bar `i` at the current view.
fn bar_x(c: &Chart, i: usize) -> f64 {
    let tf = c
        .viewport()
        .time()
        .transform(c.series().columns().time())
        .unwrap();
    tf.logical_to_x(i as f64)
}

fn hovered_index(c: &mut Chart) -> u64 {
    let ov = c.render(Layer::Overlay).to_vec();
    let r = Buf::parse(&ov, 1).records(kind::CROSSHAIR)[0].to_vec();
    u64::from(r[3]) | u64::from(r[4]) << 32
}

fn pct(change: f64, prev: f64) -> String {
    format!("({:+.2}%)", 100.0 * change / prev)
}

#[test]
fn legend_shows_the_hovered_bar_with_change_vs_previous_close() {
    let mut c = chart_with(8.0, ramp(200, Some(&ramp_vol)), 1000.0, 500.0, 1.0);
    let _ = c.set_legend_title("TEST", "1m").unwrap();
    let x = bar_x(&c, 150);
    let _ = c.pointer_move(x + 2.0, 200.0);
    let g = legend(&mut c);
    assert_eq!((g.first, g.last), (150, 150));
    assert!(g.has(p::legend_flags::HOVERED));
    assert!(!g.has(p::legend_flags::AGGREGATED));
    assert_eq!(g.flags & p::dir::MASK, p::dir::UP);
    // Bar 150: O 250, H 251.5, L 249, C 250.5, V 1510; prev close 249.5 → +1.00.
    assert_eq!(&g.texts()[..2], ["TEST", "1m"]);
    assert_eq!(g.value("O"), "250.00");
    assert_eq!(g.value("H"), "251.50");
    assert_eq!(g.value("L"), "249.00");
    assert_eq!(g.value("C"), "250.50");
    assert_eq!(g.change(), ("+1.00", pct(1.0, 249.5).as_str()));
    assert_eq!(g.change().1, "(+0.40%)");
    assert_eq!(g.value("Vol"), "1.51K");
    assert!(g.badges().is_empty());
    // Values are right-aligned (anchor = slot right edge), keys left-aligned.
    for l in &g.labels {
        let align = (l.style >> p::label::ALIGN_SHIFT) & 3;
        if l.kind == p::label::LEGEND_VALUE {
            assert_eq!(align, p::label::ALIGN_RIGHT);
            assert_eq!(l.x, l.x1);
        } else {
            assert_eq!(align, p::label::ALIGN_LEFT);
            assert_eq!(l.x, l.x0);
        }
    }
}

#[test]
fn legend_shows_the_drawn_lod_bucket_with_summed_volume() {
    // 0.125 px per bar at DPR 1 → 8-bar buckets.
    let mut c = chart_with(0.125, ramp(20_000, Some(&ramp_vol)), 1000.0, 500.0, 1.0);
    let _ = c.pointer_move(500.0, 200.0);
    let hovered = hovered_index(&mut c);
    let g = legend(&mut c);
    let (a, b) = (g.first as usize, g.last as usize);
    assert_eq!(b - a + 1, 8);
    assert_eq!(a % 8, 0, "bucket grid is aligned like the drawn buckets");
    assert!((a as u64..=b as u64).contains(&hovered));
    assert!(g.has(p::legend_flags::AGGREGATED));
    // The legend bucket is one of the drawn buckets (same center x).
    let main = c.render(Layer::Main).to_vec();
    let cx = bar_x(&c, 0) + (bar_x(&c, a + b) - bar_x(&c, 0)) / 2.0;
    assert!(
        Buf::parse(&main, 0)
            .records(kind::PRICE_BARS)
            .iter()
            .any(|r| f(r[0]) == cx as f32 && r[5] & p::bar_flags::AGGREGATED != 0)
    );
    // Open of the first bar, close of the last, raw high/low, summed volume.
    let fa = a as f64;
    let fb = b as f64;
    assert_eq!(g.value("O"), format!("{:.2}", 100.0 + fa));
    assert_eq!(g.value("H"), format!("{:.2}", 101.5 + fb));
    assert_eq!(g.value("L"), format!("{:.2}", 99.0 + fa));
    assert_eq!(g.value("C"), format!("{:.2}", 100.5 + fb));
    // Change vs the close just before the bucket: (100.5 + b) − (100.5 + a − 1) = 8.
    assert_eq!(g.change(), ("+8.00", pct(8.0, 99.5 + fa).as_str()));
    // Σ 10·(i + 1) for i in a..=b = 10·(8a + 36).
    let vol = 10.0 * (8.0 * fa + 36.0);
    // Hovered near bar 16,000 (500 px left of the latest bar at 8 bars/px): millions.
    assert!((1e6..1e9).contains(&vol), "{vol}");
    assert_eq!(g.value("Vol"), format!("{:.2}M", vol / 1e6));
    assert_eq!(g.badges(), ["8 bars"]);
}

#[test]
fn legend_at_the_edges_and_off_the_plot() {
    let mut c = chart_with(8.0, ramp(50, Some(&ramp_vol)), 1000.0, 500.0, 1.0);
    // First bar: no previous close → "--", never 0.
    let _ = c.pointer_move(bar_x(&c, 0), 100.0);
    let g = legend(&mut c);
    assert_eq!((g.first, g.last), (0, 0));
    assert!(g.has(p::legend_flags::NO_CHANGE));
    assert_eq!(g.change(), ("--", "--"));
    assert_eq!(g.value("O"), "100.00");
    assert_eq!(g.value("Vol"), "10.00");
    // Last bar.
    let _ = c.pointer_move(bar_x(&c, 49), 100.0);
    let g = legend(&mut c);
    assert_eq!((g.first, g.last), (49, 49));
    assert_eq!(g.value("C"), "149.50");
    assert_eq!(g.change(), ("+1.00", "(+0.67%)")); // 1 / 148.5 = 0.673%
    // Off the plot (left, price axis, whitespace right of the data): latest bar, not hovered.
    let plot_w = c.layout().plot_w;
    let whitespace = bar_x(&c, 49) + 20.0;
    assert!(whitespace < plot_w);
    for (x, y) in [(plot_w + 5.0, 100.0), (whitespace, 100.0), (10.0, 495.0)] {
        let _ = c.pointer_move(x, y);
        let g = legend(&mut c);
        assert_eq!((g.first, g.last), (49, 49), "at ({x}, {y})");
        assert!(!g.has(p::legend_flags::HOVERED));
    }
    let _ = c.pointer_leave();
    let g = legend(&mut c);
    assert_eq!((g.first, g.last), (49, 49));
    assert!(!g.has(p::legend_flags::HOVERED));
    assert_eq!(g.value("C"), "149.50");
}

#[test]
fn legend_marks_missing_and_partial_volume_and_omits_absent_volume() {
    // Bar 12 has no volume; everything else does.
    let vol = |i: usize| if i == 12 { f64::NAN } else { ramp_vol(i) };
    let mut c = chart_with(8.0, ramp(50, Some(&vol)), 1000.0, 500.0, 1.0);
    let _ = c.pointer_move(bar_x(&c, 12), 100.0);
    let g = legend(&mut c);
    assert_eq!(g.value("Vol"), "n/a");
    assert!(g.has(p::legend_flags::VOLUME_MISSING));
    assert!(!g.has(p::legend_flags::VOLUME_PARTIAL));
    assert!(g.badges().is_empty());

    // Bucket containing bar 12 (8-bar buckets: 8..=15): partial sum of 7 bars.
    let vol = |i: usize| if i == 12 { f64::NAN } else { 1000.0 };
    let mut c = chart_with(0.125, ramp(20_000, Some(&vol)), 1000.0, 500.0, 1.0);
    let _ = c.fit_all();
    let _ = c.pointer_move(bar_x(&c, 12), 100.0);
    let g = legend(&mut c);
    assert!(g.first <= 12 && g.last >= 12 && g.last > g.first);
    let n = (g.last - g.first + 1) as f64;
    assert!(g.has(p::legend_flags::VOLUME_PARTIAL));
    assert_eq!(
        g.value("Vol"),
        format!("{:.2}K", (n - 1.0) * 1000.0 / 1000.0)
    );
    assert!(g.badges().contains(&"partial vol"));

    // No volume column at all: no volume field, flagged.
    let mut c = chart_with(8.0, ramp(50, None), 1000.0, 500.0, 1.0);
    let _ = c.pointer_move(bar_x(&c, 10), 100.0);
    let g = legend(&mut c);
    assert!(g.has(p::legend_flags::NO_VOLUME_COLUMN));
    assert!(!g.texts().contains(&"Vol"));
}

#[test]
fn legend_flags_suspect_bars_and_shows_their_raw_values() {
    // Bar 20: close 140 above its high 121.5 (suspect); shown unmodified.
    let mut cols = ramp(50, Some(&ramp_vol));
    let t = cols.time().to_vec();
    let mut close = cols.close().to_vec();
    close[20] = 140.0;
    cols = OhlcvColumns::from_columns(
        t,
        cols.open().to_vec(),
        cols.high().to_vec(),
        cols.low().to_vec(),
        close,
        cols.volume().map(<[f64]>::to_vec),
    )
    .unwrap();
    let mut c = chart_with(8.0, cols, 1000.0, 500.0, 1.0);
    let _ = c.pointer_move(bar_x(&c, 20), 100.0);
    let g = legend(&mut c);
    assert!(g.has(p::legend_flags::SUSPECT));
    assert_eq!(g.value("H"), "121.50");
    assert_eq!(g.value("C"), "140.00");
    assert_eq!(g.badges(), ["suspect"]);
    let _ = c.pointer_move(bar_x(&c, 21), 100.0);
    assert!(!legend(&mut c).has(p::legend_flags::SUSPECT));
}

/// Every label stays in its slot: same box and anchor for the same slot,
/// whatever bar is hovered; the legend box never changes.
fn assert_legend_stable(c: &mut Chart, xs: impl Iterator<Item = f64>) {
    let m = metrics();
    let mut bbox = None;
    let mut slots: Vec<(f32, f32, f32, f32)> = Vec::new(); // (box x, box y, w, anchor)
    let mut hovered = 0;
    for x in xs {
        let _ = c.pointer_move(x, 150.0);
        let g = legend(c);
        hovered += usize::from(g.has(p::legend_flags::HOVERED));
        assert_eq!(*bbox.get_or_insert(g.bbox), g.bbox, "legend box at x={x}");
        for l in &g.labels {
            assert!(m.width(&l.text) <= l.x1 - l.x0 + 1e-3, "{:?} fits", l.text);
            let key = (l.x0, l.y0, l.x1 - l.x0, l.x);
            match slots.iter().find(|s| (s.0, s.1) == (key.0, key.1)) {
                Some(s) => assert_eq!(*s, key, "slot of {:?} moved", l.text),
                None => slots.push(key),
            }
            let [bx, by, bw, bh] = g.bbox;
            assert!(l.x0 >= bx && l.x1 <= bx + bw && l.y0 >= by && l.y1 <= by + bh);
        }
    }
    assert!(hovered > 10);
}

#[test]
fn legend_slots_do_not_move_while_the_crosshair_sweeps() {
    // Random walk (changes of both signs, varying digits) at bar and bucket zoom.
    for (spacing, dpr) in [(6.0, 1.0), (0.3, 2.0), (0.02, 1.0)] {
        let mut c = chart_with(spacing, minute_bars(20_000), 1000.0, 500.0, dpr);
        let _ = c.set_legend_title("AAPL", "1m").unwrap();
        assert_legend_stable(&mut c, (0..400).map(|i| 1.0 + 2.47 * f64::from(i)));
    }
    // Narrow plot: wrapped onto several lines, still fixed.
    let mut c = chart_with(6.0, minute_bars(5_000), 260.0, 300.0, 1.0);
    let _ = c.set_legend_title("AAPL", "1m").unwrap();
    let _ = c.pointer_move(50.0, 150.0);
    assert!(legend(&mut c).bbox[3] > 40.0, "wrapped");
    assert_legend_stable(&mut c, (0..100).map(|i| 1.0 + 2.0 * f64::from(i)));
}

#[test]
fn legend_title_is_ascii_only_and_dirties_only_the_overlay() {
    let mut c = chart(6.0);
    let _ = c.render(Layer::Main);
    let _ = c.render(Layer::Overlay);
    assert_eq!(
        c.set_legend_title("AAPL", "5m"),
        Ok(Changes(Changes::OVERLAY_DIRTY))
    );
    assert!(!c.is_dirty(Layer::Main));
    assert_eq!(c.set_legend_title("AAPL", "5m"), Ok(Changes::default()));
    assert_eq!(&legend(&mut c).texts()[..2], ["AAPL", "5m"]);
    for (s, i) in [
        ("Société", "1m"),
        ("AAPL", "1\u{2009}m"),
        (&*"X".repeat(33), "1m"),
    ] {
        assert_eq!(
            c.set_legend_title(s, i),
            Err(ChartError::InvalidLegendTitle)
        );
    }
    // Empty title: no title labels, values still shown.
    let _ = c.set_legend_title("", "").unwrap();
    let g = legend(&mut c);
    assert_eq!(g.labels[0].text, "O");
}

#[test]
fn crosshair_moves_change_the_legend_but_not_the_main_layer() {
    let mut c = chart_with(8.0, ramp(200, Some(&ramp_vol)), 1000.0, 500.0, 1.0);
    let main0 = c.render(Layer::Main).to_vec();
    let _ = c.pointer_move(bar_x(&c, 120), 100.0);
    let a = legend(&mut c).value("O").to_owned();
    let _ = c.pointer_move(bar_x(&c, 121), 100.0);
    let b = legend(&mut c).value("O").to_owned();
    assert_eq!((a.as_str(), b.as_str()), ("220.00", "221.00"));
    assert!(!c.is_dirty(Layer::Main));
    assert_eq!(c.render(Layer::Main), &main0[..]);
}

#[test]
fn legend_cache_is_invalidated_by_reloading_the_same_bar_indices() {
    let mut c = chart(8.);
    let before = legend(&mut c);
    let times = c.series().columns().time().to_vec();
    let prices = vec![42.; times.len()];
    let cols = OhlcvColumns::from_columns(
        times,
        prices.clone(),
        prices.clone(),
        prices.clone(),
        prices,
        None,
    )
    .unwrap();
    let _ = c.load(cols, tz_minus5(), 2).unwrap();
    let after = legend(&mut c);
    assert_eq!((after.first, after.last), (before.first, before.last));
    assert_ne!(before.value("C"), after.value("C"));
    assert_eq!(after.value("C"), "42.00");
}
