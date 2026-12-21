// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Columnar (struct-of-arrays) series that the chart reads.
//!
//! STABLE CONTRACT (ADR-001). Invariants are checked once on construction/mutation
//! (O(n) on load, O(1) on push/update), never per frame.
//!
//! OHLC consistency is **not** enforced: vendors ship bars with `high < close`
//! etc., and those are kept unmodified (flagged SUSPECT in `domain`). Every
//! extent computation (autoscale, LOD) must therefore use [`OhlcvColumns::bar_low`]
//! / [`OhlcvColumns::bar_high`], which take min/max over all four of O/H/L/C,
//! so a suspect bar can never escape the visible price range.

use std::fmt;
use std::ops::Range;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum ColumnsError {
    LengthMismatch {
        column: &'static str,
        expected: usize,
        found: usize,
    },
    /// `time[index]` is not strictly greater (OHLCV) / not ≥ (points) than the previous time.
    NotIncreasing {
        index: usize,
    },
    NonFinite {
        column: &'static str,
        index: usize,
    },
    /// Volume is negative or infinite. NaN is allowed and means "missing".
    InvalidVolume {
        index: usize,
    },
    /// Operation needs at least one bar.
    Empty,
    /// Session `open >= close`.
    EmptySession {
        index: usize,
    },
    /// Session overlaps or precedes the previous one.
    SessionOverlap {
        index: usize,
    },
}

impl fmt::Display for ColumnsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ColumnsError::LengthMismatch {
                column,
                expected,
                found,
            } => write!(f, "column {column} has {found} values, expected {expected}"),
            ColumnsError::NotIncreasing { index } => {
                write!(f, "time at index {index} is out of order")
            }
            ColumnsError::NonFinite { column, index } => {
                write!(f, "non-finite {column} at index {index}")
            }
            ColumnsError::InvalidVolume { index } => write!(f, "invalid volume at index {index}"),
            ColumnsError::Empty => f.write_str("series is empty"),
            ColumnsError::EmptySession { index } => {
                write!(f, "session {index} has open >= close")
            }
            ColumnsError::SessionOverlap { index } => {
                write!(f, "session {index} overlaps the previous session")
            }
        }
    }
}

impl std::error::Error for ColumnsError {}

fn check_len(column: &'static str, expected: usize, found: usize) -> Result<(), ColumnsError> {
    if expected == found {
        Ok(())
    } else {
        Err(ColumnsError::LengthMismatch {
            column,
            expected,
            found,
        })
    }
}

fn check_finite(column: &'static str, index: usize, v: f64) -> Result<(), ColumnsError> {
    if v.is_finite() {
        Ok(())
    } else {
        Err(ColumnsError::NonFinite { column, index })
    }
}

fn check_volume(index: usize, v: f64) -> Result<(), ColumnsError> {
    if v.is_nan() || (v.is_finite() && v >= 0.0) {
        Ok(())
    } else {
        Err(ColumnsError::InvalidVolume { index })
    }
}

fn check_prices(index: usize, o: f64, h: f64, l: f64, c: f64) -> Result<(), ColumnsError> {
    check_finite("open", index, o)?;
    check_finite("high", index, h)?;
    check_finite("low", index, l)?;
    check_finite("close", index, c)
}

/// Inclusive price extent of a set of bars.
#[derive(Copy, Clone, PartialEq, Debug)]
pub struct PriceExtent {
    pub min: f64,
    pub max: f64,
}

/// OHLCV bars as parallel columns.
///
/// - `time`: bar start, UTC milliseconds, strictly increasing.
/// - prices: finite f64 (negative allowed; OHLC consistency not required).
/// - `volume`: whole column absent, or per-bar NaN = missing; otherwise finite ≥ 0.
#[derive(Clone, PartialEq, Debug, Default)]
pub struct OhlcvColumns {
    time: Vec<i64>,
    open: Vec<f64>,
    high: Vec<f64>,
    low: Vec<f64>,
    close: Vec<f64>,
    volume: Option<Vec<f64>>,
}

impl OhlcvColumns {
    pub(crate) fn heap_bytes(&self) -> usize {
        crate::reserved(&self.time)
            + crate::reserved(&self.open)
            + crate::reserved(&self.high)
            + crate::reserved(&self.low)
            + crate::reserved(&self.close)
            + self.volume.as_ref().map_or(0, crate::reserved)
    }

    pub fn with_capacity(n: usize) -> Self {
        OhlcvColumns {
            time: Vec::with_capacity(n),
            open: Vec::with_capacity(n),
            high: Vec::with_capacity(n),
            low: Vec::with_capacity(n),
            close: Vec::with_capacity(n),
            volume: None,
        }
    }

    pub fn from_columns(
        time: Vec<i64>,
        open: Vec<f64>,
        high: Vec<f64>,
        low: Vec<f64>,
        close: Vec<f64>,
        volume: Option<Vec<f64>>,
    ) -> Result<Self, ColumnsError> {
        let n = time.len();
        check_len("open", n, open.len())?;
        check_len("high", n, high.len())?;
        check_len("low", n, low.len())?;
        check_len("close", n, close.len())?;
        if let Some(v) = &volume {
            check_len("volume", n, v.len())?;
        }
        for i in 0..n {
            if i > 0 && time[i] <= time[i - 1] {
                return Err(ColumnsError::NotIncreasing { index: i });
            }
            check_prices(i, open[i], high[i], low[i], close[i])?;
            if let Some(v) = &volume {
                check_volume(i, v[i])?;
            }
        }
        Ok(OhlcvColumns {
            time,
            open,
            high,
            low,
            close,
            volume,
        })
    }

    /// Appends a bar; `time` must be after the last bar. `volume` NaN = missing.
    /// If no volume column exists and `volume` is a number, the column is created
    /// with NaN for earlier bars.
    pub fn push(
        &mut self,
        time: i64,
        open: f64,
        high: f64,
        low: f64,
        close: f64,
        volume: f64,
    ) -> Result<(), ColumnsError> {
        let index = self.len();
        if self.time.last().is_some_and(|&last| time <= last) {
            return Err(ColumnsError::NotIncreasing { index });
        }
        check_prices(index, open, high, low, close)?;
        check_volume(index, volume)?;
        self.time.push(time);
        self.open.push(open);
        self.high.push(high);
        self.low.push(low);
        self.close.push(close);
        self.push_volume(index, volume);
        Ok(())
    }

    fn push_volume(&mut self, index: usize, volume: f64) {
        match &mut self.volume {
            Some(v) => v.push(volume),
            None if !volume.is_nan() => {
                let mut v = vec![f64::NAN; index];
                v.push(volume);
                self.volume = Some(v);
            }
            None => {}
        }
    }

    /// Replaces the last bar's values in place (live bar update). Time is unchanged.
    pub fn update_last(
        &mut self,
        open: f64,
        high: f64,
        low: f64,
        close: f64,
        volume: f64,
    ) -> Result<(), ColumnsError> {
        let index = self.len().checked_sub(1).ok_or(ColumnsError::Empty)?;
        check_prices(index, open, high, low, close)?;
        check_volume(index, volume)?;
        self.open[index] = open;
        self.high[index] = high;
        self.low[index] = low;
        self.close[index] = close;
        match &mut self.volume {
            Some(v) => v[index] = volume,
            None if !volume.is_nan() => {
                let mut v = vec![f64::NAN; index];
                v.push(volume);
                self.volume = Some(v);
            }
            None => {}
        }
        Ok(())
    }

    /// Inserts older history before the first bar. Every `older` time must be
    /// before the current first bar. Indices shift: anchor viewports on time.
    pub fn prepend(&mut self, older: OhlcvColumns) -> Result<(), ColumnsError> {
        if let (Some(&older_last), Some(&first)) = (older.time.last(), self.time.first())
            && older_last >= first
        {
            return Err(ColumnsError::NotIncreasing { index: older.len() });
        }
        let (n_old, n_new) = (older.len(), self.len());
        let volume = match (older.volume, self.volume.take()) {
            (None, None) => None,
            (a, b) => {
                let mut v = a.unwrap_or_else(|| vec![f64::NAN; n_old]);
                v.extend(b.unwrap_or_else(|| vec![f64::NAN; n_new]));
                Some(v)
            }
        };
        fn join<T>(mut a: Vec<T>, b: &mut Vec<T>) {
            a.append(b);
            std::mem::swap(&mut a, b);
        }
        join(older.time, &mut self.time);
        join(older.open, &mut self.open);
        join(older.high, &mut self.high);
        join(older.low, &mut self.low);
        join(older.close, &mut self.close);
        self.volume = volume;
        Ok(())
    }

    pub fn len(&self) -> usize {
        self.time.len()
    }

    pub fn is_empty(&self) -> bool {
        self.time.is_empty()
    }

    pub fn time(&self) -> &[i64] {
        &self.time
    }
    pub fn open(&self) -> &[f64] {
        &self.open
    }
    pub fn high(&self) -> &[f64] {
        &self.high
    }
    pub fn low(&self) -> &[f64] {
        &self.low
    }
    pub fn close(&self) -> &[f64] {
        &self.close
    }
    /// `None` when no bar has volume; otherwise NaN marks per-bar missing volume.
    pub fn volume(&self) -> Option<&[f64]> {
        self.volume.as_deref()
    }

    /// Lowest of O/H/L/C for bar `i` (robust to SUSPECT bars). `None` if out of range.
    pub fn bar_low(&self, i: usize) -> Option<f64> {
        Some(
            self.open
                .get(i)?
                .min(self.high[i])
                .min(self.low[i])
                .min(self.close[i]),
        )
    }

    /// Highest of O/H/L/C for bar `i` (robust to SUSPECT bars). `None` if out of range.
    pub fn bar_high(&self, i: usize) -> Option<f64> {
        Some(
            self.open
                .get(i)?
                .max(self.high[i])
                .max(self.low[i])
                .max(self.close[i]),
        )
    }

    /// Price extent over bars in `range` (clamped to the series), using
    /// `bar_low`/`bar_high`. `None` for an empty range. Linear scan: the reference
    /// for future LOD/autoscale implementations, which must agree with it.
    pub fn price_extent(&self, range: Range<usize>) -> Option<PriceExtent> {
        let end = range.end.min(self.len());
        let start = range.start.min(end);
        (start..end).fold(None, |acc, i| {
            let (lo, hi) = (self.bar_low(i)?, self.bar_high(i)?);
            Some(match acc {
                None => PriceExtent { min: lo, max: hi },
                Some(e) => PriceExtent {
                    min: e.min.min(lo),
                    max: e.max.max(hi),
                },
            })
        })
    }
}

/// Scalar points already resolved to their chart time (e.g. availability time
/// for fundamentals). Time non-decreasing (two releases may share an instant);
/// values finite.
#[derive(Clone, PartialEq, Debug, Default)]
pub struct PointColumns {
    time: Vec<i64>,
    value: Vec<f64>,
}

impl PointColumns {
    pub(crate) fn values_mut(&mut self) -> &mut [f64] {
        &mut self.value
    }
    pub fn from_columns(time: Vec<i64>, value: Vec<f64>) -> Result<Self, ColumnsError> {
        check_len("value", time.len(), value.len())?;
        for i in 0..time.len() {
            if i > 0 && time[i] < time[i - 1] {
                return Err(ColumnsError::NotIncreasing { index: i });
            }
            check_finite("value", i, value[i])?;
        }
        Ok(PointColumns { time, value })
    }

    pub fn push(&mut self, time: i64, value: f64) -> Result<(), ColumnsError> {
        let index = self.len();
        if self.time.last().is_some_and(|&last| time < last) {
            return Err(ColumnsError::NotIncreasing { index });
        }
        check_finite("value", index, value)?;
        self.time.push(time);
        self.value.push(value);
        Ok(())
    }

    pub fn len(&self) -> usize {
        self.time.len()
    }
    pub fn is_empty(&self) -> bool {
        self.time.is_empty()
    }
    pub fn time(&self) -> &[i64] {
        &self.time
    }
    pub fn value(&self) -> &[f64] {
        &self.value
    }
}

/// Trading sessions as `[open, close)` UTC-ms pairs, increasing and non-overlapping.
/// Used for session compression of the time axis (later task).
#[derive(Clone, PartialEq, Eq, Debug, Default)]
pub struct SessionColumns {
    open: Vec<i64>,
    close: Vec<i64>,
}

impl SessionColumns {
    pub fn from_columns(open: Vec<i64>, close: Vec<i64>) -> Result<Self, ColumnsError> {
        check_len("close", open.len(), close.len())?;
        for i in 0..open.len() {
            if open[i] >= close[i] {
                return Err(ColumnsError::EmptySession { index: i });
            }
            if i > 0 && open[i] < close[i - 1] {
                return Err(ColumnsError::SessionOverlap { index: i });
            }
        }
        Ok(SessionColumns { open, close })
    }

    pub fn len(&self) -> usize {
        self.open.len()
    }
    pub fn is_empty(&self) -> bool {
        self.open.is_empty()
    }
    pub fn open(&self) -> &[i64] {
        &self.open
    }
    pub fn close(&self) -> &[i64] {
        &self.close
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cols(n: usize) -> OhlcvColumns {
        let t: Vec<i64> = (0..n as i64).map(|i| i * 60_000).collect();
        let p: Vec<f64> = (0..n).map(|i| 100.0 + i as f64).collect();
        OhlcvColumns::from_columns(
            t,
            p.clone(),
            p.iter().map(|x| x + 1.0).collect(),
            p.iter().map(|x| x - 1.0).collect(),
            p,
            None,
        )
        .unwrap()
    }

    #[test]
    fn from_columns_rejects_length_mismatch() {
        let e = OhlcvColumns::from_columns(
            vec![1, 2],
            vec![1.0, 1.0],
            vec![1.0],
            vec![1.0, 1.0],
            vec![1.0, 1.0],
            None,
        );
        assert_eq!(
            e,
            Err(ColumnsError::LengthMismatch {
                column: "high",
                expected: 2,
                found: 1
            })
        );
        let e = OhlcvColumns::from_columns(
            vec![1],
            vec![1.0],
            vec![1.0],
            vec![1.0],
            vec![1.0],
            Some(vec![]),
        );
        assert!(matches!(
            e,
            Err(ColumnsError::LengthMismatch {
                column: "volume",
                ..
            })
        ));
    }

    #[test]
    fn from_columns_rejects_duplicate_and_unsorted_time() {
        let one = || vec![1.0; 3];
        assert_eq!(
            OhlcvColumns::from_columns(vec![1, 2, 2], one(), one(), one(), one(), None),
            Err(ColumnsError::NotIncreasing { index: 2 })
        );
        assert_eq!(
            OhlcvColumns::from_columns(vec![1, 3, 2], one(), one(), one(), one(), None),
            Err(ColumnsError::NotIncreasing { index: 2 })
        );
    }

    #[test]
    fn from_columns_rejects_non_finite_and_bad_volume() {
        let one = || vec![1.0; 2];
        assert_eq!(
            OhlcvColumns::from_columns(vec![1, 2], one(), vec![1.0, f64::NAN], one(), one(), None),
            Err(ColumnsError::NonFinite {
                column: "high",
                index: 1
            })
        );
        assert_eq!(
            OhlcvColumns::from_columns(
                vec![1, 2],
                vec![f64::INFINITY, 1.0],
                one(),
                one(),
                one(),
                None
            ),
            Err(ColumnsError::NonFinite {
                column: "open",
                index: 0
            })
        );
        for bad in [-1.0, f64::INFINITY] {
            assert_eq!(
                OhlcvColumns::from_columns(
                    vec![1, 2],
                    one(),
                    one(),
                    one(),
                    one(),
                    Some(vec![1.0, bad])
                ),
                Err(ColumnsError::InvalidVolume { index: 1 })
            );
        }
        // NaN volume = missing: allowed.
        assert!(
            OhlcvColumns::from_columns(
                vec![1, 2],
                one(),
                one(),
                one(),
                one(),
                Some(vec![f64::NAN, 5.0])
            )
            .is_ok()
        );
    }

    #[test]
    fn negative_prices_and_suspect_ohlc_are_accepted() {
        // WTI May-2020 style negative prices; high < close (vendor inconsistency).
        let c = OhlcvColumns::from_columns(
            vec![0, 1],
            vec![-10.0, 5.0],
            vec![1.0, 4.0],
            vec![-40.0, 3.0],
            vec![-37.6, 6.0],
            None,
        );
        assert!(c.is_ok());
    }

    #[test]
    fn extent_uses_all_four_prices_so_suspect_bars_stay_visible() {
        // Bar 1 is suspect: close 130 > high 110, and open 80 < low 90.
        // An H/L-only extent would be [90, 110] and clip both the close and the open.
        let c = OhlcvColumns::from_columns(
            vec![0, 60_000, 120_000],
            vec![100.0, 80.0, 100.0],
            vec![101.0, 110.0, 101.0],
            vec![99.0, 90.0, 99.0],
            vec![100.0, 130.0, 100.0],
            None,
        )
        .unwrap();
        assert_eq!(c.bar_low(1), Some(80.0));
        assert_eq!(c.bar_high(1), Some(130.0));
        assert_eq!(
            c.price_extent(1..2),
            Some(PriceExtent {
                min: 80.0,
                max: 130.0
            })
        );
        assert_eq!(
            c.price_extent(0..3),
            Some(PriceExtent {
                min: 80.0,
                max: 130.0
            })
        );
        // high < low on its own is also covered.
        let c = OhlcvColumns::from_columns(
            vec![0],
            vec![100.0],
            vec![95.0],
            vec![105.0],
            vec![100.0],
            None,
        )
        .unwrap();
        assert_eq!(
            c.price_extent(0..1),
            Some(PriceExtent {
                min: 95.0,
                max: 105.0
            })
        );
    }

    #[test]
    fn extent_range_is_clamped_and_empty_is_none() {
        let c = cols(3);
        assert_eq!(c.price_extent(0..0), None);
        assert_eq!(c.price_extent(5..9), None);
        assert_eq!(
            c.price_extent(1..100),
            Some(PriceExtent {
                min: 100.0,
                max: 103.0
            })
        );
        assert_eq!(c.bar_low(3), None);
        assert_eq!(OhlcvColumns::default().price_extent(0..10), None);
    }

    #[test]
    fn push_appends_and_rejects_out_of_order() {
        let mut c = OhlcvColumns::with_capacity(4);
        c.push(10, 1.0, 2.0, 0.5, 1.5, f64::NAN).unwrap();
        assert_eq!(c.volume(), None);
        c.push(20, 1.0, 2.0, 0.5, 1.5, 100.0).unwrap();
        // Volume column created lazily with NaN for earlier bars.
        let v = c.volume().unwrap();
        assert!(v[0].is_nan());
        assert_eq!(v[1], 100.0);
        assert_eq!(
            c.push(20, 1.0, 1.0, 1.0, 1.0, f64::NAN),
            Err(ColumnsError::NotIncreasing { index: 2 })
        );
        assert_eq!(
            c.push(30, 1.0, f64::NAN, 1.0, 1.0, f64::NAN),
            Err(ColumnsError::NonFinite {
                column: "high",
                index: 2
            })
        );
        assert_eq!(c.len(), 2);
        assert_eq!(c.time(), &[10, 20]);
    }

    #[test]
    fn update_last_replaces_values_not_time() {
        let mut c = OhlcvColumns::default();
        assert_eq!(
            c.update_last(1.0, 1.0, 1.0, 1.0, f64::NAN),
            Err(ColumnsError::Empty)
        );
        c.push(10, 1.0, 2.0, 0.5, 1.5, f64::NAN).unwrap();
        c.update_last(1.0, 3.0, 0.4, 2.5, 50.0).unwrap();
        assert_eq!(c.time(), &[10]);
        assert_eq!(c.high(), &[3.0]);
        assert_eq!(c.low(), &[0.4]);
        assert_eq!(c.close(), &[2.5]);
        assert_eq!(c.volume(), Some(&[50.0][..]));
        assert_eq!(
            c.update_last(1.0, 1.0, 1.0, 1.0, -1.0),
            Err(ColumnsError::InvalidVolume { index: 0 })
        );
    }

    #[test]
    fn prepend_older_history() {
        let mut newer = OhlcvColumns::default();
        newer.push(100, 5.0, 6.0, 4.0, 5.5, 10.0).unwrap();
        let mut older = OhlcvColumns::default();
        older.push(50, 1.0, 2.0, 0.5, 1.5, f64::NAN).unwrap();
        older.push(60, 1.0, 2.0, 0.5, 1.5, f64::NAN).unwrap();
        newer.prepend(older).unwrap();
        assert_eq!(newer.time(), &[50, 60, 100]);
        assert_eq!(newer.open(), &[1.0, 1.0, 5.0]);
        let v = newer.volume().unwrap();
        assert!(v[0].is_nan() && v[1].is_nan());
        assert_eq!(v[2], 10.0);

        let mut overlapping = OhlcvColumns::default();
        overlapping.push(60, 1.0, 1.0, 1.0, 1.0, f64::NAN).unwrap();
        assert_eq!(
            newer.prepend(overlapping),
            Err(ColumnsError::NotIncreasing { index: 1 })
        );
        assert_eq!(newer.len(), 3, "failed prepend leaves series unchanged");

        // Prepending into an empty series and prepending an empty series both work.
        let mut empty = OhlcvColumns::default();
        empty.prepend(cols(2)).unwrap();
        assert_eq!(empty.len(), 2);
        empty.prepend(OhlcvColumns::default()).unwrap();
        assert_eq!(empty.len(), 2);
        assert_eq!(empty.volume(), None);
    }

    #[test]
    fn points_allow_equal_times_but_not_decreasing() {
        assert!(PointColumns::from_columns(vec![1, 1, 2], vec![1.0, 2.0, 3.0]).is_ok());
        assert_eq!(
            PointColumns::from_columns(vec![2, 1], vec![1.0, 2.0]),
            Err(ColumnsError::NotIncreasing { index: 1 })
        );
        assert_eq!(
            PointColumns::from_columns(vec![1], vec![f64::NAN]),
            Err(ColumnsError::NonFinite {
                column: "value",
                index: 0
            })
        );
        assert!(matches!(
            PointColumns::from_columns(vec![1], vec![]),
            Err(ColumnsError::LengthMismatch { .. })
        ));
        let mut p = PointColumns::default();
        p.push(5, 1.0).unwrap();
        p.push(5, 2.0).unwrap();
        assert_eq!(
            p.push(4, 1.0),
            Err(ColumnsError::NotIncreasing { index: 2 })
        );
        assert_eq!(p.value(), &[1.0, 2.0]);
    }

    #[test]
    fn sessions_must_be_non_empty_and_non_overlapping() {
        assert!(SessionColumns::from_columns(vec![0, 20], vec![10, 30]).is_ok());
        // Touching sessions (close == next open) are fine.
        assert!(SessionColumns::from_columns(vec![0, 10], vec![10, 30]).is_ok());
        assert_eq!(
            SessionColumns::from_columns(vec![0, 20], vec![10, 20]),
            Err(ColumnsError::EmptySession { index: 1 })
        );
        assert_eq!(
            SessionColumns::from_columns(vec![0, 5], vec![10, 30]),
            Err(ColumnsError::SessionOverlap { index: 1 })
        );
    }
}
