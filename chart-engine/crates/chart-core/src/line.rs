// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Linear comparison viewports and indexed, gap-aware line geometry.
use crate::{
    PointColumns,
    render::ticks::{MAX_TICKS, PriceTickParams, StepMemory, linear_ticks},
};
use std::num::NonZeroU32;

mod fill;
use fill::Fill;

const BLOCK: usize = 32;
const ABSENT: usize = usize::MAX;
const MAX_COORD: u64 = 8_639_999_999_999_999;
const DATE_LIMIT: f64 = 8_640_000_000_000_000.;

fn valid_range(start: f64, end: f64) -> bool {
    start >= -DATE_LIMIT && end <= DATE_LIMIT && end - start >= 1.
}

#[derive(Clone, Copy)]
struct Bucket {
    low: usize,
    high: usize,
    gap: bool,
}

impl Bucket {
    const EMPTY: Self = Self {
        low: ABSENT,
        high: ABSENT,
        gap: false,
    };

    fn row(i: usize, valid: u8) -> Self {
        if valid == 0 {
            Bucket {
                gap: true,
                ..Bucket::EMPTY
            }
        } else {
            Bucket {
                low: i,
                high: i,
                gap: false,
            }
        }
    }

    fn merge(self, other: Self, values: &[f64]) -> Self {
        let gap = self.gap || other.gap;
        if self.low == ABSENT {
            return Self { gap, ..other };
        }
        if other.low == ABSENT {
            return Self { gap, ..self };
        }
        Self {
            low: if values[self.low] <= values[other.low] {
                self.low
            } else {
                other.low
            },
            high: if values[self.high] >= values[other.high] {
                self.high
            } else {
                other.high
            },
            gap,
        }
    }
}

fn index_values(base: usize, present: &[u8], values: &[f64], tree: &mut [Bucket]) {
    tree.fill(Bucket::EMPTY);
    for (i, &valid) in present.iter().enumerate() {
        let leaf = &mut tree[base + i / BLOCK];
        *leaf = leaf.merge(Bucket::row(i, valid), values);
    }
    for i in (1..base).rev() {
        tree[i] = tree[2 * i].merge(tree[2 * i + 1], values);
    }
}

#[derive(Clone, Copy)]
pub struct ElapsedViewport {
    domain: [f64; 2],
    range: [f64; 2],
}

impl ElapsedViewport {
    fn new(first: f64, last: f64) -> Self {
        let domain = [first, last.max(first + 1.)];
        Self {
            domain,
            range: domain,
        }
    }

    pub fn time_at(&self, fraction: f64) -> f64 {
        if fraction == 1. {
            return self.range[1];
        }
        self.range[0] + fraction * (self.range[1] - self.range[0])
    }

    pub fn fraction_at(&self, time: f64) -> f64 {
        (time - self.range[0]) / (self.range[1] - self.range[0])
    }

    pub fn navigate(&mut self, anchor: f64, factor: f64, shift: f64) {
        if !anchor.is_finite() || !factor.is_finite() || factor <= 0. || !shift.is_finite() {
            return;
        }
        let anchor = anchor.clamp(0., 1.);
        let span = self.range[1] - self.range[0];
        let next = (span * factor).clamp(1., self.domain[1] - self.domain[0]);
        let start = (self.range[0] + (span - next) * anchor + shift * span)
            .clamp(self.domain[0], (self.domain[1] - next).max(self.domain[0]));
        self.range = [start, start + next];
    }

    fn set_range(&mut self, start: f64, end: f64) -> bool {
        if self.range == [start, end] {
            return false;
        }
        self.range = [start, end];
        true
    }
}

pub struct LineSeries {
    points: PointColumns,
    present: Vec<u8>,
    /// Counts of preceding blocks with missing rows, for gap-only queries during vertex emission.
    gap_blocks_before: Vec<usize>,
    tree: Vec<Bucket>,
    base: usize,
    viewport: ElapsedViewport,
    extent: [f64; 2],
    cached_clip: Option<VisibleRows>,
    vertices: Vec<f64>,
}

#[derive(Clone, Copy)]
struct VisibleRows {
    range: [f64; 2],
    lo: usize,
    hi: usize,
    left: Option<f64>,
    right: Option<f64>,
    extent: Option<[f64; 2]>,
}

fn ordinate(extent: [f64; 2], v: f64, height: u32) -> f64 {
    let [a, b] = extent;

    let normalized = if a == b {
        0.5
    } else if (b - a).is_finite() {
        (v - a) / (b - a)
    } else {
        (v * 0.5 - a * 0.5) / (b * 0.5 - a * 0.5)
    };
    (1. - normalized) * f64::from(height)
}

impl LineSeries {
    pub fn new(points: PointColumns, present: Vec<u8>) -> Result<Self, &'static str> {
        if points.is_empty() || points.len() != present.len() || present.iter().any(|&v| v > 1) {
            return Err("Expected nonempty columns and one presence bit per row");
        }
        if points.time().windows(2).any(|t| t[0] >= t[1])
            || points.time().iter().any(|t| t.unsigned_abs() > MAX_COORD)
        {
            return Err("Expected strictly increasing integer coordinates in the supported range");
        }
        let base = points.len().div_ceil(BLOCK).next_power_of_two();
        let first = points.time()[0] as f64;
        let last = points.time()[points.len() - 1] as f64;
        let mut series = Self {
            points,
            present,
            gap_blocks_before: Vec::new(),
            tree: vec![Bucket::EMPTY; base * 2],
            base,
            viewport: ElapsedViewport::new(first, last),
            extent: [0., 1.],
            cached_clip: None,
            vertices: Vec::new(),
        };
        series.reindex();
        let full_blocks = series.points.len() / BLOCK;
        series.gap_blocks_before = std::iter::once(0)
            .chain(
                series.tree[base..base + full_blocks]
                    .iter()
                    .scan(0, |gaps, block| {
                        *gaps += usize::from(block.gap);
                        Some(*gaps)
                    }),
            )
            .collect();
        Ok(series)
    }

    fn reindex(&mut self) {
        index_values(
            self.base,
            &self.present,
            self.points.value(),
            &mut self.tree,
        );
    }

    pub fn extent(&self) -> [f64; 2] {
        self.extent
    }

    pub fn time_at(&self, fraction: f64) -> f64 {
        self.viewport.time_at(fraction)
    }
    pub fn fraction_at(&self, time: f64) -> f64 {
        self.viewport.fraction_at(time)
    }
    pub fn navigate(&mut self, anchor: f64, factor: f64, shift: f64) {
        self.viewport.navigate(anchor, factor, shift);
    }

    fn lower(&self, time: f64) -> usize {
        self.points.time().partition_point(|&t| (t as f64) < time)
    }

    pub fn nearest(&self, fraction: f64) -> usize {
        self.nearest_time(self.time_at(fraction))
    }

    fn nearest_time(&self, time: f64) -> usize {
        let i = self.lower(time).min(self.points.len() - 1);
        if i > 0 && time - self.points.time()[i - 1] as f64 <= self.points.time()[i] as f64 - time {
            i - 1
        } else {
            i
        }
    }

    fn bucket(&self, lo: usize, hi: usize) -> Bucket {
        self.bucket_for(lo, hi, self.points.value(), &self.tree)
    }

    fn bucket_for(&self, mut lo: usize, mut hi: usize, values: &[f64], tree: &[Bucket]) -> Bucket {
        let mut b = Bucket::EMPTY;
        while lo < hi && !lo.is_multiple_of(BLOCK) {
            b = b.merge(Bucket::row(lo, self.present[lo]), values);
            lo += 1;
        }
        while lo < hi && !hi.is_multiple_of(BLOCK) {
            hi -= 1;
            b = b.merge(Bucket::row(hi, self.present[hi]), values);
        }
        lo = self.base + lo / BLOCK;
        hi = self.base + hi / BLOCK;
        while lo < hi {
            if lo % 2 == 1 {
                b = b.merge(tree[lo], values);
                lo += 1;
            }
            if hi % 2 == 1 {
                hi -= 1;
                b = b.merge(tree[hi], values);
            }
            lo /= 2;
            hi /= 2;
        }
        b
    }

    fn has_gap(&self, lo: usize, hi: usize) -> bool {
        let start = lo.div_ceil(BLOCK);
        let end = hi / BLOCK;
        if start >= end {
            return self.present[lo..hi].contains(&0);
        }
        self.gap_blocks_before[start] != self.gap_blocks_before[end]
            || self.present[lo..start * BLOCK].contains(&0)
            || self.present[end * BLOCK..hi].contains(&0)
    }

    fn edge_value(&self, time: f64, i: usize) -> Option<f64> {
        if i == 0 || i >= self.points.len() || self.present[i - 1] == 0 || self.present[i] == 0 {
            return None;
        }
        Some(self.interpolate(self.points.value(), time, i))
    }

    fn interpolate(&self, values: &[f64], time: f64, i: usize) -> f64 {
        let a = self.points.time()[i - 1] as f64;
        let t = (time - a) / (self.points.time()[i] as f64 - a);
        values[i - 1] * (1. - t) + values[i] * t
    }

    fn vertex(&mut self, x: f64, v: f64, height: u32, connect: bool) {
        self.vertices
            .extend([x, ordinate(self.extent, v, height), f64::from(connect)]);
    }

    fn clip(&self) -> (usize, usize, Option<f64>, Option<f64>) {
        let lo = self.lower(self.viewport.range[0]);
        let hi = self
            .points
            .time()
            .partition_point(|&t| t as f64 <= self.viewport.range[1]);
        let left = self
            .edge_value(self.viewport.range[0], lo)
            .filter(|_| self.points.time()[lo] as f64 > self.viewport.range[0]);
        let right = self
            .edge_value(self.viewport.range[1], hi)
            .filter(|_| (self.points.time()[hi - 1] as f64) < self.viewport.range[1]);
        (lo, hi, left, right)
    }

    fn visible_rows(&mut self) -> VisibleRows {
        if let Some(rows) = self.cached_clip
            && rows.range == self.viewport.range
        {
            return rows;
        }
        let (lo, hi, left, right) = self.clip();
        let b = self.bucket(lo, hi);
        let mut min = f64::INFINITY;
        let mut max = f64::NEG_INFINITY;
        if b.low != ABSENT {
            min = self.points.value()[b.low];
            max = self.points.value()[b.high];
        }
        for value in [left, right].into_iter().flatten() {
            min = min.min(value);
            max = max.max(value);
        }
        let rows = VisibleRows {
            range: self.viewport.range,
            lo,
            hi,
            left,
            right,
            extent: (min <= max).then_some([min, max]),
        };
        self.cached_clip = Some(rows);
        rows
    }

    pub fn geometry(&mut self, width: u32, height: u32) -> &[f64] {
        self.extent = self.visible_rows().extent.unwrap_or([0., 1.]);
        self.scaled_geometry(width, height)
    }

    fn pixel_end(&self, i: usize, end: usize, width: u32) -> (f64, usize) {
        let x = self.fraction_at(self.points.time()[i] as f64) * f64::from(width);
        let boundary = self.time_at((x.floor() + 1.) / f64::from(width));
        let stop = if end - i < 5 || self.points.time()[i + 1] as f64 >= boundary {
            i + 1
        } else {
            self.lower(boundary).clamp(i + 1, end)
        };
        (x, stop)
    }

    fn emit_group(
        &mut self,
        i: usize,
        stop: usize,
        group: Bucket,
        width: u32,
        height: u32,
        mut connect: bool,
    ) {
        if group.low != ABSENT {
            let mut indices = [i, group.low, group.high, stop - 1];
            indices.sort_unstable();
            let mut previous = None;
            for j in indices {
                if previous == Some(j) || self.present[j] == 0 {
                    continue;
                }
                let x = self.fraction_at(self.points.time()[j] as f64) * f64::from(width);
                // Only break across missing rows between these two emitted samples.
                // The first sample can connect to the prior group only at its left edge.
                let continuous = !group.gap || previous.map_or(j == i, |k| !self.has_gap(k + 1, j));
                self.vertex(x, self.points.value()[j], height, connect && continuous);
                previous = Some(j);
                connect = true;
            }
        }
    }

    fn scaled_geometry(&mut self, width: u32, height: u32) -> &[f64] {
        self.vertices.clear();
        if width == 0 || height == 0 {
            return &self.vertices;
        }
        // Reserve once per viewport size. Zoom and pointer input reuse this allocation.
        let max_rows = self
            .points
            .len()
            .min((width as usize).saturating_add(1).saturating_mul(4));
        self.vertices
            .reserve(max_rows.saturating_add(2).saturating_mul(3));
        let VisibleRows {
            lo,
            hi: end,
            left,
            right,
            ..
        } = self.visible_rows();
        let mut i = lo;
        let mut connect = left.is_some();
        if let Some(v) = left {
            self.vertex(0., v, height, false);
        }
        while i < end {
            let (x, stop) = self.pixel_end(i, end, width);
            if stop == i + 1 {
                let present = self.present[i] != 0;
                if present {
                    self.vertex(x, self.points.value()[i], height, connect);
                }
                connect = present;
                i = stop;
                continue;
            }
            let group = self.bucket(i, stop);
            self.emit_group(i, stop, group, width, height, connect);
            connect = self.present[stop - 1] == 1;
            i = stop;
        }
        if let Some(v) = right {
            self.vertex(f64::from(width), v, height, connect);
        }
        &self.vertices
    }
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub enum ComparisonXAxis {
    #[default]
    Elapsed,
    Numeric,
    /// The caller supplies row coordinates in `0..count`, in category order.
    Categories(NonZeroU32),
}

/// Independently sampled series on a common linear viewport.
#[derive(Default)]
pub struct LineComparison {
    lines: Vec<ComparisonLine>,
    x_axis: ComparisonXAxis,
    bar_spacing: f64,
    bars_dirty: bool,
    references: [Option<f64>; 2],
    annotation_extents: [Option<[f64; 2]>; 2],
    viewport: Option<ElapsedViewport>,
    axes: [Option<[f64; 2]>; 2],
    fixed_axes: [Option<[f64; 2]>; 2],
    regions: Vec<[i64; 2]>,
    region_vertices: Vec<f64>,
    events: Vec<i64>,
    event_vertices: Vec<f64>,
}

struct Bars {
    group: usize,
    slot: usize,
    slots: usize,
    raw: Vec<f64>,
    bases: Vec<f64>,
    floating: bool,
}

struct ComparisonLine {
    bars: Option<Bars>,
    fill: Option<Fill>,
    series: LineSeries,
    axis: usize,
    visible: bool,
}

impl Bars {
    /// Slot bounds relative to an observation, in horizontal-axis units.
    fn slot_bounds(&self, spacing: f64) -> (f64, f64) {
        let width = 0.8 * spacing / self.slots as f64;
        let left = width * self.slot as f64 - 0.4 * spacing;
        (left, left + width)
    }

    fn center_range(&self, [a, b]: [f64; 2], spacing: f64) -> [f64; 2] {
        let (left, right) = self.slot_bounds(spacing);
        [a - right, b - left]
    }

    fn rows(&self, series: &LineSeries, spacing: f64) -> (usize, usize) {
        let [a, b] = self.center_range(series.viewport.range, spacing);
        (
            series.lower(a),
            series.points.time().partition_point(|&t| t as f64 <= b),
        )
    }
}

impl LineComparison {
    pub fn set_x_axis(&mut self, axis: ComparisonXAxis) {
        self.x_axis = axis;
        self.reset_domain();
    }

    pub fn push(&mut self, series: LineSeries, right: bool, visible: bool) {
        self.lines.push(ComparisonLine {
            series,
            bars: None,
            fill: None,
            axis: usize::from(right),
            visible,
        });
        self.reset_domain();
    }

    /// Bars sharing an axis and group accumulate at matching coordinates.
    pub fn configure_bar(&mut self, index: usize, group: usize) {
        let Some(line) = self.lines.get_mut(index) else {
            return;
        };
        if line.fill.is_some() {
            return;
        }
        if line.bars.is_none() {
            line.bars = Some(Bars {
                group,
                slot: 0,
                slots: 1,
                raw: line.series.points.value().to_vec(),
                bases: vec![0.; line.series.points.len()],
                floating: false,
            });
        } else if let Some(bars) = &mut line.bars {
            bars.group = group;
        }
        self.bars_dirty = true;
        self.reset_domain();
    }

    pub fn configure_floating_bar(
        &mut self,
        index: usize,
        group: usize,
        lower: Vec<f64>,
    ) -> Result<(), &'static str> {
        let line = self.lines.get(index).ok_or("Unknown series")?;
        if lower.len() != line.series.points.len() || lower.iter().any(|value| !value.is_finite()) {
            return Err("Expected finite lower values for every bar");
        }
        self.configure_bar(index, group);
        let bars = self.lines[index]
            .bars
            .as_mut()
            .ok_or("Expected a bar series")?;
        bars.bases = lower;
        bars.floating = true;
        Ok(())
    }

    pub fn configure_area(&mut self, index: usize, baseline: f64) -> Result<(), &'static str> {
        let line = self.fill_target(index)?;
        line.fill = Some(Fill::area(&line.series, baseline)?);
        Ok(())
    }

    pub fn configure_band(&mut self, index: usize, lower: Vec<f64>) -> Result<(), &'static str> {
        let line = self.fill_target(index)?;
        line.fill = Some(Fill::band(&line.series, lower)?);
        Ok(())
    }

    fn fill_target(&mut self, index: usize) -> Result<&mut ComparisonLine, &'static str> {
        self.lines
            .get_mut(index)
            .filter(|line| line.bars.is_none())
            .ok_or("Expected a non-bar series for the fill")
    }

    pub fn add_region(&mut self, start: i64, end: i64) -> Result<(), &'static str> {
        if start >= end || start.unsigned_abs() > MAX_COORD || end.unsigned_abs() > MAX_COORD {
            return Err("Expected an increasing region in the civil date range");
        }
        self.regions.push([start, end]);
        self.update_domain();
        Ok(())
    }

    /// Borrowed pairs of left and width in CSS pixels, one per region in input order.
    pub fn region_geometry(&mut self, width: u32) -> &[f64] {
        self.region_vertices.clear();
        if let Some(view) = self.viewport {
            for &[start, end] in &self.regions {
                let left = view.fraction_at(start as f64).clamp(0., 1.);
                let right = view.fraction_at(end as f64).clamp(0., 1.);
                self.region_vertices
                    .extend([left * f64::from(width), (right - left) * f64::from(width)]);
            }
        }
        &self.region_vertices
    }

    fn reset_domain(&mut self) {
        if matches!(self.x_axis, ComparisonXAxis::Categories(_)) {
            self.bar_spacing = 1.;
            self.update_domain();
            return;
        }
        let mut coords: Vec<_> = self
            .lines
            .iter()
            .filter(|l| l.bars.is_some())
            .flat_map(|l| l.series.points.time().iter().copied())
            .collect();
        coords.sort_unstable();
        coords.dedup();
        self.bar_spacing = if coords.is_empty() {
            0.
        } else {
            coords.windows(2).map(|w| w[1] - w[0]).min().unwrap_or(1) as f64
        };
        self.update_domain();
    }

    fn update_domain(&mut self) {
        if let ComparisonXAxis::Categories(count) = self.x_axis {
            self.viewport = Some(ElapsedViewport::new(-0.5, f64::from(count.get()) - 0.5));
            return;
        }
        let pad = self.bar_spacing / 2.;
        let first = self
            .lines
            .iter()
            .map(|l| l.series.points.time()[0] as f64 - pad)
            .chain(self.regions.iter().map(|r| r[0] as f64))
            .reduce(f64::min);
        let last = self
            .lines
            .iter()
            .filter_map(|l| l.series.points.time().last().map(|&t| t as f64 + pad))
            .chain(self.regions.iter().map(|r| r[1] as f64))
            .reduce(f64::max);
        self.viewport = first
            .zip(last)
            .map(|(a, b)| ElapsedViewport::new(a.max(-DATE_LIMIT), b.min(DATE_LIMIT)));
    }

    pub fn viewport(&self) -> Option<ElapsedViewport> {
        self.viewport
    }

    pub fn set_visible_time(&mut self, start: f64, end: f64) -> Result<bool, &'static str> {
        if !valid_range(start, end) {
            return Err("Expected an increasing range at least one coordinate wide");
        }
        Ok(self
            .viewport
            .as_mut()
            .is_some_and(|v| v.set_range(start, end)))
    }

    pub fn set_navigation_domain(&mut self, start: f64, end: f64) {
        if valid_range(start, end)
            && let Some(view) = &mut self.viewport
        {
            view.domain = [start, end];
        }
    }

    pub fn set_event_times(&mut self, times: Vec<i64>) -> Result<(), &'static str> {
        if self.x_axis != ComparisonXAxis::Elapsed
            || times.iter().any(|t| t.unsigned_abs() > MAX_COORD)
            || times.windows(2).any(|w| w[0] > w[1])
        {
            return Err("Expected ascending UTC event times on an elapsed axis");
        }
        self.event_vertices.clear();
        self.events = times;
        Ok(())
    }

    /// Borrowed triples (x, first index, count) of visible marker groups.
    pub fn event_groups(&mut self, width: u32, pitch: f64) -> &[f64] {
        self.event_vertices.clear();
        let Some(view) = self
            .viewport
            .filter(|_| width > 0 && pitch.is_finite() && pitch > 0.)
        else {
            return &[];
        };
        let first = self.events.partition_point(|&t| (t as f64) < view.range[0]);
        let mut end = self
            .events
            .partition_point(|&t| (t as f64) <= view.range[1]);
        let scale = f64::from(width) / (view.range[1] - view.range[0]);
        while first < end {
            let anchor = self.events[end - 1];
            let start = crate::events::group_start(first, end, pitch, |i| {
                (anchor - self.events[i]) as f64 * scale
            });
            // Emit reversed words so one reversal restores both group and field order.
            self.event_vertices.extend([
                (end - start) as f64,
                start as f64,
                view.fraction_at(anchor as f64) * f64::from(width),
            ]);
            end = start;
        }
        self.event_vertices.reverse();
        &self.event_vertices
    }

    /// Integer numeric ticks or category slots, sampled according to the plot width.
    pub fn x_ticks(&self, width: u32, out: &mut Vec<f64>) {
        out.clear();
        let Some(view) = self.viewport else { return };
        let [a, b] = view.range;
        let range = match self.x_axis {
            ComparisonXAxis::Elapsed => return,
            ComparisonXAxis::Numeric => a..=b,
            ComparisonXAxis::Categories(count) => a.max(0.)..=b.min(f64::from(count.get() - 1)),
        };
        let width = f64::from(width).min(80. * (MAX_TICKS - 1) as f64);
        linear_ticks(
            a,
            b,
            width,
            1.,
            &PriceTickParams {
                min_gap: 80.,
                keep_lo: 1.,
                keep_hi: 1.,
            },
            &mut StepMemory::default(),
            out,
        );
        for tick in out.iter_mut() {
            *tick = tick.round();
        }
        out.retain(|tick| range.contains(tick));
        let first = range.start().ceil();
        let last = range.end().floor();
        if width > 0. && out.is_empty() && first <= last {
            out.push(view.time_at(0.5).round().clamp(first, last));
        }
    }
    pub fn navigate(&mut self, anchor: f64, factor: f64, shift: f64) {
        if let Some(v) = &mut self.viewport {
            v.navigate(anchor, factor, shift);
        }
    }
    pub fn set_visible(&mut self, index: usize, visible: bool) {
        if let Some(line) = self.lines.get_mut(index) {
            self.bars_dirty |= line.bars.is_some() && line.visible != visible;
            line.visible = visible;
        }
    }
    fn rebuild_bars(&mut self) {
        use std::collections::BTreeMap;
        let mut groups = Vec::new();
        let mut totals = BTreeMap::new();
        for line in self.lines.iter_mut().filter(|l| l.visible) {
            let Some(bars) = &mut line.bars else { continue };
            let key = (line.axis, bars.group);
            bars.slot = groups.iter().position(|g| *g == key).unwrap_or_else(|| {
                groups.push(key);
                groups.len() - 1
            });
            if bars.floating {
                continue;
            }
            for (i, &value) in bars.raw.iter().enumerate() {
                if line.series.present[i] == 0 {
                    continue;
                }
                let t = line.series.points.time()[i];
                let sum = totals.entry((key, t, value < 0.)).or_insert(0.);
                bars.bases[i] = *sum;
                // Saturate unrepresentable totals to keep all geometry finite.
                *sum = (*sum + value).clamp(f64::MIN, f64::MAX);
                line.series.points.values_mut()[i] = *sum;
            }
            line.series.reindex();
        }
        for bars in self.lines.iter_mut().filter_map(|l| l.bars.as_mut()) {
            bars.slots = groups.len().max(1);
        }
        self.bars_dirty = false;
    }

    pub fn set_reference(&mut self, right: bool, value: f64) {
        self.references[usize::from(right)] = value.is_finite().then_some(value);
    }
    pub fn reference_y(&self, right: bool, h: u32) -> Option<f64> {
        Some(ordinate(
            self.extent(right)?,
            self.references[usize::from(right)]?,
            h,
        ))
    }

    pub fn add_horizontal_annotation(
        &mut self,
        right: bool,
        value: f64,
    ) -> Result<(), &'static str> {
        if !value.is_finite() {
            return Err("Expected a finite horizontal reference");
        }
        let extent = self.annotation_extents[usize::from(right)].get_or_insert([value; 2]);
        extent[0] = extent[0].min(value);
        extent[1] = extent[1].max(value);
        Ok(())
    }

    pub fn value_y(&self, right: bool, value: f64, h: u32) -> Option<f64> {
        let y = ordinate(self.extent(right)?, value, h);
        (value.is_finite() && y.is_finite()).then_some(y)
    }

    /// Lock an axis to the caller's display domain, independently of the visible observations.
    pub fn set_fixed_axis(&mut self, right: bool, low: f64, high: f64) -> Result<(), &'static str> {
        if !low.is_finite() || !high.is_finite() || low >= high {
            return Err("Expected increasing finite axis bounds");
        }
        self.fixed_axes[usize::from(right)] = Some([low, high]);
        Ok(())
    }

    pub fn clear_fixed_axis(&mut self, right: bool) {
        self.fixed_axes[usize::from(right)] = None;
    }

    pub fn autoscale(&mut self) {
        if self.bars_dirty {
            self.rebuild_bars();
        }
        self.axes = [None; 2];
        let Some(view) = self.viewport else { return };
        for line in self.lines.iter_mut().filter(|l| l.visible) {
            line.series.viewport = view;
            let extent = if let Some(bars) = &line.bars {
                let (lo, hi) = bars.rows(&line.series, self.bar_spacing);
                let b = line.series.bucket(lo, hi);
                if bars.floating && b.low != ABSENT {
                    let extent = [
                        line.series.points.value()[b.low],
                        line.series.points.value()[b.high],
                    ];
                    Some(
                        (lo..hi)
                            .filter(|&i| line.series.present[i] != 0)
                            .fold(extent, |[low, high], i| {
                                [low.min(bars.bases[i]), high.max(bars.bases[i])]
                            }),
                    )
                } else {
                    (b.low != ABSENT).then(|| {
                        [
                            line.series.points.value()[b.low].min(0.),
                            line.series.points.value()[b.high].max(0.),
                        ]
                    })
                }
            } else if let Some(fill) = &line.fill {
                fill.extent(&mut line.series)
            } else {
                line.series.visible_rows().extent
            };
            if let Some([lo, hi]) = extent {
                let axis = self.axes[line.axis].get_or_insert([lo, hi]);
                axis[0] = axis[0].min(lo);
                axis[1] = axis[1].max(hi);
            }
        }
        for (i, axis) in self.axes.iter_mut().enumerate() {
            if let Some(fixed) = self.fixed_axes[i] {
                *axis = Some(fixed);
            } else if let Some(extent) = axis {
                if let Some(value) = self.references[i] {
                    extent[0] = extent[0].min(value);
                    extent[1] = extent[1].max(value);
                }
                if let Some([lo, hi]) = self.annotation_extents[i] {
                    extent[0] = extent[0].min(lo);
                    extent[1] = extent[1].max(hi);
                }
            }
        }
    }
    pub fn extent(&self, right: bool) -> Option<[f64; 2]> {
        self.axes[usize::from(right)]
    }
    pub fn geometry(&mut self, index: usize, w: u32, h: u32) -> &[f64] {
        let Some(line) = self.lines.get_mut(index) else {
            return &[];
        };
        let Some(extent) = self.axes[line.axis] else {
            return &[];
        };
        if !line.visible || line.bars.is_some() || line.fill.is_some() {
            return &[];
        }
        line.series.extent = extent;
        line.series.scaled_geometry(w, h)
    }
    /// Borrowed CSS-pixel samples: x, value y, lower/baseline y, continue-run flag.
    pub fn fill_geometry(&mut self, index: usize, w: u32, h: u32) -> &[f64] {
        let Some(line) = self.lines.get_mut(index).filter(|line| line.visible) else {
            return &[];
        };
        let (Some(fill), Some(extent)) = (&line.fill, self.axes[line.axis]) else {
            return &[];
        };
        line.series.extent = extent;
        fill.geometry(&mut line.series, w, h)
    }

    /// Borrowed rectangle stream in CSS pixels: x, y, width, height.
    pub fn rectangles(&mut self, index: usize, w: u32, h: u32) -> &[f64] {
        self.bar_geometry(index, w, h, false)
    }

    /// The same rectangle geometry with the source row index after each rectangle.
    pub fn styled_rectangles(&mut self, index: usize, w: u32, h: u32) -> &[f64] {
        self.bar_geometry(index, w, h, true)
    }

    fn bar_geometry(&mut self, index: usize, w: u32, h: u32, with_rows: bool) -> &[f64] {
        let Some(line) = self.lines.get_mut(index) else {
            return &[];
        };
        let (Some(bars), Some(extent)) = (&line.bars, self.axes[line.axis]) else {
            return &[];
        };
        let s = &mut line.series;
        s.vertices.clear();
        if !line.visible || w == 0 || h == 0 {
            return &[];
        }
        let scale = f64::from(w) / (s.viewport.range[1] - s.viewport.range[0]);
        let (left, right) = bars.slot_bounds(self.bar_spacing);
        let width = (right - left) * scale;
        let offset = left * scale;
        let (mut i, end) = bars.rows(s, self.bar_spacing);
        // Two extrema per column plus the small unaggregated tail in pixel_end.
        s.vertices.reserve(
            (end - i)
                .min((w as usize).saturating_mul(2).saturating_add(8))
                .saturating_mul(if with_rows { 5 } else { 4 }),
        );
        while i < end {
            let (_, stop) = s.pixel_end(i, end, w);
            let bucket = s.bucket(i, stop);
            let mut previous = ABSENT;
            for row in [bucket.low, bucket.high] {
                if row == ABSENT || row == previous {
                    continue;
                }
                previous = row;
                let x = s.fraction_at(s.points.time()[row] as f64) * f64::from(w) + offset;
                let base = ordinate(extent, bars.bases[row], h);
                let tip = ordinate(extent, s.points.value()[row], h);
                s.vertices
                    .extend([x, base.min(tip), width.max(1.), (base - tip).abs()]);
                if with_rows {
                    s.vertices.push(row as f64);
                }
            }
            i = stop;
        }
        &s.vertices
    }
    /// Next or previous row coordinate inside the viewport, including explicit missing rows.
    pub fn step(&self, from: Option<i64>, forward: bool) -> Option<i64> {
        let view = self.viewport?;
        if let ComparisonXAxis::Categories(count) = self.x_axis {
            let first = view.range[0].ceil().max(0.) as i64;
            let last = view.range[1].floor().min(f64::from(count.get() - 1)) as i64;
            let next = match (from, forward) {
                (Some(t), true) => t.saturating_add(1).max(first),
                (Some(t), false) => t.saturating_sub(1).min(last),
                (None, true) => first,
                (None, false) => last,
            };
            return (first..=last).contains(&next).then_some(next);
        }
        let [first, last] = view.range;
        self.lines
            .iter()
            .filter(|line| line.visible)
            .filter_map(|line| {
                let times = line.series.points.time();
                let index = if forward {
                    times.partition_point(|&t| (t as f64) < first || from.is_some_and(|x| t <= x))
                } else {
                    times
                        .partition_point(|&t| (t as f64) <= last && from.is_none_or(|x| t < x))
                        .checked_sub(1)?
                };
                let time = *times.get(index)?;
                (first..=last).contains(&(time as f64)).then_some(time)
            })
            .reduce(|a, b| if forward { a.min(b) } else { a.max(b) })
    }

    /// Nearest category or observed coordinate, with ties resolved towards the lower coordinate.
    pub fn hit(&self, fraction: f64) -> Option<i64> {
        let view = self.viewport?;
        let target = view.time_at(fraction);
        if let ComparisonXAxis::Categories(count) = self.x_axis {
            let first = view.range[0].ceil().max(0.);
            let last = view.range[1].floor().min(f64::from(count.get() - 1));
            let lower = target.floor();
            let nearest = if target - lower > 0.5 {
                lower + 1.
            } else {
                lower
            };
            return (target.is_finite() && first <= last)
                .then(|| nearest.clamp(first, last) as i64);
        }
        if self.x_axis == ComparisonXAxis::Elapsed
            && let [line] = self.lines.as_slice()
            && line.bars.is_none()
            && line.fill.is_none()
            && self.regions.is_empty()
        {
            // Preserve the original single-line nearest-row behavior at viewport edges.
            let time = line.series.points.time()[line.series.nearest_time(target)];
            return (line.visible && (view.range[0]..=view.range[1]).contains(&(time as f64)))
                .then_some(time);
        }
        self.lines
            .iter()
            .filter(|l| l.visible)
            .filter_map(|l| {
                let [start, end] = l.bars.as_ref().map_or(view.range, |bars| {
                    bars.center_range(view.range, self.bar_spacing)
                });
                let times = l.series.points.time();
                let i = l.series.lower(target);
                [i.checked_sub(1), Some(i)]
                    .into_iter()
                    .flatten()
                    .filter_map(|j| times.get(j).copied())
                    .filter(|&t| (start..=end).contains(&(t as f64)))
                    .min_by(|a, b| {
                        (target - *a as f64)
                            .abs()
                            .total_cmp(&(target - *b as f64).abs())
                    })
            })
            .min_by(|a, b| {
                (target - *a as f64)
                    .abs()
                    .total_cmp(&(target - *b as f64).abs())
                    .then(a.cmp(b))
            })
    }
    pub fn row(&self, index: usize, time: i64) -> Option<usize> {
        self.lines
            .get(index)?
            .series
            .points
            .time()
            .binary_search(&time)
            .ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linked_range_and_annotations_use_local_observations_and_exact_event_times() {
        let mut chart = LineComparison::default();
        chart.push(series(&[100, 200], &[50., 60.], &[1; 2]), false, true);
        chart.push(series(&[150, 250], &[500., 600.], &[1; 2]), true, true);
        assert_eq!(chart.set_visible_time(0., 400.), Ok(true));
        chart.set_navigation_domain(0., 400.);
        assert_eq!(chart.set_visible_time(0., 400.), Ok(false));
        assert!(chart.set_visible_time(f64::NAN, 400.).is_err());
        assert!(chart.set_visible_time(399.5, 400.).is_err());
        chart.add_horizontal_annotation(false, 0.).unwrap();
        chart.add_horizontal_annotation(false, 75.).unwrap();
        chart.autoscale();
        assert_eq!(chart.extent(false), Some([0., 75.]));
        assert_eq!(chart.extent(true), Some([500., 600.]));
        assert_eq!(chart.value_y(false, 75., 100), Some(0.));

        chart
            .set_event_times(vec![-1, 0, 110, 114, 118, 400, 401])
            .unwrap();
        assert!(chart.set_event_times(vec![118, 114]).is_err());
        let groups = chart.event_groups(400, 7.);
        assert_eq!(groups.len(), 12);
        for (group, [x, first, count]) in groups.as_chunks::<3>().0.iter().zip([
            [0., 1., 1.],
            [110., 2., 1.],
            [118., 3., 2.],
            [400., 5., 1.],
        ]) {
            assert!((group[0] - x).abs() < 1e-10);
            assert_eq!(&group[1..], &[first, count]);
        }
        chart.navigate(0., 0.5, 0.5);
        assert_eq!(chart.viewport().unwrap().range, [200., 400.]);
        assert_eq!(chart.event_groups(400, 7.), [400., 5., 1.]);
        chart.navigate(1., 2., 0.);
        assert_eq!(chart.viewport().unwrap().range, [0., 400.]);
    }
    pub(super) fn series(times: &[i64], values: &[f64], present: &[u8]) -> LineSeries {
        LineSeries::new(
            PointColumns::from_columns(times.to_vec(), values.to_vec()).unwrap(),
            present.to_vec(),
        )
        .unwrap()
    }

    #[test]
    fn numeric_ticks_and_hit_follow_the_irregular_coordinate_scale() {
        let mut chart = LineComparison::default();
        chart.set_x_axis(ComparisonXAxis::Numeric);
        chart.push(
            series(&[-2, 0, 4, 10], &[1., 2., 3., 4.], &[1; 4]),
            false,
            true,
        );
        chart.autoscale();
        let geometry = chart.geometry(0, 480, 100);
        assert_eq!(
            geometry
                .as_chunks::<3>()
                .0
                .iter()
                .map(|v| v[0])
                .collect::<Vec<_>>(),
            [0., 80., 240., 480.]
        );
        let mut ticks = Vec::new();
        chart.x_ticks(480, &mut ticks);
        assert_eq!(ticks, [-2., 0., 2., 4., 6., 8., 10.]);
        assert_eq!(chart.hit(1. / 3.), Some(0)); // 2 is midway between 0 and 4.
        chart.navigate(0.5, 0.5, 0.);
        assert_eq!(chart.viewport().unwrap().range, [1., 7.]);
        assert_eq!(chart.hit(0.), Some(4)); // The closer observation at 0 is outside the view.
        chart.navigate(0., 1., 0.5);
        assert_eq!(chart.viewport().unwrap().range, [4., 10.]);
        chart.x_ticks(480, &mut ticks);
        assert_eq!(ticks, [4., 5., 6., 7., 8., 9., 10.]);
    }

    #[test]
    fn category_slots_stay_fixed_with_sparse_bars_and_visibility_changes() {
        let mut chart = LineComparison::default();
        chart.set_x_axis(ComparisonXAxis::Categories(NonZeroU32::new(6).unwrap()));
        chart.push(series(&[1, 4], &[5., 8.], &[1; 2]), false, true);
        chart.configure_bar(0, 0);
        chart.autoscale();
        assert_eq!(chart.viewport().unwrap().range, [-0.5, 5.5]);
        let bars = chart.rectangles(0, 600, 100);
        assert_eq!((bars[0], bars[2], bars[4], bars[6]), (110., 80., 410., 80.));
        let mut ticks = Vec::new();
        chart.x_ticks(600, &mut ticks);
        assert_eq!(ticks, [0., 1., 2., 3., 4., 5.]);
        assert_eq!(chart.hit(0.), Some(0));
        assert_eq!(chart.hit(0.5), Some(2)); // Empty slot, with ties resolved towards slot 2.
        assert_eq!(chart.row(0, 2), None);
        chart.set_visible(0, false);
        chart.navigate(0.5, 0.5, 0.);
        chart.x_ticks(600, &mut ticks);
        assert_eq!(ticks, [1., 2., 3., 4.]);
        chart.navigate(0., 1., 1.);
        assert_eq!(chart.viewport().unwrap().range, [2.5, 5.5]);
        assert_eq!(chart.hit(0.), Some(3));
        assert_eq!(chart.hit(1.), Some(5));
    }

    #[test]
    fn grouped_stacks_use_independent_signs_axes_and_present_rows() {
        let mut chart = LineComparison::default();
        for (i, (values, mask, group)) in [
            ([4., -4.], [1, 1], 0),
            ([4., -4.], [1, 1], 0),
            ([-1., 1.], [1, 1], 0),
            ([1., 999.], [1, 0], 1),
        ]
        .into_iter()
        .enumerate()
        {
            chart.push(series(&[0, 10], &values, &mask), false, true);
            chart.configure_bar(i, group);
        }
        chart.push(series(&[0, 10], &[40., 80.], &[1, 1]), true, true);
        chart.set_reference(true, 20.);
        chart.autoscale();
        assert_eq!(chart.extent(false), Some([-8., 8.]));
        assert_eq!(chart.extent(true), Some([20., 80.]));
        assert_eq!(chart.reference_y(true, 120), Some(120.));
        let bytes: Vec<_> = chart
            .rectangles(1, 100, 120)
            .iter()
            .flat_map(|v| v.to_le_bytes())
            .collect();
        assert_eq!(
            bytes,
            include_bytes!("../../../fixtures/render/rectangles-v1/stack.bin").as_slice()
        );
        assert_eq!(chart.rectangles(3, 100, 120), &[25., 52.5, 20., 7.5]);
        assert_eq!(chart.hit(0.75), Some(10));
        assert_eq!(chart.row(3, 10), Some(1));
        chart.set_visible(0, false);
        chart.autoscale();
        assert_eq!(chart.extent(false), Some([-4., 4.]));
        assert_eq!(
            chart.rectangles(1, 100, 120),
            &[5., 0., 20., 60., 55., 60., 20., 60.]
        );
    }

    #[test]
    fn irregular_stacks_skip_missing_components_and_inspect_visible_bar_edges() {
        let mut chart = LineComparison::default();
        chart.push(
            series(&[0, 20, 30], &[4., 999., -4.], &[1, 0, 1]),
            false,
            true,
        );
        chart.push(
            series(&[0, 10, 20], &[4., -2., 2.], &[1, 1, 1]),
            false,
            true,
        );
        chart.configure_bar(0, 0);
        chart.configure_bar(1, 0);
        chart.autoscale();
        assert_eq!(chart.extent(false), Some([-4., 8.]));
        assert_eq!(chart.row(0, 10), None);
        // Range [21, 23] intersects the third bar even though its center is outside.
        chart.navigate(26. / 38., 0.05, 0.);
        chart.autoscale();
        assert_eq!(chart.extent(false), Some([0., 2.]));
        assert_eq!(chart.hit(0.5), Some(20));
        assert!(chart.rectangles(0, 100, 100).is_empty());
        assert_eq!(chart.rectangles(1, 100, 100).len(), 4);
    }

    #[test]
    fn single_line_hit_uses_current_view_before_the_next_redraw() {
        let mut chart = LineComparison::default();
        chart.push(
            series(&[0, 25, 50, 75, 100], &[0.; 5], &[1; 5]),
            false,
            true,
        );
        chart.autoscale();
        chart.navigate(1., 0.25, 0.);
        assert_eq!(chart.hit(0.), Some(75));
    }

    #[test]
    fn keyboard_steps_across_visible_series_including_explicit_missing_rows() {
        let mut chart = LineComparison::default();
        chart.push(series(&[0, 5, 15], &[1., 0., 2.], &[1, 0, 1]), false, true);
        chart.push(series(&[2, 5, 11], &[3., 4., 5.], &[1, 1, 1]), true, true);
        chart.set_visible_time(1.5, 12.5).unwrap();
        assert_eq!(chart.step(None, true), Some(2));
        assert_eq!(chart.step(Some(2), true), Some(5));
        assert_eq!(chart.step(Some(5), true), Some(11));
        assert_eq!(chart.step(Some(11), true), None);
        assert_eq!(chart.step(None, false), Some(11));
        chart.set_visible(1, false);
        assert_eq!(chart.step(Some(11), false), Some(5));
        assert_eq!(chart.step(Some(5), false), None);
    }

    #[test]
    fn floating_bars_keep_their_baseline_and_numeric_viewport() {
        let mut chart = LineComparison::default();
        chart.set_x_axis(ComparisonXAxis::Numeric);
        chart.push(
            series(&[0, 10, 20], &[20., 25., 30.], &[1, 0, 1]),
            false,
            true,
        );
        chart
            .configure_floating_bar(0, 0, vec![15., 0., 22.])
            .unwrap();
        chart.set_navigation_domain(-5., 30.);
        assert_eq!(chart.set_visible_time(-5., 30.), Ok(true));
        chart.autoscale();
        assert_eq!(chart.extent(false), Some([15., 30.]));
        let coords = chart.styled_rectangles(0, 350, 150);
        assert!((coords[3] - 50.).abs() < 1e-10);
        assert!((coords[8] - 80.).abs() < 1e-10);
    }

    #[test]
    fn styled_rectangles_keep_the_original_rows_after_gaps() {
        let mut chart = LineComparison::default();
        chart.push(
            series(&[0, 10, 20], &[20., 0., 80.], &[1, 0, 1]),
            false,
            true,
        );
        chart.configure_bar(0, 0);
        chart.autoscale();
        let geometry = chart.styled_rectangles(0, 200, 100);
        assert_eq!(geometry.len(), 10);
        assert_eq!([geometry[4], geometry[9]], [0., 2.]);
    }

    #[test]
    fn fixed_axis_keeps_its_domain_when_zooming_and_hiding_data() {
        let mut chart = LineComparison::default();
        chart.push(
            series(&[0, 10, 20], &[20., 60., 80.], &[1, 0, 1]),
            false,
            true,
        );
        assert!(chart.set_fixed_axis(false, 100., 0.).is_err());
        assert!(chart.set_fixed_axis(false, 0., f64::INFINITY).is_err());
        chart.set_fixed_axis(false, 0., 100.).unwrap();
        chart.autoscale();
        assert!((chart.value_y(false, 80., 100).unwrap() - 20.).abs() < 1e-10);
        chart.navigate(0., 0.5, 0.);
        chart.set_visible(0, false);
        chart.autoscale();
        assert_eq!(chart.extent(false), Some([0., 100.]));
    }

    #[test]
    fn clearing_one_fixed_axis_restores_its_auto_extent_only() {
        let mut chart = LineComparison::default();
        chart.push(series(&[0, 10], &[20., 80.], &[1, 1]), false, true);
        chart.push(series(&[0, 10], &[200., 800.], &[1, 1]), true, true);
        chart.autoscale();
        let left_auto = chart.extent(false);
        assert!(left_auto.is_some());

        chart.set_fixed_axis(false, -100., 100.).unwrap();
        chart.set_fixed_axis(true, -500., 500.).unwrap();
        chart.autoscale();
        assert_eq!(chart.extent(false), Some([-100., 100.]));

        chart.clear_fixed_axis(false);
        chart.autoscale();
        assert_eq!(chart.extent(false), left_auto);
        assert_eq!(chart.extent(true), Some([-500., 500.]));
    }

    #[test]
    fn comparison_scales_and_hits_use_only_visible_series() {
        let mut chart = LineComparison::default();
        chart.push(series(&[5, 15], &[0., 10.], &[1, 1]), false, true);
        chart.push(
            series(&[0, 10, 20], &[20., 999., 30.], &[1, 0, 1]),
            false,
            true,
        );
        chart.push(series(&[0, 20], &[400., 500.], &[1, 1]), true, true);
        chart.autoscale();
        assert_eq!(chart.extent(false), Some([0., 30.]));
        assert_eq!(chart.extent(true), Some([400., 500.]));
        let vertices = chart.geometry(0, 80, 90);
        assert_eq!(vertices.len(), 6);
        for (actual, expected) in vertices.iter().zip([20., 90., 0., 60., 60., 1.]) {
            assert!((actual - expected).abs() < 1e-12);
        }
        assert_eq!(chart.hit(0.375), Some(5));
        assert_eq!(chart.hit(0.49), Some(10));
        assert_eq!(chart.row(0, 10), None);
        assert_eq!(chart.row(1, 10), Some(1));
        chart.set_visible(1, false);
        chart.navigate(0.5, 0.2, 0.);
        chart.autoscale();
        assert_eq!(chart.extent(false), Some([3., 7.]));
        assert_eq!(chart.extent(true), Some([440., 460.]));
        assert_eq!(chart.hit(0.5), None);
        assert!(chart.geometry(1, 80, 90).is_empty());
        chart.set_visible(0, false);
        chart.set_visible(2, false);
        chart.autoscale();
        assert_eq!(chart.extent(false), None);
        assert_eq!(chart.extent(true), None);
    }

    #[test]
    fn irregular_gaps_zoom_and_clip() {
        let points =
            PointColumns::from_columns(vec![0, 10, 40, 50, 100], vec![0., 4., 999., 5., 15.])
                .unwrap();
        let mut s = LineSeries::new(points, vec![1, 1, 0, 1, 1]).unwrap();
        let expected = [0., 30., 0., 10., 22., 1., 50., 20., 0., 100., 0., 1.];
        let vertices = s.geometry(100, 30);
        assert_eq!(vertices.len(), expected.len());
        for (&actual, reference) in vertices.iter().zip(expected) {
            assert!((actual - reference).abs() < 1e-12);
        }
        assert_eq!(s.nearest(0.39), 2);
        s.navigate(0.75, 0.2, 0.);
        assert_eq!(s.viewport.range, [60., 80.]);
        for time in [60., 67., 80.] {
            assert_eq!(s.time_at(s.fraction_at(time)), time);
        }
        s.geometry(100, 100);
        assert_eq!(s.extent, [7., 11.]);
        s.navigate(0., 1., -1.);
        assert_eq!(s.viewport.range, [40., 60.]);
    }

    #[test]
    fn sparse_boundaries_and_invalid_masks() {
        let points = PointColumns::from_columns(vec![1, 2], vec![0., 99.]).unwrap();
        for invalid in [vec![], vec![1, 2]] {
            assert!(LineSeries::new(points.clone(), invalid).is_err());
        }
        let mut missing = LineSeries::new(points, vec![0, 0]).unwrap();
        assert!(missing.geometry(1, 30).is_empty());
        let one = PointColumns::from_columns(vec![5], vec![0.]).unwrap();
        let mut singleton = LineSeries::new(one, vec![1]).unwrap();
        assert_eq!(singleton.geometry(100, 30), &[0., 15., 0.]);
        let same_time = PointColumns::from_columns(vec![1, 1], vec![0., 1.]).unwrap();
        assert!(LineSeries::new(same_time, vec![1, 1]).is_err());
    }

    #[test]
    fn dense_pixel_preserves_extrema_and_breaks() {
        let mut values = vec![0.; 1024];
        values[110] = 450.;
        values[145] = -19.;
        let mut present = vec![1; 1024];
        present[123] = 0;
        let points = PointColumns::from_columns((0..1024).collect(), values).unwrap();
        let mut s = LineSeries::new(points, present).unwrap();
        let vertices = s.geometry(3, 100);
        assert!(vertices.len() <= 4 * 12);
        assert!(
            vertices
                .as_chunks::<3>()
                .0
                .iter()
                .any(|v| v[1] == 0. && v[2] == 1.)
        );
        assert!(
            vertices
                .as_chunks::<3>()
                .0
                .iter()
                .any(|v| v[1] == 100. && v[2] == 0.)
        );
        assert_eq!(s.extent, [-19., 450.]);
        s.navigate(0.5, 0.25, 0.);
        s.geometry(300, 100);
        assert_eq!(s.extent, [0., 0.]);
    }
}

#[cfg(test)]
#[path = "line_profile.rs"]
mod profile;
