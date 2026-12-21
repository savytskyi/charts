// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Render geometry: the per-chart scene (`Chart`), the versioned buffer
//! protocol, axis ticks and label text. STABLE CONTRACT (ADR-003).

pub mod format;
pub mod legend;
pub mod markers;
pub mod protocol;
pub mod scene;
pub mod text;
pub mod ticks;

#[cfg(test)]
mod event_tests;
#[cfg(test)]
mod tests;

pub use scene::{
    Changes, Chart, ChartError, Layer, Layout, LoadView, MAX_DECIMALS, MAX_LEGEND_TITLE, Region,
    RenderConfig,
};
pub use text::TextMetrics;
