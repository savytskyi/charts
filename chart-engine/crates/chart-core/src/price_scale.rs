// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Vertical price scale: price ↔ y for linear, log and percent modes; autoscale;
//! manual range after axis drag.
//!
//! STABLE CONTRACT (ADR-002).
//!
//! The visible range is stored in *scale space* `u`:
//! linear `u = p`, log `u = ln p`, percent `u = 100·(p/ref − 1)` where `ref` is
//! the close of the first bar whose center is visible. `y(u) = (hi − u)/(hi − lo)·height`
//! (y grows downward, plot-local CSS px).
//!
//! **Fallbacks.** Log with any visible O/H/L/C ≤ 0, or percent with a reference
//! close ≤ 0, falls back to linear. The requested mode is kept and returns
//! automatically once the condition clears. [`PriceUpdate::fallback_changed`]
//! fires once per flip, never per frame.

use crate::series::{OhlcvColumns, PriceExtent};
use crate::time_scale::VisibleBars;
use std::fmt;
use std::ops::Range;

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum PriceMode {
    Linear,
    Log,
    Percent,
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum Fallback {
    /// Log requested, but a visible O/H/L/C is ≤ 0.
    LogNonPositive,
    /// Percent requested, but the reference close is ≤ 0.
    PercentInvalidReference,
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum RangeMode {
    /// Range fits the visible bars' O/H/L/C extent + margins on every update.
    Auto,
    /// Range set by the user (axis drag); kept in u-space until `set_auto`.
    Manual,
}

/// Data access for autoscale. `OhlcvColumns` implements it with an
/// O(visible bars) scan; the LOD pyramid will implement it in O(buckets).
pub trait PriceData {
    /// Min/max over **all four** of O/H/L/C (suspect bars stay in range).
    fn price_extent(&self, range: Range<usize>) -> Option<PriceExtent>;
    fn close(&self, i: usize) -> Option<f64>;
}

impl PriceData for OhlcvColumns {
    fn price_extent(&self, range: Range<usize>) -> Option<PriceExtent> {
        OhlcvColumns::price_extent(self, range)
    }
    fn close(&self, i: usize) -> Option<f64> {
        OhlcvColumns::close(self).get(i).copied()
    }
}

#[derive(Copy, Clone, PartialEq, Debug)]
pub struct PriceScaleConfig {
    /// Fraction of plot height kept empty above the highest visible price.
    pub top_margin: f64,
    /// Fraction of plot height kept empty below the lowest visible price.
    pub bottom_margin: f64,
}

impl Default for PriceScaleConfig {
    fn default() -> Self {
        PriceScaleConfig {
            top_margin: 0.08,
            bottom_margin: 0.08,
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum PriceScaleError {
    /// Margins must be finite, ≥ 0 and sum to < 1.
    InvalidConfig,
    /// Height must be finite and ≥ 0.
    InvalidHeight,
}

impl fmt::Display for PriceScaleError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            PriceScaleError::InvalidConfig => "invalid price scale configuration",
            PriceScaleError::InvalidHeight => "height must be finite and non-negative",
        })
    }
}

impl std::error::Error for PriceScaleError {}

/// Discrete changes for the UI. React re-renders only when a flag is set.
#[must_use]
#[derive(Copy, Clone, PartialEq, Eq, Debug, Default)]
pub struct PriceUpdate {
    pub fallback_changed: bool,
}

// Natural logs of the smallest positive subnormal and largest finite f64.
const LOG_MIN: f64 = -744.4400719213812;
const LOG_MAX: f64 = 709.782712893384;

/// Converts a log range endpoint back to a representable positive price.
pub(crate) fn log_price(u: f64) -> f64 {
    u.exp().clamp(f64::from_bits(1), f64::MAX)
}

/// Smallest allowed manual span relative to the range magnitude.
const MIN_REL_SPAN: f64 = 1e-12;

/// Vertical viewport state.
#[derive(Clone, PartialEq, Debug)]
pub struct PriceScale {
    cfg: PriceScaleConfig,
    mode: PriceMode,
    fallback: Option<Fallback>,
    height: f64,
    range_mode: RangeMode,
    /// Visible u-range, margins included. Invariant: `lo < hi`, both finite.
    lo: f64,
    hi: f64,
    /// Percent base (close of the first centered visible bar).
    reference: Option<f64>,
}

impl PriceScale {
    pub fn new(
        cfg: PriceScaleConfig,
        mode: PriceMode,
        height: f64,
    ) -> Result<Self, PriceScaleError> {
        let m_ok = |m: f64| m.is_finite() && m >= 0.0;
        if !(m_ok(cfg.top_margin)
            && m_ok(cfg.bottom_margin)
            && cfg.top_margin + cfg.bottom_margin < 1.0)
        {
            return Err(PriceScaleError::InvalidConfig);
        }
        if !(height.is_finite() && height >= 0.0) {
            return Err(PriceScaleError::InvalidHeight);
        }
        Ok(PriceScale {
            cfg,
            mode,
            fallback: None,
            height,
            range_mode: RangeMode::Auto,
            lo: 0.0,
            hi: 1.0,
            reference: None,
        })
    }

    // ── queries ─────────────────────────────────────────────────────────

    /// Requested mode.
    pub fn mode(&self) -> PriceMode {
        self.mode
    }
    /// Mode actually used for mapping (Linear while a fallback is active).
    pub fn effective_mode(&self) -> PriceMode {
        if self.fallback.is_some() {
            PriceMode::Linear
        } else {
            self.mode
        }
    }
    pub fn fallback(&self) -> Option<Fallback> {
        self.fallback
    }
    pub fn range_mode(&self) -> RangeMode {
        self.range_mode
    }
    pub fn height(&self) -> f64 {
        self.height
    }
    /// Percent-mode reference close, once known.
    pub fn reference(&self) -> Option<f64> {
        self.reference
    }
    /// Visible range in scale space `(lo, hi)`.
    pub fn u_range(&self) -> (f64, f64) {
        (self.lo, self.hi)
    }

    // ── transforms ──────────────────────────────────────────────────────

    fn price_to_u(&self, p: f64) -> Option<f64> {
        if !p.is_finite() {
            return None;
        }
        let u = match self.effective_mode() {
            PriceMode::Linear => p,
            PriceMode::Log if p > 0.0 => p.ln(),
            PriceMode::Log => return None,
            PriceMode::Percent => {
                let r = self.reference?;
                if p >= 0.0 {
                    100.0 * ((p - r) / r)
                } else {
                    100.0 * (p / r - 1.0)
                }
            }
        };
        u.is_finite().then_some(u)
    }

    fn u_to_price(&self, u: f64) -> Option<f64> {
        let p = match self.effective_mode() {
            PriceMode::Linear => u,
            PriceMode::Log if (LOG_MIN..=LOG_MAX).contains(&u) => log_price(u),
            PriceMode::Log => return None,
            PriceMode::Percent => self.reference?.mul_add(u / 100.0, self.reference?),
        };
        p.is_finite().then_some(p)
    }

    pub(crate) fn u_to_y(&self, u: f64) -> f64 {
        (self.hi - u) / (self.hi - self.lo) * self.height
    }

    fn y_to_u(&self, y: f64) -> f64 {
        if y == self.height {
            self.lo
        } else {
            self.hi - y / self.height * (self.hi - self.lo)
        }
    }

    pub fn price_to_y(&self, p: f64) -> Option<f64> {
        let y = self.u_to_y(self.price_to_u(p)?);
        y.is_finite().then_some(y)
    }

    pub fn y_to_price(&self, y: f64) -> Option<f64> {
        if !(y.is_finite() && self.height > 0.0) {
            return None;
        }
        self.u_to_price(self.y_to_u(y))
    }

    // ── updates ─────────────────────────────────────────────────────────

    /// Recompute reference, fallback and (in Auto) the range from the visible
    /// bars. O(cost of `data.price_extent`). Call after every view change.
    pub fn update(&mut self, data: &impl PriceData, visible: Option<VisibleBars>) -> PriceUpdate {
        let Some(v) = visible else {
            return PriceUpdate::default();
        };
        let Some(extent) = data.price_extent(v.first..v.last.saturating_add(1)) else {
            return PriceUpdate::default();
        };
        let (fallback, reference) = match self.mode {
            PriceMode::Linear => (None, None),
            PriceMode::Log => (
                (extent.min <= 0.0).then_some(Fallback::LogNonPositive),
                None,
            ),
            PriceMode::Percent => match data.close(v.first_centered()) {
                Some(r) if r.is_finite() && r > 0.0 => (None, Some(r)),
                _ => (Some(Fallback::PercentInvalidReference), None),
            },
        };
        let changed = fallback != self.fallback;
        self.fallback = fallback;
        self.reference = reference;
        if changed {
            // The u-space changed meaning; a manual range in it is meaningless.
            self.range_mode = RangeMode::Auto;
        }
        if self.range_mode == RangeMode::Auto {
            self.autoscale(extent);
        }
        PriceUpdate {
            fallback_changed: changed,
        }
    }

    fn autoscale(&mut self, extent: PriceExtent) {
        let (Some(mut umin), Some(mut umax)) =
            (self.price_to_u(extent.min), self.price_to_u(extent.max))
        else {
            return;
        };
        if umax - umin <= 0.0 {
            // Flat range: pad the axis only (data untouched).
            let pad = match self.effective_mode() {
                PriceMode::Linear if umin != 0.0 => (umin.abs() * 0.01).max(f64::from_bits(1)),
                PriceMode::Linear => 1.0,
                PriceMode::Log => 0.01,
                PriceMode::Percent => 1.0,
            };
            umin = (umin - pad).max(-f64::MAX);
            umax = (umax + pad).min(f64::MAX);
        }
        let inner = 1.0 - self.cfg.top_margin - self.cfg.bottom_margin;
        let total = (umax - umin) / inner;
        let (lo, hi) = (
            (umin - self.cfg.bottom_margin * total).max(-f64::MAX),
            (umax + self.cfg.top_margin * total).min(f64::MAX),
        );
        self.set_range(lo, hi, RangeMode::Auto);
    }

    fn set_range(&mut self, mut lo: f64, mut hi: f64, mode: RangeMode) {
        if self.effective_mode() == PriceMode::Log {
            lo = lo.clamp(LOG_MIN, LOG_MAX);
            hi = hi.clamp(LOG_MIN, LOG_MAX);
        }
        let span = hi - lo;
        let min_span = if mode == RangeMode::Manual {
            MIN_REL_SPAN * lo.abs().max(hi.abs()).max(1.0)
        } else {
            0.0
        };
        if span.is_finite() && span > min_span {
            self.lo = lo;
            self.hi = hi;
            self.range_mode = mode;
        }
    }

    /// Switch mode; the range returns to Auto (u-spaces differ). Takes effect
    /// on the next `update`.
    pub fn set_mode(&mut self, mode: PriceMode) {
        if mode != self.mode {
            self.mode = mode;
            self.range_mode = RangeMode::Auto;
        }
    }

    pub fn set_height(&mut self, height: f64) {
        if height.is_finite() && height >= 0.0 {
            self.height = height;
        }
    }

    /// "Auto" button / price-axis double-click. Range refits on next `update`.
    pub fn set_auto(&mut self) {
        self.range_mode = RangeMode::Auto;
    }

    /// Vertical zoom around `anchor_y` (`factor` > 1 zooms in). Switches to Manual.
    pub fn zoom_axis(&mut self, anchor_y: f64, factor: f64) {
        if !(anchor_y.is_finite() && factor.is_finite() && factor > 0.0 && self.height > 0.0) {
            return;
        }
        let anchor_y = anchor_y.clamp(0.0, self.height);
        let a = self.y_to_u(anchor_y);
        let (lo, hi) = (a - (a - self.lo) / factor, a + (self.hi - a) / factor);
        self.set_range(lo, hi, RangeMode::Manual);
    }

    /// Vertical pan; positive `dy` drags content down. Switches to Manual.
    pub fn pan_axis(&mut self, dy: f64) {
        if !(dy.is_finite() && self.height > 0.0) {
            return;
        }
        let mut du = dy / self.height * (self.hi - self.lo);
        if self.effective_mode() == PriceMode::Log {
            du = du.clamp((LOG_MIN - self.lo).min(0.0), (LOG_MAX - self.hi).max(0.0));
        }
        self.set_range(self.lo + du, self.hi + du, RangeMode::Manual);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logarithmic_range_stays_representable_through_repeated_navigation() {
        let Ok(mut scale) = PriceScale::new(PriceScaleConfig::default(), PriceMode::Log, 120.0)
        else {
            panic!("valid scale");
        };
        for factor in [0.5, 2.0, f64::MIN_POSITIVE] {
            for _ in 0..100 {
                scale.zoom_axis(60.0, factor);
                for y in [0.0, 60.0, 120.0] {
                    assert!(
                        scale
                            .y_to_price(y)
                            .is_some_and(|p| p > 0.0 && p.is_finite())
                    );
                }
            }
        }
        scale.pan_axis(f64::MAX);
        scale.pan_axis(-f64::MAX);
        let (lo, hi) = scale.u_range();
        assert!(lo >= LOG_MIN && hi <= LOG_MAX && hi > lo);
        let before = scale.u_range();
        scale.zoom_axis(0.0, f64::INFINITY);
        scale.pan_axis(f64::NAN);
        assert_eq!(scale.u_range(), before);
        assert_eq!(scale.y_to_price(f64::INFINITY), None);
        scale.autoscale(PriceExtent {
            min: f64::from_bits(1),
            max: f64::MAX,
        });
        assert_eq!(scale.u_range(), (LOG_MIN, LOG_MAX));
    }
}
