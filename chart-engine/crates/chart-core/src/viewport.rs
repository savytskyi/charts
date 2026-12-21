// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Viewport: a time scale and a price scale kept consistent. Every operation
//! runs the time-scale change, then re-runs the price update (autoscale,
//! reference, fallback), and reports discrete changes for the UI.
//!
//! STABLE CONTRACT (ADR-002).

use crate::price_scale::{PriceData, PriceMode, PriceScale};
use crate::time_scale::{Moved, TimeScale};

/// Discrete changes from one viewport operation. The controller forwards these
/// to React only when a flag is set (never per frame).
#[must_use]
#[derive(Copy, Clone, PartialEq, Eq, Debug, Default)]
pub struct ViewChange {
    /// Pan limits altered the requested position.
    pub clamped: bool,
    /// `TimeScale::follow_latest` flipped ("scroll to latest" button).
    pub follow_changed: bool,
    /// `PriceScale::fallback` flipped (log/percent unavailable notice).
    pub fallback_changed: bool,
}

#[derive(Clone, PartialEq, Debug)]
pub struct Viewport {
    time: TimeScale,
    price: PriceScale,
}

/// Data the viewport needs: bar times plus price access.
pub trait ViewportData: PriceData {
    fn times(&self) -> &[i64];
}

impl ViewportData for crate::series::OhlcvColumns {
    fn times(&self) -> &[i64] {
        self.time()
    }
}

impl Viewport {
    pub fn new(time: TimeScale, price: PriceScale) -> Self {
        Viewport { time, price }
    }

    pub fn time(&self) -> &TimeScale {
        &self.time
    }
    pub fn price(&self) -> &PriceScale {
        &self.price
    }

    fn finish(
        &mut self,
        data: &impl ViewportData,
        moved: Moved,
        follow_before: bool,
    ) -> ViewChange {
        let visible = self.time.visible_bars(data.times());
        let p = self.price.update(data, visible);
        ViewChange {
            clamped: moved.clamped,
            follow_changed: self.time.follow_latest() != follow_before,
            fallback_changed: p.fallback_changed,
        }
    }

    pub fn reset(&mut self, data: &impl ViewportData) -> ViewChange {
        let f = self.time.follow_latest();
        self.time.reset(data.times());
        self.finish(data, Moved::default(), f)
    }

    pub fn fit_all(&mut self, data: &impl ViewportData) -> ViewChange {
        let f = self.time.follow_latest();
        self.time.fit_all(data.times());
        self.finish(data, Moved::default(), f)
    }

    pub fn scroll_to_latest(&mut self, data: &impl ViewportData) -> ViewChange {
        let f = self.time.follow_latest();
        self.time.scroll_to_latest(data.times());
        self.finish(data, Moved::default(), f)
    }

    pub fn on_appended(&mut self, data: &impl ViewportData, count: usize) -> ViewChange {
        let f = self.time.follow_latest();
        self.time.on_appended(data.times(), count);
        self.finish(data, Moved::default(), f)
    }

    /// After `OhlcvColumns::prepend` the view is unchanged (time-anchored);
    /// only the price update runs (cheap; no-op unless data in view changed).
    pub fn on_prepended(&mut self, data: &impl ViewportData) -> ViewChange {
        let f = self.time.follow_latest();
        self.finish(data, Moved::default(), f)
    }

    pub fn pan(&mut self, data: &impl ViewportData, dx_px: f64) -> ViewChange {
        let f = self.time.follow_latest();
        let m = self.time.pan(data.times(), dx_px);
        self.finish(data, m, f)
    }

    pub fn zoom(&mut self, data: &impl ViewportData, anchor_x: f64, factor: f64) -> ViewChange {
        let f = self.time.follow_latest();
        let m = self.time.zoom(data.times(), anchor_x, factor);
        self.finish(data, m, f)
    }

    /// Right edge stays fixed.
    pub fn resize(&mut self, data: &impl ViewportData, width: f64, height: f64) -> ViewChange {
        let f = self.time.follow_latest();
        self.price.set_height(height);
        let m = self.time.set_width(data.times(), width);
        self.finish(data, m, f)
    }

    pub fn set_price_mode(&mut self, data: &impl ViewportData, mode: PriceMode) -> ViewChange {
        let f = self.time.follow_latest();
        self.price.set_mode(mode);
        self.finish(data, Moved::default(), f)
    }

    pub fn set_price_auto(&mut self, data: &impl ViewportData) -> ViewChange {
        let f = self.time.follow_latest();
        self.price.set_auto();
        self.finish(data, Moved::default(), f)
    }

    pub fn zoom_price_axis(
        &mut self,
        data: &impl ViewportData,
        anchor_y: f64,
        factor: f64,
    ) -> ViewChange {
        let f = self.time.follow_latest();
        self.price.zoom_axis(anchor_y, factor);
        self.finish(data, Moved::default(), f)
    }

    pub fn pan_price_axis(&mut self, data: &impl ViewportData, dy: f64) -> ViewChange {
        let f = self.time.follow_latest();
        self.price.pan_axis(dy);
        self.finish(data, Moved::default(), f)
    }
}
