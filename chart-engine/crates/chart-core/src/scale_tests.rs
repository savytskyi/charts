// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Tests for time_scale, price_scale and viewport (ADR-002).
//!
//! Expected UTC values are written by hand from the NYSE schedule (EST = UTC−5,
//! EDT = UTC−4), not derived from the code under test. Day epochs (00:00Z):
//! 2024-03-08 1709856000, 03-11 1710115200, 10-31 1730332800, 11-01 1730419200,
//! 11-04 1730678400, 11-27 1732665600, 11-29 1732838400, 12-02 1733097600.

use crate::price_scale::{Fallback, PriceMode, PriceScale, PriceScaleConfig, RangeMode};
use crate::series::{OhlcvColumns, SessionColumns};
use crate::time::UtcMillis;
use crate::time_scale::{
    HorizontalMode, TimeScale, TimeScaleConfig, TimeScaleError, TimeSnap, index_at_or_after,
    index_at_or_before,
};
use crate::viewport::Viewport;
use proptest::prelude::*;

const H: i64 = 3_600_000;
const M: i64 = 60_000;
const D_0308: i64 = 1_709_856_000_000;
const D_0311: i64 = 1_710_115_200_000;
const D_1031: i64 = 1_730_332_800_000;
const D_1101: i64 = 1_730_419_200_000;
const D_1104: i64 = 1_730_678_400_000;
const D_1127: i64 = 1_732_665_600_000;
const D_1129: i64 = 1_732_838_400_000;
const D_1202: i64 = 1_733_097_600_000;

/// Regular session as (open, close) UTC ms.
fn est(day: i64) -> (i64, i64) {
    (day + 14 * H + 30 * M, day + 21 * H)
}
fn edt(day: i64) -> (i64, i64) {
    (day + 13 * H + 30 * M, day + 20 * H)
}

/// 30-minute bar starts for each session (synthetic; no calendar data).
fn bars_30m(sessions: &[(i64, i64)]) -> Vec<i64> {
    let (open, close): (Vec<i64>, Vec<i64>) = sessions.iter().copied().unzip();
    SessionColumns::from_columns(open, close).expect("valid synthetic sessions");
    sessions
        .iter()
        .flat_map(|&(o, c)| (o..c).step_by(30 * M as usize))
        .collect()
}

fn flat_columns(times: Vec<i64>) -> OhlcvColumns {
    let n = times.len();
    OhlcvColumns::from_columns(
        times,
        vec![100.0; n],
        vec![101.0; n],
        vec![99.0; n],
        vec![100.0; n],
        None,
    )
    .unwrap()
}

fn scale(width: f64) -> TimeScale {
    TimeScale::new(
        TimeScaleConfig::default(),
        HorizontalMode::LogicalBars,
        width,
    )
    .unwrap()
}

fn x_of(ts: &TimeScale, times: &[i64], i: usize) -> f64 {
    ts.transform(times).unwrap().logical_to_x(i as f64)
}

// ── unit tests: sessions, holidays, DST ──────────────────────────────────

#[test]
fn thanksgiving_and_half_day_are_compressed() {
    // 11-27 regular (EST), 11-28 closed, 11-29 half day 09:30–13:00 ET, 12-02 regular.
    let half = (D_1129 + 14 * H + 30 * M, D_1129 + 18 * H);
    let times = bars_30m(&[est(D_1127), half, est(D_1202)]);
    assert_eq!(times.len(), 13 + 7 + 13);
    assert_eq!(times[12], D_1127 + 20 * H + 30 * M, "last 11-27 bar");
    assert_eq!(times[13], D_1129 + 14 * H + 30 * M, "first 11-29 bar");
    assert_eq!(times[19], D_1129 + 17 * H + 30 * M, "last half-day bar");
    assert_eq!(times[20], D_1202 + 14 * H + 30 * M, "first 12-02 bar");

    let mut ts = scale(800.0);
    ts.reset(&times);
    let s = ts.spacing();
    // Holiday and half-day close take no space: one slot apart.
    assert!((x_of(&ts, &times, 13) - x_of(&ts, &times, 12) - s).abs() < 1e-9);
    assert!((x_of(&ts, &times, 20) - x_of(&ts, &times, 19) - s).abs() < 1e-9);

    let thanksgiving_noon = UtcMillis(D_1127 + 24 * H + 17 * H);
    assert_eq!(index_at_or_before(&times, thanksgiving_noon), Some(12));
    assert_eq!(index_at_or_after(&times, thanksgiving_noon), Some(13));
    assert_eq!(
        ts.time_to_x(&times, thanksgiving_noon, TimeSnap::AtOrBefore),
        Some(x_of(&ts, &times, 12))
    );
    assert_eq!(
        ts.time_to_x(&times, thanksgiving_noon, TimeSnap::AtOrAfter),
        Some(x_of(&ts, &times, 13))
    );
    // After the 13:00 ET half-day close.
    let after_half_close = UtcMillis(D_1129 + 18 * H + 30 * M);
    assert_eq!(index_at_or_before(&times, after_half_close), Some(19));
    assert_eq!(index_at_or_after(&times, after_half_close), Some(20));
    // x → time returns exact UTC bar starts.
    for (i, &t) in times.iter().enumerate() {
        assert_eq!(
            ts.x_to_time(&times, x_of(&ts, &times, i)),
            Some(UtcMillis(t))
        );
    }
}

#[test]
fn fall_dst_boundary() {
    // DST ended 2024-11-03: Fri 11-01 opens 13:30Z (EDT), Mon 11-04 opens 14:30Z (EST).
    let times = bars_30m(&[edt(D_1031), edt(D_1101), est(D_1104)]);
    assert_eq!(times.len(), 39);
    assert_eq!(times[13], D_1101 + 13 * H + 30 * M);
    assert_eq!(times[25], D_1101 + 19 * H + 30 * M);
    assert_eq!(times[26], D_1104 + 14 * H + 30 * M);
    assert_eq!(times[38], D_1104 + 20 * H + 30 * M);

    let mut ts = scale(1000.0);
    ts.reset(&times);
    let s = ts.spacing();
    for i in 1..times.len() {
        let dx = x_of(&ts, &times, i) - x_of(&ts, &times, i - 1);
        assert!((dx - s).abs() < 1e-9, "uniform slot at {i}");
    }
    assert_eq!(
        ts.x_to_time(&times, x_of(&ts, &times, 26)),
        Some(UtcMillis(D_1104 + 14 * H + 30 * M))
    );
    // Release after the 16:00 ET close on 10-31 (20:30Z) lands on 11-01's first bar.
    let release = UtcMillis(D_1031 + 20 * H + 30 * M);
    assert_eq!(index_at_or_after(&times, release), Some(13));
    assert_eq!(
        ts.time_to_x(&times, release, TimeSnap::AtOrAfter),
        Some(x_of(&ts, &times, 13))
    );
}

#[test]
fn spring_dst_boundary() {
    // DST began 2024-03-10: Fri 03-08 opens 14:30Z (EST), Mon 03-11 opens 13:30Z (EDT).
    let times = bars_30m(&[est(D_0308), edt(D_0311)]);
    assert_eq!(times.len(), 26);
    assert_eq!(times[12], D_0308 + 20 * H + 30 * M);
    assert_eq!(times[13], D_0311 + 13 * H + 30 * M);
    let mut ts = scale(600.0);
    ts.reset(&times);
    let s = ts.spacing();
    assert!((x_of(&ts, &times, 13) - x_of(&ts, &times, 12) - s).abs() < 1e-9);
    assert_eq!(
        ts.x_to_time(&times, x_of(&ts, &times, 13)),
        Some(UtcMillis(D_0311 + 13 * H + 30 * M))
    );
}

// ── unit tests: time scale behavior ──────────────────────────────────────

#[test]
fn config_and_mode_validation() {
    assert_eq!(
        TimeScale::new(TimeScaleConfig::default(), HorizontalMode::RealTime, 100.0),
        Err(TimeScaleError::Unsupported)
    );
    assert_eq!(
        TimeScale::new(
            TimeScaleConfig::default(),
            HorizontalMode::LogicalBars,
            f64::NAN
        ),
        Err(TimeScaleError::InvalidWidth)
    );
    let bad = TimeScaleConfig {
        min_spacing: 10.0,
        default_spacing: 6.0,
        ..TimeScaleConfig::default()
    };
    assert_eq!(bad.validate(), Err(TimeScaleError::InvalidConfig));
    let bad = TimeScaleConfig {
        min_visible_bars: 0,
        ..TimeScaleConfig::default()
    };
    assert_eq!(bad.validate(), Err(TimeScaleError::InvalidConfig));
    let d = TimeScaleConfig::default();
    assert_eq!(
        (
            d.min_spacing,
            d.default_spacing,
            d.max_spacing,
            d.right_margin_bars
        ),
        (0.01, 6.0, 50.0, 5.0)
    );
}

#[test]
fn empty_series_is_safe() {
    let mut ts = scale(500.0);
    let none: &[i64] = &[];
    ts.reset(none);
    assert_eq!(ts.right_edge(), None);
    assert!(!ts.follow_latest());
    assert_eq!(ts.pan(none, 10.0), Default::default());
    assert_eq!(ts.zoom(none, 10.0, 2.0), Default::default());
    assert_eq!(ts.visible_bars(none), None);
    assert_eq!(ts.x_to_time(none, 10.0), None);
    ts.fit_all(none);
}

#[test]
fn reset_shows_latest_with_right_margin() {
    let times: Vec<i64> = (0..1000).collect();
    let mut ts = scale(600.0); // 100 bars at 6 px
    ts.reset(&times);
    assert_eq!(ts.spacing(), 6.0);
    // Last bar center sits 5 bars left of the right edge.
    assert!((x_of(&ts, &times, 999) - (600.0 - 5.0 * 6.0)).abs() < 1e-9);
    assert!(ts.follow_latest());
    let v = ts.visible_bars(&times).unwrap();
    assert_eq!(v.last, 999);
    // right = 999 + 5 = 1004, left = 1004 − 600/6 = 904; partially visible from 903.5.
    assert_eq!(v.first, 904);
}

#[test]
fn follow_latest_and_append() {
    let mut cols = flat_columns((0..100).map(|i| i * 60_000).collect());
    let mut ts = scale(300.0);
    ts.reset(cols.time());
    let margin_x = x_of(&ts, cols.time(), 99);
    cols.push(100 * 60_000, 1.0, 1.0, 1.0, 1.0, f64::NAN)
        .unwrap();
    ts.on_appended(cols.time(), 1);
    assert!(ts.follow_latest());
    assert!(
        (x_of(&ts, cols.time(), 100) - margin_x).abs() < 1e-9,
        "new last bar takes the old last bar's x"
    );
    // Pan far into history: follow off, append doesn't move the view.
    let _ = ts.pan(cols.time(), 2000.0);
    assert!(!ts.follow_latest());
    let edge = ts.right_edge();
    cols.push(101 * 60_000, 1.0, 1.0, 1.0, 1.0, f64::NAN)
        .unwrap();
    ts.on_appended(cols.time(), 1);
    assert_eq!(ts.right_edge(), edge);
    ts.scroll_to_latest(cols.time());
    assert!(ts.follow_latest());
}

#[test]
fn whitespace_has_no_time() {
    let times: Vec<i64> = (0..50).map(|i| i * 1000).collect();
    let mut ts = scale(600.0);
    ts.reset(&times);
    // Right margin area: beyond the last bar by more than half a slot.
    assert_eq!(ts.x_to_time(&times, 599.0), None);
    assert_eq!(ts.x_to_index(&times, 599.0), None);
    // x_to_pos still gives a coordinate there (for drawings), anchored to the last bar.
    let p = ts.x_to_pos(&times, 599.0).unwrap();
    assert_eq!(p.time, UtcMillis(49_000));
    assert!(p.offset > 4.0);
}

#[test]
fn fit_all_shows_100k_bars_on_one_screen() {
    let times: Vec<i64> = (0..100_000).collect();
    let mut ts = scale(1500.0);
    ts.fit_all(&times);
    assert!((ts.spacing() - 1500.0 / 100_005.0).abs() < 1e-12);
    let v = ts.visible_bars(&times).unwrap();
    assert_eq!((v.first, v.last), (0, 99_999));
    // Narrower than n·min_spacing: clamps to 0.01 and shows the latest part.
    let mut narrow = scale(500.0);
    narrow.fit_all(&times);
    assert_eq!(narrow.spacing(), 0.01);
    assert_eq!(narrow.visible_bars(&times).unwrap().last, 99_999);
}

#[test]
fn zoom_keeps_anchor_at_25_50_85_percent() {
    let times: Vec<i64> = (0..10_000).collect();
    for frac in [0.25, 0.5, 0.85] {
        let mut ts = scale(1200.0);
        ts.reset(&times);
        let _ = ts.pan(&times, 3000.0);
        let ax = 1200.0 * frac;
        let before = ts.transform(&times).unwrap().x_to_logical(ax);
        for factor in [1.1, 0.9, 3.0, 0.2] {
            let m = ts.zoom(&times, ax, factor);
            assert!(!m.clamped);
            let after = ts.transform(&times).unwrap().logical_to_x(before);
            assert!((after - ax).abs() < 1e-6, "{frac} {factor}: {after}");
        }
    }
}

#[test]
fn pan_limits_keep_min_visible_bars() {
    let times: Vec<i64> = (0..500).collect();
    let mut ts = scale(600.0);
    ts.reset(&times);
    assert!(ts.pan(&times, 1e9).clamped); // drag far right → oldest bars at right edge
    let v = ts.visible_bars(&times).unwrap();
    assert!(v.first == 0 && v.last >= 1, "{v:?}");
    assert!(ts.pan(&times, -1e9).clamped); // far left → newest at left edge
    let v = ts.visible_bars(&times).unwrap();
    assert!(v.last == 499 && v.first <= 498, "{v:?}");
}

#[test]
fn nan_inputs_are_ignored() {
    let times: Vec<i64> = (0..100).collect();
    let mut ts = scale(600.0);
    ts.reset(&times);
    let before = ts.clone();
    let _ = ts.pan(&times, f64::NAN);
    let _ = ts.zoom(&times, f64::NAN, 2.0);
    let _ = ts.zoom(&times, 10.0, f64::INFINITY);
    let _ = ts.zoom(&times, 10.0, -1.0);
    let _ = ts.zoom(&times, 10.0, 0.0);
    let _ = ts.set_width(&times, f64::NAN);
    assert_eq!(ts, before);
}

#[test]
fn resize_keeps_right_edge() {
    let times: Vec<i64> = (0..1000).collect();
    let mut ts = scale(600.0);
    ts.reset(&times);
    let _ = ts.pan(&times, 300.0);
    let edge = ts.right_edge();
    let _ = ts.set_width(&times, 900.0);
    assert_eq!(ts.right_edge(), edge);
}

// ── unit tests: price scale ──────────────────────────────────────────────

fn ohlc(rows: &[(f64, f64, f64, f64)]) -> OhlcvColumns {
    let n = rows.len();
    OhlcvColumns::from_columns(
        (0..n as i64).collect(),
        rows.iter().map(|r| r.0).collect(),
        rows.iter().map(|r| r.1).collect(),
        rows.iter().map(|r| r.2).collect(),
        rows.iter().map(|r| r.3).collect(),
        None,
    )
    .unwrap()
}

fn viewport(width: f64, height: f64, mode: PriceMode) -> Viewport {
    Viewport::new(
        scale(width),
        PriceScale::new(PriceScaleConfig::default(), mode, height).unwrap(),
    )
}

#[test]
fn autoscale_margins() {
    let data = ohlc(&[(100.0, 110.0, 90.0, 105.0); 10]);
    let mut vp = viewport(600.0, 500.0, PriceMode::Linear);
    let _ = vp.reset(&data);
    let p = vp.price();
    // max at 8% from top, min at 8% from bottom.
    assert!((p.price_to_y(110.0).unwrap() - 40.0).abs() < 1e-9);
    assert!((p.price_to_y(90.0).unwrap() - 460.0).abs() < 1e-9);
}

#[test]
fn flat_range_is_padded_not_degenerate() {
    let data = ohlc(&[(50.0, 50.0, 50.0, 50.0); 3]);
    let mut vp = viewport(600.0, 400.0, PriceMode::Linear);
    let _ = vp.reset(&data);
    let y = vp.price().price_to_y(50.0).unwrap();
    assert!((y - 200.0).abs() < 1e-9, "flat line centered: {y}");
}

#[test]
fn log_fallback_flips_once_and_recovers() {
    // Bars 0..200 positive, 200..220 contain a negative low (WTI-style), rest positive.
    let mut rows = vec![(20.0, 21.0, 19.0, 20.0); 400];
    for r in &mut rows[200..220] {
        *r = (10.0, 12.0, -37.6, 5.0);
    }
    let data = ohlc(&rows);
    let mut vp = viewport(300.0, 400.0, PriceMode::Log); // 50 bars visible at 6 px
    let c = vp.reset(&data);
    assert!(!c.fallback_changed);
    assert_eq!(vp.price().effective_mode(), PriceMode::Log);
    // Pan so bars ~170..225 are visible: fallback flips on.
    let c = vp.pan(&data, 175.0 * 6.0);
    assert!(c.fallback_changed);
    assert_eq!(vp.price().fallback(), Some(Fallback::LogNonPositive));
    assert_eq!(vp.price().effective_mode(), PriceMode::Linear);
    assert_eq!(vp.price().mode(), PriceMode::Log);
    // Further pans inside the region: no new event.
    let c = vp.pan(&data, 6.0);
    assert!(!c.fallback_changed);
    // Pan away: flips back once.
    let c = vp.pan(&data, 100.0 * 6.0);
    assert!(c.fallback_changed);
    assert_eq!(vp.price().fallback(), None);
    assert_eq!(vp.price().effective_mode(), PriceMode::Log);
}

#[test]
fn percent_reference_is_first_centered_bar() {
    let rows: Vec<_> = (0..100)
        .map(|i| {
            let c = 100.0 + i as f64;
            (c, c + 1.0, c - 1.0, c)
        })
        .collect();
    let data = ohlc(&rows);
    let mut vp = viewport(300.0, 400.0, PriceMode::Percent);
    let _ = vp.reset(&data);
    let v = vp.time().visible_bars(data.time()).unwrap();
    let r = vp.price().reference().unwrap();
    assert_eq!(r, 100.0 + v.first_centered() as f64);
    assert!(v.left <= v.first_centered() as f64);
    // The reference price is at 0% → its y maps back to the same price.
    let y = vp.price().price_to_y(r).unwrap();
    assert!((vp.price().y_to_price(y).unwrap() - r).abs() < 1e-9);
}

#[test]
fn percent_with_non_positive_reference_falls_back() {
    let data = ohlc(&[(-1.0, 1.0, -2.0, -1.0); 30]);
    let mut vp = viewport(300.0, 400.0, PriceMode::Percent);
    let c = vp.reset(&data);
    assert!(c.fallback_changed);
    assert_eq!(
        vp.price().fallback(),
        Some(Fallback::PercentInvalidReference)
    );
    assert!(
        vp.price().price_to_y(-1.0).is_some(),
        "linear mapping still works"
    );
}

#[test]
fn manual_mode_survives_pan_and_auto_restores() {
    let rows: Vec<_> = (0..300)
        .map(|i| {
            let c = 100.0 + (i as f64) * 0.5;
            (c, c + 1.0, c - 1.0, c)
        })
        .collect();
    let data = ohlc(&rows);
    let mut vp = viewport(300.0, 400.0, PriceMode::Linear);
    let _ = vp.reset(&data);
    let _ = vp.zoom_price_axis(&data, 200.0, 2.0);
    assert_eq!(vp.price().range_mode(), RangeMode::Manual);
    let range = vp.price().u_range();
    let _ = vp.pan(&data, 600.0);
    assert_eq!(
        vp.price().u_range(),
        range,
        "manual range kept while panning"
    );
    let _ = vp.pan_price_axis(&data, 40.0);
    assert_eq!(vp.price().range_mode(), RangeMode::Manual);
    let _ = vp.set_price_auto(&data);
    assert_eq!(vp.price().range_mode(), RangeMode::Auto);
    assert_ne!(vp.price().u_range(), range);
    // Mode switch → Auto.
    let _ = vp.zoom_price_axis(&data, 200.0, 2.0);
    let _ = vp.set_price_mode(&data, PriceMode::Log);
    assert_eq!(vp.price().range_mode(), RangeMode::Auto);
}

#[test]
fn price_mode_switch_keeps_time_range() {
    let data = ohlc(&[(100.0, 110.0, 90.0, 105.0); 500]);
    let mut vp = viewport(600.0, 400.0, PriceMode::Linear);
    let _ = vp.reset(&data);
    let _ = vp.pan(&data, 777.0);
    let before = (vp.time().right_edge(), vp.time().spacing());
    for m in [PriceMode::Log, PriceMode::Percent, PriceMode::Linear] {
        let _ = vp.set_price_mode(&data, m);
        assert_eq!((vp.time().right_edge(), vp.time().spacing()), before);
    }
}

#[test]
fn price_scale_validation() {
    let bad = PriceScaleConfig {
        top_margin: 0.6,
        bottom_margin: 0.5,
    };
    assert!(PriceScale::new(bad, PriceMode::Linear, 100.0).is_err());
    assert!(PriceScale::new(PriceScaleConfig::default(), PriceMode::Linear, -1.0).is_err());
    let p = PriceScale::new(PriceScaleConfig::default(), PriceMode::Log, 100.0).unwrap();
    assert_eq!(p.price_to_y(0.0), None, "log of 0 without fallback");
    assert_eq!(p.price_to_y(f64::NAN), None);
}

// ── property tests ───────────────────────────────────────────────────────

/// Strictly increasing bar times with random gaps (1 ms .. ~1 day).
fn times_strategy(len: std::ops::Range<usize>) -> impl Strategy<Value = Vec<i64>> {
    (
        -1_000_000_000_000i64..2_000_000_000_000,
        prop::collection::vec(1i64..90_000_000, len),
    )
        .prop_map(|(start, gaps)| {
            let mut t = start;
            gaps.into_iter()
                .map(|g| {
                    t += g;
                    t
                })
                .collect()
        })
}

/// Log-uniform spacing across the full allowed range.
fn spacing_strategy() -> impl Strategy<Value = f64> {
    (0.01f64.ln()..50f64.ln()).prop_map(f64::exp)
}

/// A scale over `times` with given width/spacing and a right edge placed
/// at fraction `pos` within the pan limits.
fn view(times: &[i64], width: f64, spacing: f64, pos: f64) -> TimeScale {
    let mut ts = scale(width);
    ts.reset(times);
    let _ = ts.zoom(times, width, spacing / ts.spacing());
    let _ = ts.pan(times, 1e12);
    let lo = ts.transform(times).unwrap().right();
    let _ = ts.pan(times, -1e12);
    let hi = ts.transform(times).unwrap().right();
    let target = lo + (hi - lo) * pos;
    let cur = ts.transform(times).unwrap().right();
    let _ = ts.pan(times, (cur - target) * ts.spacing());
    ts
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    #[test]
    fn prop_x_pos_x_round_trip(
        times in times_strategy(1..2000),
        width in 50.0f64..3000.0,
        spacing in spacing_strategy(),
        pos in 0.0f64..1.0,
        xs in prop::collection::vec(-1.0f64..2.0, 1..20),
    ) {
        let ts = view(&times, width, spacing, pos);
        for f in xs {
            let x = f * width;
            let p = ts.x_to_pos(&times, x).unwrap();
            let x2 = ts.pos_to_x(&times, p).unwrap();
            prop_assert!((x2 - x).abs() < 1e-6, "{x} → {p:?} → {x2}");
        }
    }

    #[test]
    fn prop_time_x_time_round_trip(
        times in times_strategy(1..2000),
        width in 50.0f64..3000.0,
        spacing in spacing_strategy(),
        pos in 0.0f64..1.0,
        picks in prop::collection::vec(any::<prop::sample::Index>(), 1..20),
        between in prop::collection::vec(0.0f64..1.0, 1..20),
    ) {
        let ts = view(&times, width, spacing, pos);
        for p in picks {
            let i = p.index(times.len());
            let t = UtcMillis(times[i]);
            for snap in [TimeSnap::AtOrBefore, TimeSnap::AtOrAfter] {
                let x = ts.time_to_x(&times, t, snap).unwrap();
                prop_assert_eq!(ts.x_to_time(&times, x), Some(t));
            }
        }
        let (first, last) = (times[0], *times.last().unwrap());
        for f in between {
            let t = UtcMillis(first + ((last - first) as f64 * f) as i64);
            let before = ts.time_to_x(&times, t, TimeSnap::AtOrBefore)
                .and_then(|x| ts.x_to_time(&times, x)).unwrap();
            let after = ts.time_to_x(&times, t, TimeSnap::AtOrAfter)
                .and_then(|x| ts.x_to_time(&times, x)).unwrap();
            prop_assert!(before <= t && t <= after);
            // No bar strictly between `before` and `t`, or between `t` and `after`.
            prop_assert!(!times.iter().any(|&b| before.0 < b && b <= t.0));
            prop_assert!(!times.iter().any(|&b| t.0 <= b && b < after.0));
        }
    }

    #[test]
    fn prop_zoom_anchor_within_one_device_px(
        times in times_strategy(1..2000),
        width in 200.0f64..3000.0,
        spacing in spacing_strategy(),
        pos in 0.2f64..0.8,
        anchor in prop_oneof![Just(0.25f64), Just(0.5), Just(0.85), 0.0f64..1.0],
        factor in 0.25f64..4.0,
        dpr in 1u32..=3,
    ) {
        let mut ts = view(&times, width, spacing, pos);
        let ax = anchor * width;
        let l = ts.transform(&times).unwrap().x_to_logical(ax);
        let m = ts.zoom(&times, ax, factor);
        let s = ts.spacing();
        prop_assert!((0.01..=50.0).contains(&s));
        if !m.clamped {
            let x = ts.transform(&times).unwrap().logical_to_x(l);
            prop_assert!((x - ax).abs() <= 1.0 / dpr as f64, "{ax} → {x}");
        }
    }

    #[test]
    fn prop_prepend_does_not_move_view(
        times in times_strategy(1..1500),
        older_gaps in prop::collection::vec(1i64..90_000_000, 1..500),
        width in 50.0f64..2000.0,
        spacing in spacing_strategy(),
        pos in 0.0f64..1.0,
    ) {
        let mut cols = flat_columns(times.clone());
        let ts = view(cols.time(), width, spacing, pos);
        let v = ts.visible_bars(cols.time()).unwrap();
        let before: Vec<(i64, f64)> = (v.first..=v.last)
            .map(|i| (cols.time()[i], x_of(&ts, cols.time(), i)))
            .collect();
        let mut t = times[0];
        let mut older: Vec<i64> = older_gaps.iter().map(|g| { t -= g; t }).collect();
        older.reverse();
        let k = older.len();
        cols.prepend(flat_columns(older)).unwrap();
        let v2 = ts.visible_bars(cols.time()).unwrap();
        prop_assert_eq!(v2.last, v.last + k);
        for (j, (tb, xb)) in before.into_iter().enumerate() {
            let i = v.first + k + j;
            prop_assert_eq!(cols.time()[i], tb);
            prop_assert!((x_of(&ts, cols.time(), i) - xb).abs() < 1e-9);
        }
    }

    #[test]
    fn prop_pan_then_reverse_restores(
        times in times_strategy(1..2000),
        width in 50.0f64..3000.0,
        spacing in spacing_strategy(),
        pos in 0.0f64..1.0,
        dx in -5000.0f64..5000.0,
    ) {
        let mut ts = view(&times, width, spacing, pos);
        let before = ts.transform(&times).unwrap();
        let follow = ts.follow_latest();
        let a = ts.pan(&times, dx);
        let b = ts.pan(&times, -dx);
        if !a.clamped && !b.clamped {
            let after = ts.transform(&times).unwrap();
            prop_assert!((after.right() - before.right()).abs() < 1e-9);
            prop_assert_eq!(after.spacing(), before.spacing());
            prop_assert_eq!(ts.follow_latest(), follow);
        }
    }

    #[test]
    fn prop_spacing_and_pan_limits_hold(
        times in times_strategy(1..2000),
        width in 0.0f64..3000.0,
        ops in prop::collection::vec((0.001f64..1000.0, -1.0f64..2.0, -1e6f64..1e6), 1..40),
    ) {
        let mut ts = scale(width);
        ts.reset(&times);
        let n = times.len();
        let k = 2.min(n) as f64;
        for (factor, ax, dx) in ops {
            let _ = ts.zoom(&times, ax * width, factor);
            let _ = ts.pan(&times, dx);
            let s = ts.spacing();
            prop_assert!((0.01..=50.0).contains(&s));
            let r = ts.transform(&times).unwrap().right();
            let (lo, hi) = (k - 1.0, (n as f64 - k) + width / s);
            prop_assert!(r >= lo.min(hi) - 1e-9 && r <= lo.max(hi) + 1e-9, "{r} not in [{lo}, {hi}]");
        }
    }

    #[test]
    fn prop_autoscale_includes_all_four_prices(
        rows in prop::collection::vec((1.0f64..1000.0, 1.0f64..1000.0, 1.0f64..1000.0, 1.0f64..1000.0), 1..600),
        width in 50.0f64..2000.0,
        height in 50.0f64..1500.0,
        dx in -3000.0f64..3000.0,
        mode in prop_oneof![Just(PriceMode::Linear), Just(PriceMode::Log), Just(PriceMode::Percent)],
    ) {
        // Rows are independent random O/H/L/C: many are OHLC-inconsistent (suspect).
        let data = ohlc(&rows);
        let mut vp = viewport(width, height, mode);
        let _ = vp.reset(&data);
        let _ = vp.pan(&data, dx);
        let v = vp.time().visible_bars(data.time()).unwrap();
        for (i, &(o, h, l, c)) in rows.iter().enumerate().take(v.last + 1).skip(v.first) {
            for p in [o, h, l, c] {
                let y = vp.price().price_to_y(p).unwrap();
                prop_assert!(y >= -1e-6 && y <= height + 1e-6, "bar {i} price {p} y {y}");
            }
        }
    }

    #[test]
    fn prop_log_and_percent_round_trip(
        rows in prop::collection::vec((1.0f64..1e5, 1.0f64..1e5, 1.0f64..1e5, 1.0f64..1e5), 1..200),
        prices in prop::collection::vec(1.0f64..1e5, 1..30),
        mode in prop_oneof![Just(PriceMode::Log), Just(PriceMode::Percent), Just(PriceMode::Linear)],
    ) {
        let data = ohlc(&rows);
        let mut vp = viewport(800.0, 600.0, mode);
        let _ = vp.reset(&data);
        prop_assert_eq!(vp.price().effective_mode(), mode);
        for p in prices {
            let y = vp.price().price_to_y(p).unwrap();
            let p2 = vp.price().y_to_price(y).unwrap();
            prop_assert!(((p2 - p) / p).abs() < 1e-9, "{p} → {y} → {p2}");
        }
    }
}

proptest! {
    // Large series at tiny spacing: few cases to keep CI time reasonable.
    #![proptest_config(ProptestConfig::with_cases(12))]

    #[test]
    fn prop_large_series_tiny_spacing(
        times in times_strategy(50_000..100_001),
        width in 300.0f64..3000.0,
        spacing in (0.01f64.ln()..0.5f64.ln()).prop_map(f64::exp),
        pos in 0.0f64..1.0,
        anchors in prop::collection::vec(0.0f64..1.0, 1..8),
        factors in prop::collection::vec(0.5f64..2.0, 1..8),
        dx in -1e5f64..1e5,
    ) {
        let mut ts = view(&times, width, spacing, pos);
        for (a, f) in anchors.iter().zip(factors.iter()) {
            let ax = a * width;
            let l = ts.transform(&times).unwrap().x_to_logical(ax);
            let m = ts.zoom(&times, ax, *f);
            prop_assert!(ts.spacing() >= 0.01 && ts.spacing() <= 50.0);
            if !m.clamped {
                let x = ts.transform(&times).unwrap().logical_to_x(l);
                prop_assert!((x - ax).abs() <= 1.0 / 3.0, "anchor drift {}", (x - ax).abs());
            }
        }
        let _ = ts.pan(&times, dx);
        let n = times.len() as f64;
        let k = 2.0;
        let r = ts.transform(&times).unwrap().right();
        let (lo, hi) = (k - 1.0, (n - k) + width / ts.spacing());
        prop_assert!(r >= lo - 1e-9 && r <= hi + 1e-9);
        let v = ts.visible_bars(&times).unwrap();
        prop_assert!(v.last - v.first + 1 >= 2);
    }
}

#[test]
fn overflowing_time_inputs_leave_a_usable_viewport() {
    let times = [10, 20, 30, 40];
    let cfg = TimeScaleConfig {
        default_spacing: 0.01,
        ..TimeScaleConfig::default()
    };
    assert_eq!(
        TimeScale::new(cfg, HorizontalMode::LogicalBars, f64::MAX),
        Err(TimeScaleError::InvalidWidth)
    );
    let mut scale = TimeScale::new(cfg, HorizontalMode::LogicalBars, 800.).unwrap();
    scale.reset(&times);
    let initial = scale.clone();
    let _ = scale.zoom(&times, f64::MAX, 2.);
    let _ = scale.set_width(&times, f64::MAX);
    assert_eq!(scale, initial);
    assert_eq!(scale.x_to_pos(&times, f64::MAX), None);
    assert!(scale.pan(&times, f64::MAX).clamped);
    assert!(scale.right_edge().unwrap().offset.is_finite());
    scale.scroll_to_latest(&times);
    let _ = scale.zoom(&times, 400., 2.);
    assert_eq!(scale.spacing(), 0.02);
    assert!(
        scale
            .time_to_x(&times, UtcMillis(40), TimeSnap::AtOrBefore)
            .unwrap()
            .is_finite()
    );
}
