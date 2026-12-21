// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Axis tick generation.
//!
//! **Price ticks** sit at absolute multiples of a "nice" step (1, 2, 2.5, 5 ×
//! 10^k, a whole multiple of the display quantum), so they never move relative
//! to prices while panning. A step is kept while its pixel gap stays inside a
//! hysteresis band, so autoscale near a threshold doesn't flap between steps.
//!
//! **Time ticks** are chosen per LOD bucket (O(pixel columns), not O(bars)):
//! the weight of a bucket is the highest calendar unit that changes between the
//! previous bucket's last bar and its own last bar; the exact boundary bar is
//! found by binary search only for candidates. The weight level is picked from
//! zoom alone (average bars per period × spacing), never from the pan offset.

use super::format::{boundary_weight, level_key, weight};
use crate::lod::LodSeries;
use crate::tz::UtcOffsets;

const NICE: [f64; 4] = [1.0, 2.0, 2.5, 5.0];
/// Safety cap on emitted ticks per axis.
pub const MAX_TICKS: usize = 128;

// Largest consecutive integer index representable in f64.
const MAX_INDEX: f64 = (1_u64 << 53) as f64;

fn subnormal_step(multiplier: f64, exponent: i32) -> f64 {
    // Apply the multiplier before rounding a decimal power to a subnormal.
    (multiplier * 10f64.powi(exponent + 308)) * 1e-308
}

fn decade(exponent: i32) -> f64 {
    if exponent < -308 {
        subnormal_step(1.0, exponent)
    } else {
        10f64.powi(exponent)
    }
}

/// Smallest nice step ≥ `raw` that is a whole multiple of `quantum` (> 0).
/// Returns NaN if no such finite step exists.
pub fn nice_step(raw: f64, quantum: f64) -> f64 {
    if !(raw.is_finite() && quantum > 0.0 && quantum.is_finite()) {
        return f64::NAN;
    }
    let raw = raw.max(quantum);
    let first = raw.log10().floor() as i32 - 1;
    for k in first..=308 {
        let p = decade(k);
        for m in NICE {
            let s = if k < -308 {
                subnormal_step(m, k)
            } else {
                m * p
            };
            if !s.is_finite() {
                return f64::NAN;
            }
            if s > 0.0 && s >= raw * (1.0 - 1e-12) {
                let q = s / quantum;
                // At this ratio every representable quotient is already integral.
                if q >= MAX_INDEX || (q - q.round()).abs() <= 1e-9 * q.max(1.0) {
                    return s;
                }
            }
        }
    }
    f64::NAN
}

/// Enumerate at most MAX_TICKS candidates, using integer offsets so iteration
/// always terminates. The caller chooses a step that can advance at this magnitude.
fn multiples(lo: f64, hi: f64, step: f64) -> impl Iterator<Item = f64> {
    let first = (lo / step).ceil();
    let last = (hi / step).floor();
    let count = (last - first + 1.0) as usize;
    (0..count.min(MAX_TICKS))
        .map(move |i| (first + i as f64) * step)
        .filter(move |&v| (lo..=hi).contains(&v))
}

/// Step choice with hysteresis.
#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub struct StepMemory {
    step: Option<f64>,
}

impl StepMemory {
    pub fn reset(&mut self) {
        self.step = None;
    }
    pub fn step(&self) -> Option<f64> {
        self.step
    }
}

/// Tick spacing parameters (CSS px).
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct PriceTickParams {
    pub min_gap: f64,
    /// Keep the previous step while its gap is within `[keep_lo, keep_hi] × min_gap`.
    pub keep_lo: f64,
    pub keep_hi: f64,
}

/// Linear ticks in display units `u` on `[lo, hi]` over `height` px. Appends
/// tick values (ascending) to `out`.
pub fn linear_ticks(
    lo: f64,
    hi: f64,
    height: f64,
    quantum: f64,
    p: &PriceTickParams,
    mem: &mut StepMemory,
    out: &mut Vec<f64>,
) {
    out.clear();
    if !(lo.is_finite()
        && hi.is_finite()
        && hi > lo
        && height.is_finite()
        && height > 0.0
        && quantum.is_finite()
        && quantum > 0.0
        && p.min_gap.is_finite()
        && p.min_gap > 0.0)
    {
        return;
    }
    let span = hi - lo;
    let px_per_u = height / span;
    let min_step = (lo.abs().max(hi.abs()) / (MAX_INDEX / 2.0))
        .max(hi / (MAX_TICKS - 1) as f64 - lo / (MAX_TICKS - 1) as f64);
    let step = match mem.step {
        Some(s)
            if s >= min_step
                && s >= quantum
                && (p.keep_lo * p.min_gap..=p.keep_hi * p.min_gap).contains(&(s * px_per_u)) =>
        {
            s
        }
        _ => {
            let ratio = p.min_gap / height;
            let raw = if span.is_finite() {
                span * ratio
            } else {
                hi * ratio - lo * ratio
            };
            let s = nice_step(raw.max(min_step), quantum);
            mem.step = s.is_finite().then_some(s);
            s
        }
    };
    if step.is_finite() {
        for v in multiples(lo, hi, step) {
            if out.last().is_none_or(|&last| v > last) {
                out.push(v);
            }
        }
    }
}

/// Log-scale ticks between prices `pmin < pmax` (> 0). Within each decade the
/// step is the nice step whose gap at the decade's top is ≥ `min_gap`; ticks are
/// then culled bottom-up so no two are closer than `min_gap` px. `y_of` maps a
/// price to y (CSS px, downward).
pub fn log_ticks(
    pmin: f64,
    pmax: f64,
    height: f64,
    quantum: f64,
    min_gap: f64,
    y_of: impl Fn(f64) -> f64,
    out: &mut Vec<f64>,
) {
    out.clear();
    if !(pmin > 0.0
        && pmax > pmin
        && pmax.is_finite()
        && height.is_finite()
        && height > 0.0
        && quantum.is_finite()
        && quantum > 0.0
        && min_gap.is_finite()
        && min_gap > 0.0)
    {
        return;
    }
    // ln_1p retains the span when ln(pmax) and ln(pmin) round to the same value.
    let relative_span = (pmax - pmin) / pmin;
    let span = if relative_span.is_finite() {
        relative_span.ln_1p()
    } else {
        pmax.ln() - pmin.ln()
    };
    let du = span * (min_gap / height);
    let (d0, d1) = (pmin.log10().floor() as i32, pmax.log10().floor() as i32);
    let stride = ((d1 - d0 + 39) / 40).max(1) as usize;
    let mut last_y = f64::INFINITY;
    let mut add = |v| {
        if out.len() < MAX_TICKS
            && out
                .last()
                .is_none_or(|&last| v > last && (last < quantum || v - last > quantum * 0.5))
        {
            let y = y_of(v);
            if y.is_finite() && last_y - y >= min_gap {
                out.push(v);
                last_y = y;
            }
        }
    };
    for d in (d0..=d1).step_by(stride) {
        let start = decade(d);
        let (a, b) = (start.max(pmin), decade(d + 1).min(pmax));
        if start >= pmin && start <= pmax {
            add(start);
        }
        // Wide zoom ranges use a sampled decade grid. For narrower ranges,
        // enforce both a precision floor and a per-decade candidate budget.
        if stride == 1 {
            let step = nice_step(
                (b * du.exp_m1())
                    .max(b / (MAX_INDEX / 2.0))
                    .max((b - a) / (MAX_TICKS - 1) as f64),
                quantum,
            );
            if step.is_finite() {
                multiples(a, b, step).for_each(&mut add);
            }
        }
    }
    // A very narrow viewport can fall entirely between nice multiples.
    if out.is_empty() {
        let middle = (pmin.sqrt() * pmax.sqrt()).clamp(pmin, pmax);
        if y_of(middle).is_finite() {
            out.push(middle);
        }
    }
}

/// Per-series calendar statistics, computed once at load in O(n).
#[derive(Clone, PartialEq, Debug)]
pub struct TimeStats {
    /// Average bars per boundary of weight ≥ level (index = weight).
    pub bars_per: [f64; weight::COUNT],
    /// Two consecutive bars share a local date somewhere (intraday series).
    pub intraday: bool,
}

impl TimeStats {
    /// `None` if a bar is outside `tz`.
    pub fn compute(times: &[i64], tz: &UtcOffsets) -> Option<Self> {
        let mut counts = [0u64; weight::COUNT];
        let mut intraday = false;
        let mut prev = None;
        for &t in times {
            let c = tz.civil(t)?;
            if let Some(p) = prev {
                let w = boundary_weight(&p, &c);
                counts[usize::from(w)] += 1;
                intraday |= w < weight::DAY;
            }
            prev = Some(c);
        }
        let n = times.len().max(1) as f64;
        let mut bars_per = [f64::INFINITY; weight::COUNT];
        let mut at_or_above = 0u64;
        for w in (1..weight::COUNT).rev() {
            at_or_above += counts[w];
            if at_or_above > 0 {
                bars_per[w] = n / at_or_above as f64;
            }
        }
        Some(TimeStats { bars_per, intraday })
    }

    /// Lowest weight whose boundaries are ≥ `min_gap` px apart on average at
    /// `spacing` px per bar. Depends on zoom only.
    pub fn level(&self, spacing: f64, min_gap: f64) -> u8 {
        (weight::MINUTE1..=weight::YEAR100)
            .find(|&w| {
                let b = self.bars_per[usize::from(w)];
                b.is_finite() && b * spacing >= min_gap
            })
            .unwrap_or(weight::YEAR100)
    }
}

/// A time-tick candidate: the first bar of a boundary of `weight`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct TimeCandidate {
    pub index: usize,
    pub weight: u8,
}

/// Candidates with weight ≥ `level` among bars `range` (bucket grid of
/// `2^shift` bars, with `range.start` on the grid). `uncovered` is set if a bar
/// outside `tz` was met (those boundaries are skipped, never labelled in UTC).
pub fn time_candidates(
    series: &LodSeries,
    tz: &UtcOffsets,
    range: std::ops::Range<usize>,
    shift: u32,
    level: u8,
    out: &mut Vec<TimeCandidate>,
    uncovered: &mut bool,
) {
    out.clear();
    let times = series.columns().time();
    let end = range.end.min(times.len());
    let mut a = range.start.min(end);
    if a >= end {
        return;
    }
    // Previous bucket's last bar: the bar before `a`.
    let mut prev_last = a.checked_sub(1);
    let size = 1usize << shift.min(usize::BITS - 2);
    while a < end {
        let b = ((a / size + 1) * size).min(end); // bucket = [a, b)
        let last = b - 1;
        if let Some(p) = prev_last {
            match (tz.civil(times[p]), tz.civil(times[last])) {
                (Some(cp), Some(cl)) => {
                    let w = boundary_weight(&cp, &cl);
                    if w >= level {
                        // First bar in (p, last] whose key at `w` differs from p's.
                        let key = level_key(&cp, w);
                        let off = times[p + 1..=last].partition_point(|&t| {
                            tz.civil(t).is_some_and(|c| level_key(&c, w) == key)
                        });
                        if out.len() < 4 * MAX_TICKS {
                            out.push(TimeCandidate {
                                index: p + 1 + off,
                                weight: w,
                            });
                        }
                    }
                }
                _ => *uncovered = true,
            }
        }
        prev_last = Some(last);
        a = b;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nice_steps() {
        assert_eq!(nice_step(0.7, 0.01), 1.0);
        assert_eq!(nice_step(1.0, 0.01), 1.0);
        assert_eq!(nice_step(1.01, 0.01), 2.0);
        assert_eq!(nice_step(2.2, 0.01), 2.5);
        assert_eq!(nice_step(3.0, 0.01), 5.0);
        assert_eq!(nice_step(6.0, 0.01), 10.0);
        assert_eq!(nice_step(0.013, 0.01), 0.02);
        // 0.025 isn't a whole number of cents: skip to 0.05.
        assert_eq!(nice_step(0.021, 0.01), 0.05);
        // Never below the quantum.
        assert_eq!(nice_step(0.0001, 0.01), 0.01);
        assert_eq!(nice_step(3.0, 1.0), 5.0);
        assert_eq!(nice_step(2.1, 1.0), 5.0);
    }

    fn params() -> PriceTickParams {
        PriceTickParams {
            min_gap: 30.0,
            keep_lo: 0.8,
            keep_hi: 3.0,
        }
    }

    #[test]
    fn nice_step_bounds_exponents_and_rejects_non_finite_inputs() {
        let tiny = f64::from_bits(1);
        assert!(nice_step(f64::MAX, 1.0).is_nan());
        assert!((nice_step(1e308, tiny) / 1e308 - 1.0).abs() < 1e-12);
        assert_eq!(nice_step(tiny, tiny), tiny);
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert!(nice_step(bad, 1.0).is_nan());
            assert!(nice_step(1.0, bad).is_nan());
        }
    }

    #[test]
    fn extreme_linear_and_log_ticks_advance_at_the_float_integer_limit() {
        let lo = MAX_INDEX;
        let hi = lo + 16.0;
        let mut out = Vec::new();
        for (lo, hi) in [(lo, hi), (-hi, -lo), (-f64::MAX, f64::MAX)] {
            linear_ticks(
                lo,
                hi,
                120.0,
                1.0,
                &params(),
                &mut StepMemory::default(),
                &mut out,
            );
            assert!(!out.is_empty());
            assert!(out.len() <= MAX_TICKS);
            assert!(out.iter().all(|v| (lo..=hi).contains(v)));
            assert!(out.windows(2).all(|pair| pair[0] < pair[1]));
        }
        log_ticks(
            lo,
            hi,
            120.0,
            1.0,
            30.0,
            |v| (hi - v) / (hi - lo) * 120.0,
            &mut out,
        );
        assert!(!out.is_empty());
        assert!(out.iter().all(|v| (lo..=hi).contains(v)));
        assert!(out.windows(2).all(|pair| pair[0] < pair[1]));
    }

    #[test]
    fn narrow_log_view_between_price_multiples_keeps_a_tick() {
        let mut out = Vec::new();
        log_ticks(73.1234, 73.1235, 120.0, 0.01, 30.0, |_| 60.0, &mut out);
        assert_eq!(out.len(), 1);
        assert!((73.1234..=73.1235).contains(&out[0]));
    }

    #[test]
    fn wide_log_ticks_are_finite_and_candidate_work_is_bounded() {
        use std::cell::Cell;
        let lo = f64::from_bits(1);
        let hi = f64::MAX;
        let mut out = Vec::new();
        let calls = Cell::new(0);
        log_ticks(
            lo,
            hi,
            1000.0,
            0.01,
            30.0,
            |v| {
                calls.set(calls.get() + 1);
                (hi.ln() - v.ln()) / (hi.ln() - lo.ln()) * 1000.0
            },
            &mut out,
        );
        assert!(out.len() > 10 && out.len() <= MAX_TICKS);
        assert!(calls.get() <= 41);
        assert!(out.iter().all(|v| (lo..=hi).contains(v)));
        assert!(out.windows(2).all(|pair| pair[0] < pair[1]));
        for (lo, hi, height) in [
            (0.0, 1.0, 10.0),
            (1.0, f64::INFINITY, 10.0),
            (1.0, 2.0, f64::NAN),
        ] {
            log_ticks(lo, hi, height, 0.01, 30.0, |_| unreachable!(), &mut out);
            assert!(out.is_empty());
        }
        log_ticks(1.0, 10.0, 120.0, 0.01, 30.0, |_| f64::INFINITY, &mut out);
        assert!(out.is_empty());
    }

    #[test]
    fn linear_ticks_are_multiples_of_the_step_with_min_gap() {
        let mut mem = StepMemory::default();
        let mut out = Vec::new();
        // 100 → 110 over 300 px: raw step 1.0 → 1.0; ticks 100..=110.
        linear_ticks(100.0, 110.0, 300.0, 0.01, &params(), &mut mem, &mut out);
        assert_eq!(out, (100..=110).map(f64::from).collect::<Vec<_>>());
        // Gap = 30 px.
        assert_eq!(mem.step(), Some(1.0));
    }

    #[test]
    fn hysteresis_keeps_step_inside_band_and_switches_outside() {
        let p = params();
        let mut mem = StepMemory::default();
        let mut out = Vec::new();
        linear_ticks(0.0, 10.0, 300.0, 0.01, &p, &mut mem, &mut out); // step 1 (30 px)
        assert_eq!(mem.step(), Some(1.0));
        // Range 11: fresh choice would be 2 (gap 27 px < 30), kept since 27 ≥ 24.
        linear_ticks(0.0, 11.0, 300.0, 0.01, &p, &mut mem, &mut out);
        assert_eq!(mem.step(), Some(1.0));
        // Range 13: gap 23 px < 24 → re-choose: raw 1.3 → 2.
        linear_ticks(0.0, 13.0, 300.0, 0.01, &p, &mut mem, &mut out);
        assert_eq!(mem.step(), Some(2.0));
        // Back to 10: gap 60 px ≤ 90, kept (no flapping back).
        linear_ticks(0.0, 10.0, 300.0, 0.01, &p, &mut mem, &mut out);
        assert_eq!(mem.step(), Some(2.0));
        // Range 4: gap 150 px > 90 → re-choose: raw 0.4 → 0.5.
        linear_ticks(0.0, 4.0, 300.0, 0.01, &p, &mut mem, &mut out);
        assert_eq!(mem.step(), Some(0.5));
    }

    #[test]
    fn log_ticks_respect_min_gap_and_are_unique() {
        let h = 600.0;
        let (pmin, pmax) = (1.0f64, 10_000.0f64);
        let y = |p: f64| (pmax.ln() - p.ln()) / (pmax.ln() - pmin.ln()) * h;
        let mut out = Vec::new();
        log_ticks(pmin, pmax, h, 0.01, 30.0, y, &mut out);
        assert!(out.len() >= 5, "{out:?}");
        for w in out.windows(2) {
            assert!(w[1] > w[0]);
            assert!(y(w[0]) - y(w[1]) >= 30.0 - 1e-9);
        }
        // Decade boundaries are present (all 1, 10, 100, 1000, 10000 fit: 150 px apart).
        for d in [1.0, 10.0, 100.0, 1000.0, 10_000.0] {
            assert!(
                out.iter().any(|&v| (v - d).abs() < 1e-9),
                "{d} missing in {out:?}"
            );
        }
    }
}
