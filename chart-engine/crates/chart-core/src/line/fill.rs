// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Paired, clipped fill geometry on the comparison viewport.
use super::{Bucket, LineSeries, VisibleRows, index_values, ordinate};
use std::ops::Range;

enum Lower {
    Baseline(f64),
    Column { values: Vec<f64>, tree: Vec<Bucket> },
}

pub(super) struct Fill {
    lower: Lower,
    runs: Vec<Range<usize>>,
}

impl Fill {
    pub(super) fn area(series: &LineSeries, baseline: f64) -> Result<Self, &'static str> {
        if !baseline.is_finite() {
            return Err("Expected a finite area baseline");
        }
        Ok(Self::new(series, Lower::Baseline(baseline)))
    }

    pub(super) fn band(series: &LineSeries, values: Vec<f64>) -> Result<Self, &'static str> {
        if values.len() != series.points.len() {
            return Err("Expected one lower value per band row");
        }
        for (i, &lower) in values.iter().enumerate() {
            if !lower.is_finite() || (series.present[i] == 1 && lower > series.points.value()[i]) {
                return Err(
                    "Expected finite band bounds ordered from lower to upper at present rows",
                );
            }
        }
        let mut tree = vec![Bucket::EMPTY; series.base * 2];
        index_values(series.base, &series.present, &values, &mut tree);
        Ok(Self::new(series, Lower::Column { values, tree }))
    }

    fn new(series: &LineSeries, lower: Lower) -> Self {
        let mut runs = Vec::new();
        let mut start = 0;
        // Only runs with a segment can cover any area.
        for (i, valid) in series.present.iter().copied().chain([0]).enumerate() {
            if valid == 0 {
                if i - start >= 2 {
                    runs.push(start..i);
                }
                start = i + 1;
            }
        }
        Self { lower, runs }
    }

    pub(super) fn extent(&self, series: &mut LineSeries) -> Option<[f64; 2]> {
        let rows = series.visible_rows();
        let [mut min, mut max] = rows.extent?;
        match &self.lower {
            Lower::Baseline(value) => {
                min = min.min(*value);
                max = max.max(*value);
            }
            Lower::Column { values, tree } => {
                if rows.lo < rows.hi {
                    let bucket = series.bucket_for(rows.lo, rows.hi, values, tree);
                    if let Some(&low) = values.get(bucket.low) {
                        min = min.min(low);
                    }
                }
                for (edge, time, row) in [
                    (rows.left, rows.range[0], rows.lo),
                    (rows.right, rows.range[1], rows.hi),
                ] {
                    if edge.is_some() {
                        min = min.min(series.interpolate(values, time, row));
                    }
                }
            }
        }
        Some([min, max])
    }

    fn at(&self, row: usize) -> f64 {
        match &self.lower {
            Lower::Baseline(value) => *value,
            Lower::Column { values, .. } => values[row],
        }
    }

    fn at_edge(&self, series: &LineSeries, time: f64, row: usize) -> f64 {
        match &self.lower {
            Lower::Baseline(value) => *value,
            Lower::Column { values, .. } => series.interpolate(values, time, row),
        }
    }

    pub(super) fn geometry<'a>(&self, s: &'a mut LineSeries, w: u32, h: u32) -> &'a [f64] {
        s.vertices.clear();
        if w == 0 || h == 0 {
            return &s.vertices;
        }
        let VisibleRows {
            range,
            lo,
            hi,
            left,
            right,
            ..
        } = s.visible_rows();
        let first = lo - usize::from(left.is_some());
        let end = hi + usize::from(right.is_some());
        let first_run = self.runs.partition_point(|run| run.end <= first);
        let runs = &self.runs[first_run..];
        let run_count = runs.partition_point(|run| run.start < end);
        let runs = &runs[..run_count];
        // Each pixel group contributes at most six paired samples. A run that
        // begins or ends within a pixel can add its own group in that pixel.
        let groups = (w as usize).saturating_add(1).saturating_add(run_count);
        s.vertices.reserve(
            (end - first)
                .min(groups.saturating_mul(6))
                .saturating_mul(4),
        );
        for run in runs {
            if run.end.min(end).saturating_sub(run.start.max(first)) < 2 {
                continue;
            }
            let mut connect = false;
            if let Some(value) = left.filter(|_| run.contains(&first)) {
                vertex(s, h, 0., value, self.at_edge(s, range[0], lo), connect);
                connect = true;
            }
            let mut i = run.start.max(lo);
            let stop = run.end.min(hi);
            while i < stop {
                let (x, next) = s.pixel_end(i, stop, w);
                if next == i + 1 {
                    vertex(s, h, x, s.points.value()[i], self.at(i), connect);
                    connect = true;
                } else {
                    let upper = s.bucket(i, next);
                    let lower = match &self.lower {
                        Lower::Baseline(_) => upper,
                        Lower::Column { values, tree } => s.bucket_for(i, next, values, tree),
                    };
                    let mut rows = [i, upper.low, upper.high, lower.low, lower.high, next - 1];
                    rows.sort_unstable();
                    let mut previous = None;
                    for row in rows {
                        if previous != Some(row) {
                            let x = s.fraction_at(s.points.time()[row] as f64) * f64::from(w);
                            vertex(s, h, x, s.points.value()[row], self.at(row), connect);
                            connect = true;
                            previous = Some(row);
                        }
                    }
                }
                i = next;
            }
            if let Some(value) = right.filter(|_| run.contains(&(end - 1))) {
                vertex(
                    s,
                    h,
                    f64::from(w),
                    value,
                    self.at_edge(s, range[1], hi),
                    connect,
                );
            }
        }
        &s.vertices
    }
}

fn vertex(s: &mut LineSeries, h: u32, x: f64, value: f64, lower: f64, connect: bool) {
    s.vertices.extend([
        x,
        ordinate(s.extent, value, h),
        ordinate(s.extent, lower, h),
        f64::from(connect),
    ]);
}

#[cfg(test)]
mod tests {
    use super::super::{LineComparison, tests::series};

    #[test]
    fn area_closes_against_its_baseline_on_both_sides_of_an_explicit_gap() {
        let mut chart = LineComparison::default();
        chart.push(
            series(
                &[0, 10, 40, 50, 100],
                &[3., 7., 999., 1., 9.],
                &[1, 1, 0, 1, 1],
            ),
            false,
            true,
        );
        assert!(chart.configure_area(0, f64::INFINITY).is_err());
        chart.configure_area(0, 5.).unwrap();
        chart.autoscale();
        assert_eq!(chart.extent(false), Some([1., 9.]));
        assert_eq!(
            chart.fill_geometry(0, 100, 80),
            &[
                0., 60., 40., 0., 10., 20., 40., 1., 50., 80., 40., 0., 100., 0., 40., 1.,
            ]
        );
        assert_eq!(chart.hit(0.4), Some(40));
        assert_eq!(chart.row(0, 40), Some(2));
        assert!(chart.geometry(0, 100, 80).is_empty());
        chart.navigate(0.4, 0.02, 0.);
        chart.autoscale();
        assert_eq!(chart.extent(false), None);
        assert!(chart.fill_geometry(0, 100, 80).is_empty());
    }

    #[test]
    fn band_interpolates_both_edges_and_shares_the_visible_extent_with_overlays() {
        let mut chart = LineComparison::default();
        chart.push(series(&[0, 100], &[8., 16.], &[1; 2]), false, true);
        for invalid in [vec![2.], vec![2., 17.], vec![2., f64::NAN]] {
            assert!(chart.configure_band(0, invalid).is_err());
        }
        chart.configure_band(0, vec![2., 6.]).unwrap();
        chart.push(series(&[0, 100], &[20., 20.], &[1; 2]), false, true);
        chart.push(series(&[30, 70], &[200., 300.], &[1; 2]), true, true);
        chart.navigate(0.5, 0.4, 0.);
        chart.autoscale();
        let [min, max] = chart.extent(false).unwrap();
        assert!((min - 3.2).abs() < 1e-10);
        assert_eq!(max, 20.);
        assert_eq!(chart.extent(true), Some([200., 300.]));
        assert_eq!(chart.hit(0.5), Some(30));
        assert_eq!(chart.row(0, 30), None);
        chart.set_visible(1, false);
        chart.autoscale();
        let samples = chart.fill_geometry(0, 100, 104);
        assert_eq!(samples.len(), 8);
        for (&word, expected) in samples.iter().zip([0., 32., 104., 0., 100., 0., 88., 1.]) {
            assert!((word - expected).abs() < 1e-10);
        }
        chart.set_visible(0, false);
        chart.autoscale();
        assert_eq!(chart.extent(false), None);
    }

    #[test]
    fn dense_fill_keeps_both_boundaries_and_separate_runs_in_a_single_pixel() {
        let times: Vec<_> = (0..256).collect();
        let mut lower = vec![0.; 256];
        let mut upper = vec![10.; 256];
        let mut mask = vec![1; 256];
        upper[40] = 30.;
        lower[75] = -20.;
        mask[100] = 0;
        let mut chart = LineComparison::default();
        chart.push(series(&times, &upper, &mask), false, true);
        chart.configure_band(0, lower).unwrap();
        chart.autoscale();
        assert_eq!(chart.extent(false), Some([-20., 30.]));
        let (samples, []) = chart.fill_geometry(0, 1, 50).as_chunks::<4>() else {
            panic!("expected whole samples");
        };
        assert!(samples.len() <= 12);
        assert!(samples.iter().any(|v| v[1] == 0.));
        assert!(samples.iter().any(|v| v[2] == 50.));
        assert_eq!(samples.iter().filter(|v| v[3] == 0.).count(), 2);
        let second = samples.iter().position(|v| v[0] > 100. / 255.).unwrap();
        assert_eq!(samples[second][3], 0.);
        assert_eq!(samples[second][0], 101. / 255.);
    }

    #[test]
    fn regions_extend_the_time_domain_and_clip_without_synthesizing_rows() {
        let mut chart = LineComparison::default();
        chart.push(series(&[10, 20], &[2., 4.], &[1; 2]), false, true);
        chart.add_region(0, 25).unwrap();
        chart.add_region(50, 100).unwrap();
        assert!(chart.add_region(80, 80).is_err());
        assert!(chart.add_region(50, i64::MAX).is_err());
        assert_eq!(chart.viewport().unwrap().range, [0., 100.]);
        chart.navigate(0.5, 0.5, 0.);
        assert_eq!(chart.viewport().unwrap().range, [25., 75.]);
        chart.autoscale();
        assert_eq!(chart.extent(false), None);
        assert_eq!(chart.hit(0.5), None);
        assert_eq!(chart.region_geometry(100), &[0., 0., 50., 50.]);
    }
}
