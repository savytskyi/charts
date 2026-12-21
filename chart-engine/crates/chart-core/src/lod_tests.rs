// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Tests for the LOD pyramid. Expected values come from brute-force scans
//! written here (not `OhlcvColumns::price_extent`) or are computed by hand.
//! Property-test volumes are whole numbers, so sums are exact in any order.

use crate::lod::{BASE_SHIFT, LodBucket, LodSeries};
use crate::price_scale::{PriceMode, PriceScale, PriceScaleConfig};
use crate::series::OhlcvColumns;
use crate::time_scale::{HorizontalMode, TimeScale, TimeScaleConfig};
use crate::viewport::{ViewChange, Viewport};
use proptest::prelude::*;

const M: i64 = 60_000;
const T0: i64 = 1_700_000_000_000;

/// (o, h, l, c, volume); volume NaN = missing.
type Bar = (f64, f64, f64, f64, f64);

fn columns(bars: &[Bar], with_volume: bool, t0: i64) -> OhlcvColumns {
    let t = (0..bars.len()).map(|i| t0 + i as i64 * M).collect();
    let col = |f: fn(&Bar) -> f64| bars.iter().map(f).collect::<Vec<_>>();
    OhlcvColumns::from_columns(
        t,
        col(|b| b.0),
        col(|b| b.1),
        col(|b| b.2),
        col(|b| b.3),
        with_volume.then(|| col(|b| b.4)),
    )
    .unwrap()
}

/// Brute-force (min, max) over all four of O/H/L/C.
fn brute_extent(c: &OhlcvColumns, a: usize, b: usize) -> Option<(f64, f64)> {
    let mut r: Option<(f64, f64)> = None;
    for i in a..b {
        for p in [c.open()[i], c.high()[i], c.low()[i], c.close()[i]] {
            r = Some(match r {
                None => (p, p),
                Some((lo, hi)) => (if p < lo { p } else { lo }, if p > hi { p } else { hi }),
            });
        }
    }
    r
}

/// Brute-force (volume, missing) with the documented semantics.
fn brute_volume(c: &OhlcvColumns, a: usize, b: usize) -> (Option<f64>, u32) {
    let count = (b - a) as u32;
    let Some(v) = c.volume() else {
        return (None, count);
    };
    let present: Vec<f64> = v[a..b].iter().copied().filter(|x| !x.is_nan()).collect();
    let missing = count - present.len() as u32;
    if present.is_empty() {
        (None, missing)
    } else {
        (Some(present.iter().sum()), missing)
    }
}

fn price() -> impl Strategy<Value = f64> {
    prop_oneof![
        4 => -100.0..1000.0f64,
        1 => (-5i32..5).prop_map(f64::from),
    ]
}

fn volume() -> impl Strategy<Value = f64> {
    prop_oneof![4 => (0u32..1_000_000).prop_map(f64::from), 1 => Just(f64::NAN)]
}

/// Independent O/H/L/C: many bars are OHLC-inconsistent (suspect).
fn bar() -> impl Strategy<Value = Bar> {
    (price(), price(), price(), price(), volume())
}

fn series(max: usize) -> impl Strategy<Value = (Vec<Bar>, bool)> {
    (prop::collection::vec(bar(), 0..max), any::<bool>())
}

fn assert_partition(lod: &LodSeries, a: usize, b: usize, shift: u32, out: &[LodBucket]) {
    let c = lod.columns();
    let size = 1usize << shift;
    if a >= b {
        assert!(out.is_empty());
        return;
    }
    assert_eq!(out.first().unwrap().first, a);
    assert_eq!(out.last().unwrap().last, b - 1);
    for (k, bk) in out.iter().enumerate() {
        assert!(bk.first <= bk.last);
        if k > 0 {
            assert_eq!(bk.first, out[k - 1].last + 1, "gap/overlap at bucket {k}");
            assert_eq!(bk.first % size, 0, "inner bucket start off-grid");
        }
        if k + 1 < out.len() {
            assert_eq!((bk.last + 1) % size, 0, "inner bucket end off-grid");
        }
        assert!(bk.last - bk.first < size);
        let (lo, hi) = brute_extent(c, bk.first, bk.last + 1).unwrap();
        assert_eq!((bk.min, bk.max), (lo, hi), "bucket {k}");
        assert_eq!(bk.open, c.open()[bk.first]);
        assert_eq!(bk.close, c.close()[bk.last]);
        let (vol, missing) = brute_volume(c, bk.first, bk.last + 1);
        assert_eq!(bk.volume, vol, "bucket {k} volume");
        assert_eq!(bk.volume_missing, missing);
    }
    // True high/low of the whole range survive bucketing.
    let (lo, hi) = brute_extent(c, a, b).unwrap();
    let bmin = out.iter().map(|b| b.min).fold(f64::INFINITY, f64::min);
    let bmax = out.iter().map(|b| b.max).fold(f64::NEG_INFINITY, f64::max);
    assert_eq!((bmin, bmax), (lo, hi));
}

// ── fixed cases (hand-computed) ─────────────────────────────────────────

#[test]
fn extent_includes_suspect_bars_all_four_values() {
    // Bar 1: close above high; bar 2: open below low; bar 3: high < low.
    let bars = [
        (10.0, 11.0, 9.0, 10.5, 1.0),
        (10.0, 10.2, 9.8, 12.0, 1.0),
        (7.0, 10.0, 9.5, 9.6, 1.0),
        (9.0, 8.0, 8.5, 8.2, 1.0),
    ];
    let lod = LodSeries::new(columns(&bars, true, T0));
    let e = lod.price_extent(0..4).unwrap();
    assert_eq!((e.min, e.max), (7.0, 12.0));
    let e = lod.price_extent(3..4).unwrap();
    assert_eq!((e.min, e.max), (8.0, 9.0));
    assert_eq!(lod.price_extent(2..2), None);
    assert_eq!(lod.price_extent(9..20), None);
}

#[test]
fn bucket_partition_example() {
    // 20 bars; bar i: o = c = i, h = i + 0.5, l = i − 0.5, volume i
    // (bar 5 missing volume).
    let bars: Vec<Bar> = (0..20)
        .map(|i| {
            let p = f64::from(i);
            let v = if i == 5 { f64::NAN } else { p };
            (p, p + 0.5, p - 0.5, p, v)
        })
        .collect();
    let lod = LodSeries::new(columns(&bars, true, T0));

    // 5 bars per px → 8-bar buckets: [3,8) [8,16) [16,18).
    let b: Vec<_> = lod.buckets(3..18, 0.2).collect();
    let spans: Vec<_> = b.iter().map(|b| (b.first, b.last)).collect();
    assert_eq!(spans, [(3, 7), (8, 15), (16, 17)]);
    // [3,8): open 3, close 7, low 2.5, high 7.5, volume 3+4+6+7 = 20, 1 missing.
    assert_eq!(
        b[0],
        LodBucket {
            first: 3,
            last: 7,
            open: 3.0,
            close: 7.0,
            min: 2.5,
            max: 7.5,
            volume: Some(20.0),
            volume_missing: 1,
        }
    );
    // [8,16): volume 8+…+15 = 92.
    assert_eq!((b[1].min, b[1].max, b[1].volume), (7.5, 15.5, Some(92.0)));
    assert_eq!(b[2].volume, Some(33.0));

    // 4 bars per px → 4-bar buckets (below the stored base level).
    let spans: Vec<_> = lod
        .buckets(3..18, 0.25)
        .map(|b| (b.first, b.last))
        .collect();
    assert_eq!(spans, [(3, 3), (4, 7), (8, 11), (12, 15), (16, 17)]);

    // ≥ 1 px per bar → one bucket per bar.
    assert_eq!(lod.buckets(0..20, 6.0).len(), 20);

    // Only bar 5 → volume None, 1 missing.
    let only5 = lod.buckets(5..6, 1.0).next().unwrap();
    assert_eq!((only5.volume, only5.volume_missing), (None, 1));
}

#[test]
fn no_volume_column_reports_all_missing() {
    let bars = [(1.0, 2.0, 0.5, 1.5, 7.0); 10];
    let lod = LodSeries::new(columns(&bars, false, T0));
    let b: Vec<_> = lod.buckets(0..10, 0.1).collect();
    assert_eq!(b.len(), 1);
    assert_eq!((b[0].volume, b[0].volume_missing), (None, 10));
}

#[test]
fn bucket_shift_is_smallest_power_of_two_at_least_bars_per_px() {
    assert_eq!(LodSeries::bucket_shift(6.0), 0);
    assert_eq!(LodSeries::bucket_shift(1.0), 0);
    assert_eq!(LodSeries::bucket_shift(0.5), 1);
    assert_eq!(LodSeries::bucket_shift(0.4), 2); // 2.5 bars/px → 4
    assert_eq!(LodSeries::bucket_shift(0.125), 3);
    assert_eq!(LodSeries::bucket_shift(0.01), 7); // 100 → 128
    assert_eq!(LodSeries::bucket_shift(1920.0 / 1e6), 10); // 520.8 → 1024
    let coarsest = LodSeries::bucket_shift(0.0);
    assert!(coarsest >= 30);
    assert_eq!(LodSeries::bucket_shift(f64::NAN), coarsest);
    assert_eq!(LodSeries::bucket_shift(-1.0), coarsest);
    assert_eq!(LodSeries::bucket_shift(f64::INFINITY), coarsest);
}

#[test]
fn levels_and_memory() {
    assert_eq!(LodSeries::default().level_count(), 0);
    let lod = LodSeries::new(columns(&[(1.0, 1.0, 1.0, 1.0, 1.0); 8], true, T0));
    assert_eq!(lod.level_count(), 1);
    // 1000 bars: 125, 63, 32, 16, 8, 4, 2, 1 nodes = 251 nodes × 28 B.
    let lod = LodSeries::new(columns(&[(1.0, 1.0, 1.0, 1.0, 1.0); 1000], true, T0));
    assert_eq!(lod.level_count(), 8);
    assert_eq!(lod.memory().used, 251 * 28);
    let lod = LodSeries::new(columns(&[(1.0, 1.0, 1.0, 1.0, 1.0); 1000], false, T0));
    assert_eq!(lod.memory().used, 251 * 16);
}

#[test]
fn coarse_shift_clamps_to_top_level() {
    let bars = [(1.0, 2.0, 0.5, 1.5, 1.0); 100];
    let lod = LodSeries::new(columns(&bars, true, T0));
    let b: Vec<_> = lod.buckets_with_shift(0..100, 40).collect();
    assert_eq!(b.len(), 1);
    assert_eq!((b[0].first, b[0].last, b[0].volume), (0, 99, Some(100.0)));
}

#[test]
fn volume_column_appearing_on_push_rebuilds() {
    let bars = [(1.0, 2.0, 0.5, 1.5, f64::NAN); 20];
    let mut lod = LodSeries::new(columns(&bars, false, T0));
    assert!(lod.columns().volume().is_none());
    lod.push(T0 + 20 * M, 1.0, 1.0, 1.0, 1.0, 5.0).unwrap();
    assert!(lod.same_pyramid(&LodSeries::new(lod.columns().clone())));
    let b: Vec<_> = lod.buckets(0..21, 0.01).collect();
    assert_eq!((b[0].volume, b[0].volume_missing), (Some(5.0), 20));
}

#[test]
fn rejected_mutations_leave_series_unchanged() {
    let bars = [(1.0, 2.0, 0.5, 1.5, 1.0); 10];
    let mut lod = LodSeries::new(columns(&bars, true, T0));
    let before = lod.clone();
    assert!(lod.push(T0, 1.0, 1.0, 1.0, 1.0, 1.0).is_err());
    assert!(lod.update_last(f64::NAN, 1.0, 1.0, 1.0, 1.0).is_err());
    assert!(lod.prepend(columns(&bars, true, T0)).is_err());
    assert_eq!(lod, before);
    assert!(
        LodSeries::default()
            .update_last(1.0, 1.0, 1.0, 1.0, 1.0)
            .is_err()
    );
}

// ── properties ──────────────────────────────────────────────────────────

#[derive(Clone, Debug)]
enum Op {
    Push(Bar),
    Update(Bar),
    Prepend(Vec<Bar>, bool),
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        6 => bar().prop_map(Op::Push),
        3 => bar().prop_map(Op::Update),
        1 => (prop::collection::vec(bar(), 0..40), any::<bool>())
            .prop_map(|(b, v)| Op::Prepend(b, v)),
    ]
}

fn viewport(data: &OhlcvColumns, w: f64, min_spacing: f64) -> Viewport {
    let cfg = TimeScaleConfig {
        min_spacing,
        ..TimeScaleConfig::default()
    };
    let mut vp = Viewport::new(
        TimeScale::new(cfg, HorizontalMode::LogicalBars, w).unwrap(),
        PriceScale::new(PriceScaleConfig::default(), PriceMode::Linear, 400.0).unwrap(),
    );
    let _ = vp.reset(data);
    vp
}

#[derive(Clone, Debug)]
enum ViewOp {
    Pan(f64),
    Zoom(f64, f64),
    Mode(u8),
    FitAll,
    Auto,
    AxisZoom(f64),
}

fn view_op() -> impl Strategy<Value = ViewOp> {
    prop_oneof![
        (-2000.0..2000.0f64).prop_map(ViewOp::Pan),
        (0.0..800.0f64, 0.05..20.0f64).prop_map(|(x, f)| ViewOp::Zoom(x, f)),
        (0u8..3).prop_map(ViewOp::Mode),
        Just(ViewOp::FitAll),
        Just(ViewOp::Auto),
        (0.2..5.0f64).prop_map(ViewOp::AxisZoom),
    ]
}

fn apply_view<D: crate::viewport::ViewportData>(
    vp: &mut Viewport,
    d: &D,
    op: &ViewOp,
) -> ViewChange {
    match *op {
        ViewOp::Pan(dx) => vp.pan(d, dx),
        ViewOp::Zoom(x, f) => vp.zoom(d, x, f),
        ViewOp::Mode(m) => vp.set_price_mode(
            d,
            [PriceMode::Linear, PriceMode::Log, PriceMode::Percent][m as usize],
        ),
        ViewOp::FitAll => vp.fit_all(d),
        ViewOp::Auto => vp.set_price_auto(d),
        ViewOp::AxisZoom(f) => vp.zoom_price_axis(d, 200.0, f),
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    #[test]
    fn extent_matches_brute_force((bars, vol) in series(600), a in 0usize..700, len in 0usize..700) {
        let lod = LodSeries::new(columns(&bars, vol, T0));
        let b = a.saturating_add(len);
        let end = b.min(bars.len());
        let start = a.min(end);
        let got = lod.price_extent(a..b).map(|e| (e.min, e.max));
        prop_assert_eq!(got, brute_extent(lod.columns(), start, end));
    }

    #[test]
    fn buckets_partition_range_and_keep_true_extremes(
        (bars, vol) in series(600),
        a in 0usize..650,
        len in 0usize..650,
        spacing in prop_oneof![0.001..1.5f64, Just(1.0), Just(0.125), Just(0.0625)],
    ) {
        let lod = LodSeries::new(columns(&bars, vol, T0));
        let end = a.saturating_add(len).min(bars.len());
        let start = a.min(end);
        let it = lod.buckets(a..a + len, spacing);
        let shift = it.bucket_size().trailing_zeros();
        let hint = it.len();
        let out: Vec<_> = it.collect();
        prop_assert_eq!(hint, out.len());
        assert_partition(&lod, start, end, shift, &out);
        // ≈ one bucket per pixel column or coarser.
        if lod.level_count() > 0 && shift < BASE_SHIFT + lod.level_count() as u32 - 1 {
            let px = (end - start) as f64 * spacing;
            prop_assert!(out.len() <= px.ceil() as usize + 2, "{} buckets for {px} px", out.len());
        }
    }

    #[test]
    fn every_shift_partitions_correctly((bars, vol) in series(300), a in 0usize..300, len in 0usize..300, shift in 0u32..12) {
        let lod = LodSeries::new(columns(&bars, vol, T0));
        let end = a.saturating_add(len).min(bars.len());
        let start = a.min(end);
        let it = lod.buckets_with_shift(a..a + len, shift);
        let eff = it.bucket_size().trailing_zeros();
        prop_assert!(eff <= shift.max(BASE_SHIFT));
        let out: Vec<_> = it.collect();
        assert_partition(&lod, start, end, eff, &out);
    }

    #[test]
    fn incremental_updates_match_rebuild(
        (bars, vol) in series(200),
        ops in prop::collection::vec(op(), 0..80),
    ) {
        let mut lod = LodSeries::new(columns(&bars, vol, T0));
        for op in &ops {
            let r = match op {
                Op::Push(b) => {
                    let t = lod.columns().time().last().map_or(T0, |t| t + M);
                    lod.push(t, b.0, b.1, b.2, b.3, b.4)
                }
                Op::Update(b) => lod.update_last(b.0, b.1, b.2, b.3, b.4),
                Op::Prepend(older, v) => {
                    let first = lod.columns().time().first().copied().unwrap_or(T0);
                    let t0 = first - older.len() as i64 * M;
                    lod.prepend(columns(older, *v, t0))
                }
            };
            prop_assert!(r.is_ok() || (matches!(op, Op::Update(_)) && lod.is_empty()));
            prop_assert!(lod.same_pyramid(&LodSeries::new(lod.columns().clone())));
        }
    }

    #[test]
    fn autoscale_identical_through_lod_and_plain_scan(
        (bars, vol) in series(600),
        w in 50.0..1500.0f64,
        min_spacing in prop_oneof![Just(0.01), Just(0.0005)],
        ops in prop::collection::vec(view_op(), 1..30),
    ) {
        let cols = columns(&bars, vol, T0);
        let lod = LodSeries::new(cols.clone());
        let mut a = viewport(&cols, w, min_spacing);
        let mut b = viewport(&cols, w, min_spacing);
        let _ = b.reset(&lod);
        prop_assert_eq!(&a, &b);
        for op in &ops {
            let ca = apply_view(&mut a, &cols, op);
            let cb = apply_view(&mut b, &lod, op);
            prop_assert_eq!(ca, cb);
            prop_assert_eq!(a.price().u_range(), b.price().u_range());
            prop_assert_eq!(a.price().fallback(), b.price().fallback());
            prop_assert_eq!(a.price().reference(), b.price().reference());
            prop_assert_eq!(&a, &b);
        }
    }
}
