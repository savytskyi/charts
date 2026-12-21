// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Level-of-detail pyramid over OHLCV columns: O(log n) price extents for
//! autoscale and O(buckets on screen) render buckets at any zoom level.
//!
//! **Structure.** Level `i` holds nodes of `2^(BASE_SHIFT + i)` bars; node `j`
//! covers bars `[j·2^k, min((j+1)·2^k, n))` (the last node of a level may be
//! partial). Levels are added until one node covers the whole series. Each node
//! stores the min/max over **all four** of O/H/L/C (suspect bars stay inside)
//! and, when the series has a volume column, the sum of the volumes present plus
//! the count of bars with missing (NaN) volume. Volume is summed, never averaged.
//! First open / last close are read from the columns, not stored.
//!
//! **Determinism.** Every node is computed the same way (base nodes scan their
//! bars in index order, upper nodes combine left child then right child), on
//! rebuild and on incremental update alike, so `push`/`update_last` produce a
//! structure identical (bit-for-bit) to a full rebuild.
//!
//! **Buckets.** For a visible range and bar spacing the bucket size is the
//! smallest `2^k ≥ bars per pixel` (each bucket ≥ 1 px wide). Inner buckets sit
//! on the fixed global grid `[m·2^k, (m+1)·2^k)`, so they do not shift while
//! panning. The first and last bucket are trimmed to the range, so the buckets
//! partition the range exactly and their extent equals the autoscale extent.
//!
//! Memory: about `n/4` nodes × 28 B (16 B without volume) ≈ 7 B/bar (4 B/bar).

use crate::price_scale::PriceData;
use crate::series::{ColumnsError, OhlcvColumns, PriceExtent};
use crate::viewport::ViewportData;
use std::iter::FusedIterator;
use std::ops::Range;

/// log2 of the bars per node in the lowest stored level (8 bars). Finer buckets
/// (2 and 4 bars) are aggregated from the columns on the fly.
pub const BASE_SHIFT: u32 = 3;

/// One render bucket: an aggregate of bars `first..=last`.
#[derive(Copy, Clone, PartialEq, Debug)]
pub struct LodBucket {
    pub first: usize,
    /// Inclusive.
    pub last: usize,
    /// Open of bar `first`.
    pub open: f64,
    /// Close of bar `last`.
    pub close: f64,
    /// Min over all four of O/H/L/C of every bar in the bucket.
    pub min: f64,
    /// Max over all four of O/H/L/C of every bar in the bucket.
    pub max: f64,
    /// Sum of the volumes present. `None` when the series has no volume column
    /// or every bar in the bucket is missing volume.
    pub volume: Option<f64>,
    /// Bars in the bucket without volume. `> 0` with `Some` volume = partial sum.
    pub volume_missing: u32,
}

/// Pyramid memory in bytes (columns excluded).
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct LodMemory {
    /// From vector lengths.
    pub used: usize,
    /// From vector capacities (includes growth slack).
    pub reserved: usize,
}

#[derive(Copy, Clone)]
struct Node {
    min: f64,
    max: f64,
    vol: f64,
    missing: u32,
}

impl Node {
    fn then(self, b: Node) -> Node {
        Node {
            min: self.min.min(b.min),
            max: self.max.max(b.max),
            vol: self.vol + b.vol,
            missing: self.missing.saturating_add(b.missing),
        }
    }
}

/// Struct-of-arrays level. Volume vectors are empty when the series has none.
#[derive(Clone, PartialEq, Debug, Default)]
struct Level {
    min: Vec<f64>,
    max: Vec<f64>,
    vol: Vec<f64>,
    missing: Vec<u32>,
}

impl Level {
    fn len(&self) -> usize {
        self.min.len()
    }

    fn get(&self, j: usize, has_vol: bool) -> Node {
        let (vol, missing) = if has_vol {
            (self.vol[j], self.missing[j])
        } else {
            (0.0, 0)
        };
        Node {
            min: self.min[j],
            max: self.max[j],
            vol,
            missing,
        }
    }

    fn put(&mut self, j: usize, n: Node, has_vol: bool) {
        if j == self.len() {
            self.min.push(n.min);
            self.max.push(n.max);
            if has_vol {
                self.vol.push(n.vol);
                self.missing.push(n.missing);
            }
        } else {
            self.min[j] = n.min;
            self.max[j] = n.max;
            if has_vol {
                self.vol[j] = n.vol;
                self.missing[j] = n.missing;
            }
        }
    }
}

/// OHLCV columns plus their LOD pyramid. All mutation goes through this type,
/// so the pyramid can't fall out of sync with the columns.
#[derive(Clone, PartialEq, Debug, Default)]
pub struct LodSeries {
    cols: OhlcvColumns,
    levels: Vec<Level>,
}

impl From<OhlcvColumns> for LodSeries {
    fn from(cols: OhlcvColumns) -> Self {
        LodSeries::new(cols)
    }
}

impl LodSeries {
    pub(crate) fn heap_bytes(&self) -> usize {
        self.cols.heap_bytes() + crate::reserved(&self.levels) + self.memory().reserved
    }

    /// Builds the pyramid. O(n).
    pub fn new(cols: OhlcvColumns) -> Self {
        let mut s = LodSeries {
            cols,
            levels: Vec::new(),
        };
        s.rebuild();
        s
    }

    pub fn columns(&self) -> &OhlcvColumns {
        &self.cols
    }

    pub fn into_columns(self) -> OhlcvColumns {
        self.cols
    }

    pub fn len(&self) -> usize {
        self.cols.len()
    }

    pub fn is_empty(&self) -> bool {
        self.cols.is_empty()
    }

    /// Number of stored levels (level `i` has `2^(BASE_SHIFT + i)` bars per node).
    pub fn level_count(&self) -> usize {
        self.levels.len()
    }

    /// Pyramid equality (columns ignored; they may hold NaN volumes, which
    /// never compare equal).
    #[cfg(test)]
    pub(crate) fn same_pyramid(&self, other: &LodSeries) -> bool {
        self.levels == other.levels
    }

    pub fn memory(&self) -> LodMemory {
        let mut m = LodMemory {
            used: 0,
            reserved: 0,
        };
        for l in &self.levels {
            m.used += (l.min.len() + l.max.len() + l.vol.len()) * 8 + l.missing.len() * 4;
            m.reserved += (l.min.capacity() + l.max.capacity() + l.vol.capacity()) * 8
                + l.missing.capacity() * 4;
        }
        m
    }

    // ── mutation ────────────────────────────────────────────────────────

    /// `OhlcvColumns::push` + O(log n) pyramid update.
    pub fn push(
        &mut self,
        time: i64,
        open: f64,
        high: f64,
        low: f64,
        close: f64,
        volume: f64,
    ) -> Result<(), ColumnsError> {
        let had_vol = self.has_vol();
        self.cols.push(time, open, high, low, close, volume)?;
        self.after_tail_change(had_vol);
        Ok(())
    }

    /// `OhlcvColumns::update_last` + O(log n) pyramid update.
    pub fn update_last(
        &mut self,
        open: f64,
        high: f64,
        low: f64,
        close: f64,
        volume: f64,
    ) -> Result<(), ColumnsError> {
        let had_vol = self.has_vol();
        self.cols.update_last(open, high, low, close, volume)?;
        self.after_tail_change(had_vol);
        Ok(())
    }

    /// `OhlcvColumns::prepend` + full O(n) rebuild (indices shift).
    pub fn prepend(&mut self, older: OhlcvColumns) -> Result<(), ColumnsError> {
        self.cols.prepend(older)?;
        self.rebuild();
        Ok(())
    }

    fn has_vol(&self) -> bool {
        self.cols.volume().is_some()
    }

    fn after_tail_change(&mut self, had_vol: bool) {
        if had_vol != self.has_vol() {
            // Volume column just appeared: every node gains volume fields.
            self.rebuild();
        } else {
            self.refresh_tail();
        }
    }

    /// Nodes in level `li` for `n` bars.
    fn nodes_at(n: usize, li: usize) -> usize {
        (n - 1) / (1usize << (BASE_SHIFT as usize + li)) + 1
    }

    fn rebuild(&mut self) {
        self.levels.clear();
        let n = self.cols.len();
        if n == 0 {
            return;
        }
        let has_vol = self.has_vol();
        for li in 0.. {
            let count = Self::nodes_at(n, li);
            let mut level = Level::default();
            level.min.reserve_exact(count);
            level.max.reserve_exact(count);
            if has_vol {
                level.vol.reserve_exact(count);
                level.missing.reserve_exact(count);
            }
            for j in 0..count {
                let node = self.compute(li, j, has_vol);
                level.put(j, node, has_vol);
            }
            self.levels.push(level);
            if count <= 1 {
                break;
            }
        }
    }

    /// Recompute the node containing the last bar on every level.
    fn refresh_tail(&mut self) {
        let n = self.cols.len();
        if n == 0 {
            self.levels.clear();
            return;
        }
        let has_vol = self.has_vol();
        for li in 0.. {
            let count = Self::nodes_at(n, li);
            if li == self.levels.len() {
                self.levels.push(Level::default());
            }
            let node = self.compute(li, count - 1, has_vol);
            self.levels[li].put(count - 1, node, has_vol);
            if count <= 1 {
                break;
            }
        }
    }

    /// Node `j` of level `li` from the columns (level 0) or from level `li − 1`.
    fn compute(&self, li: usize, j: usize, has_vol: bool) -> Node {
        if li == 0 {
            let a = j << BASE_SHIFT;
            let b = ((j + 1) << BASE_SHIFT).min(self.cols.len());
            self.raw(a, b, has_vol)
        } else {
            let child = &self.levels[li - 1];
            let left = child.get(2 * j, has_vol);
            if 2 * j + 1 < child.len() {
                left.then(child.get(2 * j + 1, has_vol))
            } else {
                left
            }
        }
    }

    /// Aggregate of bars `[a, b)` straight from the columns. Requires `a < b ≤ n`.
    fn raw(&self, a: usize, b: usize, has_vol: bool) -> Node {
        let (o, h, l, c) = (
            self.cols.open(),
            self.cols.high(),
            self.cols.low(),
            self.cols.close(),
        );
        let mut node = Node {
            min: f64::INFINITY,
            max: f64::NEG_INFINITY,
            vol: 0.0,
            missing: 0,
        };
        for i in a..b {
            node.min = node.min.min(o[i].min(h[i]).min(l[i]).min(c[i]));
            node.max = node.max.max(o[i].max(h[i]).max(l[i]).max(c[i]));
        }
        if has_vol && let Some(v) = self.cols.volume() {
            for &x in &v[a..b] {
                if x.is_nan() {
                    node.missing = node.missing.saturating_add(1);
                } else {
                    node.vol += x;
                }
            }
        }
        node
    }

    // ── queries ─────────────────────────────────────────────────────────

    /// Aggregate of bars `[a, b)`, `a < b ≤ n`: raw bars up to the first 8-bar
    /// boundary and after the last one, aligned full nodes in between.
    /// O(log n) nodes + ≤ 14 raw bars.
    fn aggregate(&self, a: usize, b: usize, has_vol: bool) -> Node {
        let lo = a.div_ceil(1 << BASE_SHIFT);
        let hi = b >> BASE_SHIFT;
        if lo >= hi {
            return self.raw(a, b, has_vol);
        }
        let mut acc = self.raw(a, a.max(lo << BASE_SHIFT), has_vol);
        let mut right = self.raw(hi << BASE_SHIFT, b, has_vol);
        // Bottom-up segment walk over full nodes [l, r) of each level. If l < r
        // after a shift, the level below had ≥ 2 nodes, so this level exists.
        let (mut l, mut r, mut li) = (lo, hi, 0);
        while l < r {
            let level = &self.levels[li];
            if l & 1 == 1 {
                acc = acc.then(level.get(l, has_vol));
                l += 1;
            }
            if r & 1 == 1 {
                r -= 1;
                right = level.get(r, has_vol).then(right);
            }
            l >>= 1;
            r >>= 1;
            li += 1;
        }
        acc.then(right)
    }

    /// Exact O/H/L/C extent of bars in `range` (clamped to the series); `None`
    /// for an empty range. O(log n). Equal to [`OhlcvColumns::price_extent`].
    pub fn price_extent(&self, range: Range<usize>) -> Option<PriceExtent> {
        let end = range.end.min(self.len());
        let start = range.start.min(end);
        (start < end).then(|| {
            let n = self.aggregate(start, end, false);
            PriceExtent {
                min: n.min,
                max: n.max,
            }
        })
    }

    /// Bucket shift `k` (bucket = `2^k` bars) for a bar spacing in px: the
    /// smallest `k` with `2^k ≥ 1 / px_per_bar`. `0` at ≥ 1 px per bar;
    /// non-finite or non-positive spacing gives the coarsest shift.
    pub fn bucket_shift(px_per_bar: f64) -> u32 {
        const MAX: u32 = usize::BITS - 2;
        if !(px_per_bar > 0.0 && px_per_bar.is_finite()) {
            return MAX;
        }
        let bars_per_px = 1.0 / px_per_bar;
        let mut k = 0;
        while k < MAX && ((1u64 << k) as f64) < bars_per_px {
            k += 1;
        }
        k
    }

    /// Render buckets for bars in `range` (clamped) at `px_per_bar` spacing.
    pub fn buckets(&self, range: Range<usize>, px_per_bar: f64) -> Buckets<'_> {
        self.buckets_with_shift(range, Self::bucket_shift(px_per_bar))
    }

    /// Render buckets of `2^shift` bars (clamped to the coarsest stored level).
    pub fn buckets_with_shift(&self, range: Range<usize>, shift: u32) -> Buckets<'_> {
        let end = range.end.min(self.len());
        let start = range.start.min(end);
        let top = BASE_SHIFT + self.levels.len().saturating_sub(1) as u32;
        Buckets {
            s: self,
            pos: start,
            end,
            shift: shift.min(top),
        }
    }
}

/// Iterator over render buckets. Allocation-free.
#[derive(Clone, Debug)]
pub struct Buckets<'a> {
    s: &'a LodSeries,
    pos: usize,
    end: usize,
    shift: u32,
}

impl Buckets<'_> {
    /// Bars per (untrimmed) bucket.
    pub fn bucket_size(&self) -> usize {
        1usize << self.shift
    }
}

impl Iterator for Buckets<'_> {
    type Item = LodBucket;

    fn next(&mut self) -> Option<LodBucket> {
        let (a, end) = (self.pos, self.end);
        if a >= end {
            return None;
        }
        let size = self.bucket_size();
        let b = (a / size + 1).saturating_mul(size).min(end);
        self.pos = b;

        let s = self.s;
        let has_vol = s.has_vol();
        let aligned = a % size == 0 && (b - a == size || b == s.len());
        let node = if self.shift >= BASE_SHIFT && aligned {
            s.levels[(self.shift - BASE_SHIFT) as usize].get(a >> self.shift, has_vol)
        } else {
            s.aggregate(a, b, has_vol)
        };
        let count = u32::try_from(b - a).unwrap_or(u32::MAX);
        let (volume, volume_missing) = if !has_vol {
            (None, count)
        } else if node.missing >= count {
            (None, node.missing)
        } else {
            (Some(node.vol), node.missing)
        };
        Some(LodBucket {
            first: a,
            last: b - 1,
            open: s.cols.open()[a],
            close: s.cols.close()[b - 1],
            min: node.min,
            max: node.max,
            volume,
            volume_missing,
        })
    }

    fn size_hint(&self) -> (usize, Option<usize>) {
        if self.pos >= self.end {
            return (0, Some(0));
        }
        let size = self.bucket_size();
        let n = (self.end - 1) / size - self.pos / size + 1;
        (n, Some(n))
    }
}

impl ExactSizeIterator for Buckets<'_> {}
impl FusedIterator for Buckets<'_> {}

impl PriceData for LodSeries {
    fn price_extent(&self, range: Range<usize>) -> Option<PriceExtent> {
        LodSeries::price_extent(self, range)
    }
    fn close(&self, i: usize) -> Option<f64> {
        self.cols.close().get(i).copied()
    }
}

impl ViewportData for LodSeries {
    fn times(&self) -> &[i64] {
        self.cols.time()
    }
}
