// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Axis layout for moderate-density matrices. Coordinates are ordered in screen order.

#[derive(Debug)]
pub struct MatrixAxis {
    centers: Vec<f64>,
    edges: Vec<f64>,
    direction: f64,
    min_span: f64,
    start: f64,
    end: f64,
    first: usize,
    geometry: Vec<f64>,
}

impl MatrixAxis {
    /// Empty coordinates select equally spaced categories. Numeric coordinates must
    /// be finite and strictly monotonic. Midpoints separate consecutive cells.
    pub fn new(count: usize, coordinates: Vec<f64>) -> Result<Self, &'static str> {
        if count == 0 || (!coordinates.is_empty() && coordinates.len() != count) {
            return Err("Expected a nonempty matrix axis with matching coordinates");
        }
        let mut centers = if coordinates.is_empty() {
            (0..count).map(|i| i as f64).collect()
        } else {
            coordinates
        };
        let direction = if centers.len() > 1 && centers[0] > centers[1] {
            -1.0
        } else {
            1.0
        };
        for value in &mut centers {
            *value *= direction;
        }
        if centers.iter().any(|x| !x.is_finite()) || centers.windows(2).any(|p| p[0] >= p[1]) {
            return Err("Expected finite, strictly monotonic matrix coordinates");
        }
        let (first_pad, last_pad) = if count == 1 {
            (0.5, 0.5)
        } else {
            (
                (centers[1] - centers[0]) / 2.0,
                (centers[count - 1] - centers[count - 2]) / 2.0,
            )
        };
        let start = centers[0] - first_pad;
        let end = centers[count - 1] + last_pad;
        let mut edges = Vec::with_capacity(count + 1);
        edges.push(start);
        edges.extend(centers.windows(2).map(|p| p[0].midpoint(p[1])));
        edges.push(end);
        let min_span = edges
            .windows(2)
            .map(|p| p[1] - p[0])
            .fold(f64::INFINITY, f64::min);
        let span = end - start;
        if !min_span.is_finite()
            || min_span <= 0.0
            || !span.is_finite()
            || centers
                .iter()
                .zip(edges.windows(2))
                .any(|(&center, edge)| !(edge[0] < center && center < edge[1]))
        {
            return Err("Unrepresentable matrix axis bounds");
        }
        // A dense cluster can have much finer cells than the rest of its axis.
        // Keep every reachable viewport representable after panning away from it.
        let min_span = min_span
            .max(start.abs().max(end.abs()) * (2.0 * f64::EPSILON))
            .min(span);
        Ok(Self {
            centers,
            edges,
            direction,
            min_span,
            start,
            end,
            first: 0,
            geometry: Vec::with_capacity(count * 3),
        })
    }

    pub fn reset(&mut self) {
        self.start = self.edges[0];
        self.end = self.edges[self.centers.len()];
    }

    /// Zoom and pan in screen fractions. A factor of two doubles magnification.
    pub fn navigate(&mut self, anchor: f64, factor: f64, shift: f64) {
        if !anchor.is_finite() || !factor.is_finite() || factor <= 0.0 || !shift.is_finite() {
            return;
        }
        let lo = self.edges[0];
        let hi = self.edges[self.centers.len()];
        let old = self.end - self.start;
        let span = (old / factor).clamp(self.min_span, hi - lo);
        let anchor = anchor.clamp(0.0, 1.0);
        self.start =
            (self.start + ((old - span) * anchor + shift * old)).clamp(lo, (hi - span).max(lo));
        self.end = (self.start + span).min(hi);
    }

    pub fn reveal(&mut self, index: usize) {
        if let Some(&point) = self.centers.get(index) {
            let span = self.end - self.start;
            if point < self.start || point >= self.end {
                let shift = (point - self.start) / span - 0.5;
                self.navigate(0.5, 1.0, shift);
            }
        }
    }

    pub fn range(&self) -> [f64; 2] {
        [self.start * self.direction, self.end * self.direction]
    }

    pub fn hit(&self, fraction: f64) -> Option<usize> {
        if !(0.0..1.0).contains(&fraction) {
            return None;
        }
        let position = self.start + fraction * (self.end - self.start);
        let index = self
            .edges
            .partition_point(|&edge| edge <= position)
            .saturating_sub(1);
        Some(index.min(self.centers.len() - 1))
    }

    /// Contiguous triples of clipped leading/trailing edges and the unclipped center.
    pub fn geometry(&mut self, size: f64) -> &[f64] {
        self.geometry.clear();
        self.first = self.hit(0.0).unwrap_or(0);
        let end = self
            .edges
            .partition_point(|&edge| edge < self.end)
            .min(self.centers.len());
        let pixel =
            |value: f64| crate::numeric_axis::linear_pixel(value, self.start, self.end, size);
        for i in self.first..end {
            self.geometry.extend([
                pixel(self.edges[i].max(self.start)),
                pixel(self.edges[i + 1].min(self.end)),
                pixel(self.centers[i]),
            ]);
        }
        &self.geometry
    }

    pub fn first(&self) -> usize {
        self.first
    }

    pub fn project(&self, value: f64, size: f64) -> f64 {
        // Reject values beyond the full domain. A zoomed viewport clips the line.
        let value = value * self.direction;
        if !(self.edges[0]..=self.edges[self.centers.len()]).contains(&value) {
            return f64::NAN;
        }
        crate::numeric_axis::linear_pixel(value, self.start, self.end, size)
    }
}

#[cfg(test)]
mod tests {
    use super::MatrixAxis;

    #[test]
    fn irregular_descending_edges_match_hits_and_prices() {
        let mut axis = MatrixAxis::new(3, vec![80.0, 74.0, 72.0]).unwrap();
        assert_eq!(axis.range(), [83.0, 71.0]);
        for (&actual, expected) in axis
            .geometry(120.0)
            .iter()
            .zip([0.0, 60.0, 30.0, 60.0, 100.0, 90.0, 100.0, 120.0, 110.0])
        {
            assert!((actual - expected).abs() < 1e-12);
        }
        assert_eq!(axis.hit(0.5), Some(1));
        assert_eq!(axis.hit(1.0), None);
        assert_eq!(axis.project(76.0, 120.0), 70.0);
        assert!(axis.project(90.0, 120.0).is_nan());
    }

    #[test]
    fn category_navigation_keeps_anchor_and_clips_edges() {
        let mut axis = MatrixAxis::new(10, vec![]).unwrap();
        axis.navigate(0.25, 2.0, 0.0);
        assert_eq!(axis.range(), [0.75, 5.75]);
        assert_eq!(axis.hit(0.25), Some(2));
        assert_eq!(&axis.geometry(100.0)[..3], [0.0, 15.0, 5.0]);
        assert_eq!(axis.first(), 1);
        axis.reveal(9);
        assert_eq!(axis.range(), [4.5, 9.5]);
        axis.reset();
        assert_eq!(axis.range(), [-0.5, 9.5]);
        assert!(MatrixAxis::new(3, vec![1.0, 2.0, 1.0]).is_err());
        assert!(MatrixAxis::new(1, vec![f64::NAN]).is_err());
    }

    #[test]
    fn ascending_zoomed_axis_can_pan_from_dense_to_sparse_coordinates() {
        let mut axis = MatrixAxis::new(4, vec![0.0, 0.001, 0.002, 1e20]).unwrap();
        axis.navigate(0.0, 1e30, 0.0);
        axis.reveal(3);
        assert!(axis.range()[0] < axis.range()[1]);
        let geometry = axis.geometry(200.0);
        assert_eq!(geometry.len(), 3);
        assert!(geometry.iter().all(|x| x.is_finite()));
        assert_eq!(axis.hit(0.5), Some(3));
    }
}
