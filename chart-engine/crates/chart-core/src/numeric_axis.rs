// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Linear projection and hit testing for prepared statistical marks.
use crate::render::ticks::{PriceTickParams, StepMemory, linear_ticks};

pub(crate) fn linear_pixel(value: f64, start: f64, end: f64, size: f64) -> f64 {
    (value - start) / (end - start) * size
}

pub struct NumericAxis {
    min: f64,
    max: f64,
    reversed: bool,
    values: Vec<f64>,
    pixels: Vec<f64>,
}

impl NumericAxis {
    pub fn new(min: f64, max: f64, reversed: bool, values: Vec<f64>) -> Result<Self, &'static str> {
        if !(min < max && (max - min).is_finite()) {
            return Err("Expected finite, increasing statistical axis bounds");
        }
        if values
            .iter()
            .any(|v| !v.is_nan() && !(min..=max).contains(v))
        {
            return Err("Expected coordinates inside the statistical axis bounds");
        }
        Ok(Self {
            min,
            max,
            reversed,
            pixels: Vec::with_capacity(values.len()),
            values,
        })
    }

    fn project(&self, value: f64, size: f64) -> f64 {
        if self.reversed {
            linear_pixel(value, self.max, self.min, size)
        } else {
            linear_pixel(value, self.min, self.max, size)
        }
    }

    pub fn layout(&mut self, size: f64) -> &[f64] {
        self.pixels.clear();
        for &value in &self.values {
            self.pixels.push(self.project(value, size));
        }
        &self.pixels
    }

    /// Pairs of tick values and pixel positions.
    pub fn ticks(&self, size: f64, min_gap: f64) -> Vec<f64> {
        let mut values = Vec::new();
        let span = self.max - self.min;
        // Keep the step generator inside its representable exponent and integer ranges.
        let exponent = span.log10();
        if (-280.0..=280.0).contains(&exponent) && self.min.abs().max(self.max.abs()) / span < 1e10
        {
            linear_ticks(
                self.min,
                self.max,
                size.min(min_gap * 100.0),
                10_f64.powi(exponent.floor() as i32 - 8),
                &PriceTickParams {
                    min_gap,
                    keep_lo: 1.0,
                    keep_hi: 1.0,
                },
                &mut StepMemory::default(),
                &mut values,
            );
        }
        values.retain(|v| (self.min..=self.max).contains(v));
        if values.is_empty() {
            values.extend([self.min, self.max]);
        }
        values
            .into_iter()
            .flat_map(|v| [v, self.project(v, size)])
            .collect()
    }

    pub fn nearest(
        &self,
        y: &Self,
        count: usize,
        x_px: f64,
        y_px: f64,
        radius: f64,
    ) -> Option<usize> {
        if !radius.is_finite() || radius < 0.0 || !x_px.is_finite() || !y_px.is_finite() {
            return None;
        }
        let mut distance = radius;
        let mut index = None;
        for (i, (&x, &y)) in self.pixels.iter().zip(&y.pixels).take(count).enumerate() {
            let d = (x - x_px).hypot(y - y_px);
            // Later equally close observations are painted on top.
            if d <= distance {
                index = Some(i);
                distance = d;
            }
        }
        index
    }

    /// The leading values are ascending bin edges. Interior edges belong to
    /// the bin on their right. The final edge belongs to the last bin.
    pub fn bin(&self, edge_count: usize, px: f64, include_tails: bool) -> Option<usize> {
        let edges = self.pixels.get(..edge_count)?;
        let direction = if self.reversed { -1.0 } else { 1.0 };
        let px = px * direction;
        if edges.len() < 2 || !px.is_finite() {
            return None;
        }
        if !include_tails
            && !(edges[0] * direction..=edges[edges.len() - 1] * direction).contains(&px)
        {
            return None;
        }
        Some(
            edges
                .partition_point(|&edge| edge * direction <= px)
                .saturating_sub(1)
                .min(edges.len() - 2),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::NumericAxis;

    #[test]
    fn fractional_marks_ticks_and_two_dimensional_hit_testing() {
        let mut x = NumericAxis::new(-1.0, 3.0, false, vec![0.5, 0.5, f64::NAN]).unwrap();
        let mut y = NumericAxis::new(0.0, 100.0, true, vec![25.0, 75.0, 50.0]).unwrap();
        assert_eq!(&x.layout(400.0)[..2], [150.0, 150.0]);
        assert_eq!(y.layout(200.0), [150.0, 50.0, 100.0]);
        assert_eq!(x.nearest(&y, 3, 152.0, 54.0, 8.0), Some(1));
        assert_eq!(x.nearest(&y, 3, 150.0, 100.0, 8.0), None);
        assert!(
            x.ticks(400.0, 80.0)
                .as_chunks::<2>()
                .0
                .contains(&[0.0, 100.0])
        );
        assert!(NumericAxis::new(0.0, 1.0, false, vec![2.0]).is_err());
        assert!(NumericAxis::new(-f64::MAX, f64::MAX, false, vec![]).is_err());
    }

    #[test]
    fn reversed_bins_and_large_distances() {
        let mut x = NumericAxis::new(0.0, 4.0, true, vec![0.0, 1.0, 4.0]).unwrap();
        x.layout(40.0);
        assert_eq!(x.bin(3, 35.0, false), Some(0));
        assert_eq!(x.bin(3, 30.0, false), Some(1));
        assert_eq!(x.bin(3, -1.0, false), None);
        assert_eq!(x.bin(3, -1.0, true), Some(1));
        assert_eq!(x.nearest(&x, 3, 40.0, 40.0, -1.0), None);
        assert_eq!(x.nearest(&x, 3, f64::MAX, f64::MAX, 1e200), None);
    }

    #[test]
    fn unequal_bins_use_explicit_edges_with_optional_open_tails() {
        let mut x = NumericAxis::new(-4.0, 6.0, false, vec![-3.0, -1.0, 0.0, 4.0]).unwrap();
        assert_eq!(x.layout(100.0), [10.0, 30.0, 40.0, 80.0]);
        assert_eq!(x.bin(4, 9.0, false), None);
        assert_eq!(x.bin(4, 9.0, true), Some(0));
        assert_eq!(x.bin(4, 29.0, false), Some(0));
        assert_eq!(x.bin(4, 30.0, false), Some(1));
        assert_eq!(x.bin(4, 80.0, false), Some(2));
        assert_eq!(x.bin(4, 81.0, false), None);
        assert_eq!(x.bin(4, 81.0, true), Some(2));
    }
}
