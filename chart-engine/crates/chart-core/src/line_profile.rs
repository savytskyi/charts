// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Timing diagnostics for the same pixel partition, extent tree and vertex writer used on zoom.
use super::*;
use std::{hint::black_box, time::Instant};

#[test]
#[ignore = "release-mode line LOD and projection microbenchmark"]
#[allow(clippy::print_stdout, clippy::unwrap_used)]
fn profile_line_stages() {
    let mut lines: Vec<_> = [1, 2, 7]
        .into_iter()
        .map(|step| {
            let rows = (0..1_000_000).step_by(step);
            let points = PointColumns::from_columns(
                rows.clone().map(|i| i * 60000 + step as i64).collect(),
                rows.clone()
                    .enumerate()
                    .map(|(j, _)| (j % 997) as f64)
                    .collect(),
            )
            .unwrap();
            LineSeries::new(
                points,
                rows.enumerate()
                    .map(|(j, _)| u8::from(j % 991 != 0))
                    .collect(),
            )
            .unwrap()
        })
        .collect();
    let width = 1200;
    let mut view = lines[0].viewport;
    let mut samples = [Vec::new(), Vec::new(), Vec::new()];
    let mut groups = Vec::with_capacity(width as usize + 8);
    for iteration in 0..101 {
        view.navigate(0.4, if iteration % 2 == 0 { 0.8 } else { 1.25 }, 0.);
        let mut elapsed = [std::time::Duration::ZERO; 3];
        for line in &mut lines {
            line.viewport = view;
            let start = Instant::now();
            let rows = line.visible_rows();
            line.extent = rows.extent.unwrap();
            elapsed[0] += start.elapsed();

            groups.clear();
            let start = Instant::now();
            let mut i = rows.lo;
            while i < rows.hi {
                let (x, stop) = line.pixel_end(i, rows.hi, width);
                let bucket = (stop > i + 1).then(|| line.bucket(i, stop));
                groups.push((i, stop, x, bucket));
                i = stop;
            }
            elapsed[1] += start.elapsed();

            line.vertices.clear();
            let start = Instant::now();
            let mut connect = rows.left.is_some();
            if let Some(v) = rows.left {
                line.vertex(0., v, 554, false);
            }
            for &(i, stop, x, bucket) in black_box(&groups) {
                if let Some(bucket) = bucket {
                    line.emit_group(i, stop, bucket, width, 554, connect);
                } else if line.present[i] != 0 {
                    line.vertex(x, line.points.value()[i], 554, connect);
                }
                connect = line.present[stop - 1] != 0;
            }
            if let Some(v) = rows.right {
                line.vertex(width.into(), v, 554, connect);
            }
            black_box(&line.vertices);
            elapsed[2] += start.elapsed();
        }
        if iteration != 0 {
            for (sample, duration) in samples.iter_mut().zip(elapsed) {
                sample.push(duration);
            }
        }
    }
    for (label, mut times) in ["extent", "pixel partition and LOD", "vertex emission"]
        .into_iter()
        .zip(samples)
    {
        times.sort_unstable();
        println!(
            "{label} p50 {:?} p95 {:?} p99 {:?}",
            times[49], times[94], times[98]
        );
    }
}
