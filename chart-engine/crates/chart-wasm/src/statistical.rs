// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

use chart_core::numeric_axis::NumericAxis;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct StatisticalAxisHandle(NumericAxis);

#[wasm_bindgen]
impl StatisticalAxisHandle {
    #[wasm_bindgen(constructor)]
    pub fn new(
        min: f64,
        max: f64,
        reversed: bool,
        values: Vec<f64>,
    ) -> Result<StatisticalAxisHandle, JsError> {
        NumericAxis::new(min, max, reversed, values)
            .map(Self)
            .map_err(JsError::new)
    }

    pub fn layout_v1(&mut self, size: f64) -> *const f64 {
        self.0.layout(size).as_ptr()
    }

    pub fn ticks(&self, size: f64, min_gap: f64) -> Vec<f64> {
        self.0.ticks(size, min_gap)
    }

    pub fn nearest(&self, y: &Self, count: usize, x: f64, y_px: f64, radius: f64) -> Option<usize> {
        self.0.nearest(&y.0, count, x, y_px, radius)
    }

    pub fn bin(&self, edge_count: usize, x: f64, include_tails: bool) -> Option<usize> {
        self.0.bin(edge_count, x, include_tails)
    }
}
