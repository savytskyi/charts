// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Horizontal time scale: bar index ↔ x, pan, zoom, right edge, follow-latest.
//!
//! STABLE CONTRACT (ADR-002).
//!
//! **Logical-bar mode.** Every bar occupies one slot of `spacing` CSS px, so
//! overnight/weekend/holiday gaps and DST shifts take no space. A *logical
//! position* `L` is bar-index space: integer `k` is the center of bar `k`.
//! `x(L) = width + (L − L_right) · spacing`, with x in plot-local CSS px
//! (0 = left edge of the plot, `width` = right edge). DPR and device-pixel
//! rounding belong to the renderer.
//!
//! **Time anchoring.** The right edge is stored as a [`BarPos`] (start time of an
//! existing bar + fractional bars), never as a raw index, so prepending older
//! history never moves the view.
//!
//! **Cost.** Every method is O(log n) (binary search) with no allocation, except
//! where noted. `times` is always `OhlcvColumns::time()`: strictly increasing.

use crate::time::UtcMillis;
use std::fmt;

/// How horizontal space is allocated.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum HorizontalMode {
    /// One slot per bar; gaps removed.
    LogicalBars,
    /// x proportional to elapsed time. Not implemented yet: `TimeScale::new`
    /// returns [`TimeScaleError::Unsupported`].
    RealTime,
}

/// Canonical horizontal coordinate: the start time of an existing bar plus a
/// fractional bar offset (0 = that bar's center). Stable under prepend.
#[derive(Copy, Clone, PartialEq, Debug)]
pub struct BarPos {
    pub time: UtcMillis,
    pub offset: f64,
}

#[derive(Copy, Clone, PartialEq, Debug)]
pub struct TimeScaleConfig {
    /// CSS px per bar. Low enough that a long daily history fits one screen
    /// ("show all"); sub-pixel rendering is the LOD layer's job.
    pub min_spacing: f64,
    pub max_spacing: f64,
    pub default_spacing: f64,
    /// Whitespace after the latest bar in the default view, in bars.
    pub right_margin_bars: f64,
    /// Pan/zoom can't push data off-screen beyond this many bars remaining.
    pub min_visible_bars: u32,
}

impl Default for TimeScaleConfig {
    fn default() -> Self {
        TimeScaleConfig {
            min_spacing: 0.01,
            max_spacing: 50.0,
            default_spacing: 6.0,
            right_margin_bars: 5.0,
            min_visible_bars: 2,
        }
    }
}

impl TimeScaleConfig {
    pub fn validate(&self) -> Result<(), TimeScaleError> {
        let ok = self.min_spacing.is_finite()
            && self.max_spacing.is_finite()
            && self.default_spacing.is_finite()
            && self.right_margin_bars.is_finite()
            && self.min_spacing > 0.0
            && self.min_spacing <= self.default_spacing
            && self.default_spacing <= self.max_spacing
            && self.right_margin_bars >= 0.0
            && self.min_visible_bars >= 1;
        if ok {
            Ok(())
        } else {
            Err(TimeScaleError::InvalidConfig)
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum TimeScaleError {
    InvalidConfig,
    /// Width must be non-negative with a finite logical span at minimum spacing.
    InvalidWidth,
    /// Requested mode isn't implemented yet.
    Unsupported,
}

impl fmt::Display for TimeScaleError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            TimeScaleError::InvalidConfig => "invalid time scale configuration",
            TimeScaleError::InvalidWidth => "width must be non-negative with a finite logical span",
            TimeScaleError::Unsupported => "horizontal mode not supported yet",
        })
    }
}

impl std::error::Error for TimeScaleError {}

/// Which bar a timestamp maps to.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum TimeSnap {
    /// The bar containing `t` (last bar starting at or before `t`). Crosshair.
    AtOrBefore,
    /// First bar starting at or after `t`. Release-aligned overlays: a 16:05
    /// release lands on the next session's first bar, never earlier.
    AtOrAfter,
}

/// Bars at least partially visible (centers within half a bar of the plot).
#[derive(Copy, Clone, PartialEq, Debug)]
pub struct VisibleBars {
    pub first: usize,
    /// Inclusive.
    pub last: usize,
    /// Logical position at x = 0.
    pub left: f64,
    /// Logical position at x = width.
    pub right: f64,
}

impl VisibleBars {
    /// First bar whose center is inside the plot (falls back to `first`).
    /// Percent-mode reference.
    pub fn first_centered(&self) -> usize {
        let c = self.left.ceil();
        if c > self.first as f64 && c <= self.last as f64 {
            c as usize
        } else {
            self.first
        }
    }
}

/// Result of a view change.
#[must_use]
#[derive(Copy, Clone, PartialEq, Eq, Debug, Default)]
pub struct Moved {
    /// Pan limits altered the requested position.
    pub clamped: bool,
}

/// Resolved per-frame affine transform: O(1) per conversion, no lookups.
#[derive(Copy, Clone, PartialEq, Debug)]
pub struct XTransform {
    right: f64,
    spacing: f64,
    width: f64,
}

impl XTransform {
    pub fn logical_to_x(&self, l: f64) -> f64 {
        self.width + (l - self.right) * self.spacing
    }
    pub fn x_to_logical(&self, x: f64) -> f64 {
        self.right + (x - self.width) / self.spacing
    }
    pub fn spacing(&self) -> f64 {
        self.spacing
    }
    /// Logical position at the right edge.
    pub fn right(&self) -> f64 {
        self.right
    }
}

/// Last bar starting at or before `t`.
pub fn index_at_or_before(times: &[i64], t: UtcMillis) -> Option<usize> {
    times.partition_point(|&x| x <= t.0).checked_sub(1)
}

/// First bar starting at or after `t`.
pub fn index_at_or_after(times: &[i64], t: UtcMillis) -> Option<usize> {
    let p = times.partition_point(|&x| x < t.0);
    (p < times.len()).then_some(p)
}

/// Horizontal viewport state.
#[derive(Clone, PartialEq, Debug)]
pub struct TimeScale {
    cfg: TimeScaleConfig,
    mode: HorizontalMode,
    width: f64,
    spacing: f64,
    /// Logical position at x = width; `None` while there is no data.
    right: Option<BarPos>,
    follow_latest: bool,
}

impl TimeScale {
    pub fn new(
        cfg: TimeScaleConfig,
        mode: HorizontalMode,
        width: f64,
    ) -> Result<Self, TimeScaleError> {
        cfg.validate()?;
        if mode != HorizontalMode::LogicalBars {
            return Err(TimeScaleError::Unsupported);
        }
        if !Self::valid_width(&cfg, width) {
            return Err(TimeScaleError::InvalidWidth);
        }
        Ok(TimeScale {
            cfg,
            mode,
            width,
            spacing: cfg.default_spacing,
            right: None,
            follow_latest: false,
        })
    }

    // ── internals ───────────────────────────────────────────────────────

    pub(crate) fn valid_width(cfg: &TimeScaleConfig, width: f64) -> bool {
        width >= 0.0 && (width / cfg.min_spacing).is_finite()
    }

    fn clamp_spacing(&self, s: f64) -> f64 {
        s.clamp(self.cfg.min_spacing, self.cfg.max_spacing)
    }

    /// Logical position of a `BarPos`. If that exact time is gone (data
    /// replaced), the first bar at/after it is used (last bar if none).
    fn resolve(times: &[i64], p: BarPos) -> Option<f64> {
        let last = times.len().checked_sub(1)?;
        let i = times.partition_point(|&x| x < p.time.0).min(last);
        Some(i as f64 + p.offset)
    }

    fn to_pos(times: &[i64], l: f64) -> Option<BarPos> {
        if !l.is_finite() {
            return None;
        }
        let last = times.len().checked_sub(1)?;
        let j = l.round().clamp(0.0, last as f64);
        Some(BarPos {
            time: UtcMillis(times[j as usize]),
            offset: l - j,
        })
    }

    fn right_logical(&self, times: &[i64]) -> Option<f64> {
        Self::resolve(times, self.right?)
    }

    /// Allowed range of the right-edge logical position: at least
    /// `min(min_visible_bars, n)` bars stay on screen.
    fn limits(&self, n: usize) -> (f64, f64) {
        let k = (self.cfg.min_visible_bars as usize).min(n) as f64;
        let lo = k - 1.0;
        let hi = (n as f64 - k) + self.width / self.spacing;
        (lo.min(hi), lo.max(hi))
    }

    fn latest_visible(&self, n: usize, right: f64) -> bool {
        let last = n as f64 - 1.0;
        last <= right && last >= right - self.width / self.spacing
    }

    /// Clamp, store, recompute follow. The only writer of `right`.
    fn apply(&mut self, times: &[i64], requested: f64) -> Moved {
        let n = times.len();
        if n == 0 {
            self.right = None;
            self.follow_latest = false;
            return Moved::default();
        }
        if requested.is_nan() {
            return Moved::default();
        }
        let (lo, hi) = self.limits(n);
        let l = requested.clamp(lo, hi);
        self.right = Self::to_pos(times, l);
        self.follow_latest = self.latest_visible(n, l);
        Moved {
            clamped: l != requested,
        }
    }

    // ── data lifecycle ──────────────────────────────────────────────────

    /// New data set: default spacing, latest bar + right margin in view.
    pub fn reset(&mut self, times: &[i64]) {
        self.spacing = self.cfg.default_spacing;
        self.scroll_to_latest(times);
    }

    /// `count` bars were appended. The view follows only if the latest bar was
    /// visible, keeping the right margin constant. Prepends need no call.
    pub fn on_appended(&mut self, times: &[i64], count: usize) {
        match self.right_logical(times) {
            None => self.reset(times),
            Some(l) if self.follow_latest => {
                let _ = self.apply(times, l + count as f64);
            }
            Some(_) => {}
        }
    }

    // ── input ───────────────────────────────────────────────────────────

    /// Positive `dx` drags content right (earlier bars come into view).
    pub fn pan(&mut self, times: &[i64], dx_px: f64) -> Moved {
        match self.right_logical(times) {
            Some(l) if dx_px.is_finite() => self.apply(times, l - dx_px / self.spacing),
            _ => Moved::default(),
        }
    }

    /// Multiply spacing by `factor` (> 1 zooms in), clamped to the spacing
    /// limits, keeping the logical position under `anchor_x` fixed (unless pan
    /// limits clamp, reported in `Moved`).
    pub fn zoom(&mut self, times: &[i64], anchor_x: f64, factor: f64) -> Moved {
        let Some(l) = self.right_logical(times) else {
            return Moved::default();
        };
        if !(anchor_x.is_finite() && factor.is_finite() && factor > 0.0) {
            return Moved::default();
        }
        let next = self.clamp_spacing(self.spacing * factor);
        if next == self.spacing {
            return Moved::default();
        }
        let dx = anchor_x - self.width;
        let requested = l + (dx / self.spacing - dx / next);
        if requested.is_nan() {
            return Moved::default();
        }
        self.spacing = next;
        self.apply(times, requested)
    }

    /// Right edge stays fixed.
    pub fn set_width(&mut self, times: &[i64], width: f64) -> Moved {
        if !Self::valid_width(&self.cfg, width) {
            return Moved::default();
        }
        self.width = width;
        match self.right_logical(times) {
            Some(l) => self.apply(times, l),
            None => Moved::default(),
        }
    }

    /// Latest bar + right margin at the right edge; spacing unchanged.
    pub fn scroll_to_latest(&mut self, times: &[i64]) {
        let target = times.len() as f64 - 1.0 + self.cfg.right_margin_bars;
        let _ = self.apply(times, target);
    }

    /// "All" range / time-axis double-click: spacing = width / (n + margin),
    /// clamped, then scroll to latest.
    pub fn fit_all(&mut self, times: &[i64]) {
        let slots = times.len() as f64 + self.cfg.right_margin_bars;
        if slots > 0.0 {
            self.spacing = self.clamp_spacing(self.width / slots);
        }
        self.scroll_to_latest(times);
    }

    // ── queries ─────────────────────────────────────────────────────────

    pub fn config(&self) -> &TimeScaleConfig {
        &self.cfg
    }
    pub fn mode(&self) -> HorizontalMode {
        self.mode
    }
    pub fn spacing(&self) -> f64 {
        self.spacing
    }
    pub fn width(&self) -> f64 {
        self.width
    }
    pub fn follow_latest(&self) -> bool {
        self.follow_latest
    }
    pub fn right_edge(&self) -> Option<BarPos> {
        self.right
    }

    pub fn transform(&self, times: &[i64]) -> Option<XTransform> {
        Some(XTransform {
            right: self.right_logical(times)?,
            spacing: self.spacing,
            width: self.width,
        })
    }

    pub fn visible_bars(&self, times: &[i64]) -> Option<VisibleBars> {
        let right = self.right_logical(times)?;
        let left = right - self.width / self.spacing;
        let last_idx = (times.len() - 1) as f64;
        let first = (left - 0.5).ceil().max(0.0);
        let last = (right + 0.5).floor().min(last_idx);
        (first <= last).then_some(VisibleBars {
            first: first as usize,
            last: last as usize,
            left,
            right,
        })
    }

    // ── conversions: the only time ↔ x authority ────────────────────────

    pub fn pos_to_x(&self, times: &[i64], p: BarPos) -> Option<f64> {
        Some(
            self.transform(times)?
                .logical_to_x(Self::resolve(times, p)?),
        )
    }

    pub fn x_to_pos(&self, times: &[i64], x: f64) -> Option<BarPos> {
        if !x.is_finite() {
            return None;
        }
        Self::to_pos(times, self.transform(times)?.x_to_logical(x))
    }

    /// Center x of the bar selected by `snap`.
    pub fn time_to_x(&self, times: &[i64], t: UtcMillis, snap: TimeSnap) -> Option<f64> {
        let i = match snap {
            TimeSnap::AtOrBefore => index_at_or_before(times, t)?,
            TimeSnap::AtOrAfter => index_at_or_after(times, t)?,
        };
        Some(self.transform(times)?.logical_to_x(i as f64))
    }

    /// Nearest bar; `None` in whitespace (more than half a bar outside the data).
    pub fn x_to_index(&self, times: &[i64], x: f64) -> Option<usize> {
        if !x.is_finite() {
            return None;
        }
        let i = self.transform(times)?.x_to_logical(x).round();
        (i >= 0.0 && i <= (times.len() - 1) as f64).then_some(i as usize)
    }

    /// Start time of the nearest bar; `None` in whitespace (no extrapolation in v1).
    pub fn x_to_time(&self, times: &[i64], x: f64) -> Option<UtcMillis> {
        self.x_to_index(times, x).map(|i| UtcMillis(times[i]))
    }
}
