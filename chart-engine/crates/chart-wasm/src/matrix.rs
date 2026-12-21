// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

use chart_core::matrix::MatrixAxis;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct MatrixAxisHandle {
    axis: MatrixAxis,
    words: usize,
    values: Vec<f64>,
    projected: Vec<f64>,
}

#[wasm_bindgen]
impl MatrixAxisHandle {
    #[wasm_bindgen(constructor)]
    pub fn new(count: usize, coordinates: Vec<f64>) -> Result<MatrixAxisHandle, JsError> {
        let axis = MatrixAxis::new(count, coordinates).map_err(JsError::new)?;
        Ok(Self {
            axis,
            words: 0,
            values: Vec::new(),
            projected: Vec::new(),
        })
    }

    pub fn reset(&mut self) {
        self.axis.reset();
    }

    pub fn navigate(&mut self, anchor: f64, factor: f64, shift: f64) {
        self.axis.navigate(anchor, factor, shift);
    }

    pub fn reveal(&mut self, index: usize) {
        self.axis.reveal(index);
    }

    pub fn hit(&self, fraction: f64) -> Option<usize> {
        self.axis.hit(fraction)
    }

    pub fn range(&self) -> Vec<f64> {
        self.axis.range().into()
    }

    pub fn load_projection(&mut self, values: Vec<f64>) {
        self.projected = Vec::with_capacity(values.len());
        self.values = values;
    }

    /// Borrow one projected coordinate per requested column. NaN encodes a gap.
    pub fn project_v1(&mut self, size: f64, first: usize, count: usize) -> *const f64 {
        let first = first.min(self.values.len());
        let end = first.saturating_add(count).min(self.values.len());
        self.projected.clear();
        self.projected.extend(
            self.values[first..end]
                .iter()
                .map(|&value| self.axis.project(value, size)),
        );
        self.projected.as_ptr()
    }

    pub fn geometry_v1(&mut self, size: f64) -> *const f64 {
        let geometry = self.axis.geometry(size);
        self.words = geometry.len();
        geometry.as_ptr()
    }

    pub fn words(&self) -> usize {
        self.words
    }

    pub fn first(&self) -> usize {
        self.axis.first()
    }
}
