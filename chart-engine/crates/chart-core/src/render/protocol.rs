// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Render geometry protocol v3: layout constants and the buffer writer.
//!
//! STABLE CONTRACT (ADR-003; v2 adds the overlay LEGEND section, ADR-004; v3
//! adds EVENT_MARKERS to main and EVENT_TIP to the overlay, ADR-005).
//! Any change to the layout below bumps
//! [`PROTOCOL_VERSION`] and needs an ADR plus updated contract tests (Rust and
//! the TS reader's golden-buffer test).
//!
//! A layer buffer is a contiguous little-endian array of 32-bit words; each word
//! is a `u32` or an `f32` (stored via `to_bits`) depending on the field.
//!
//! ```text
//! Header (HEADER_WORDS = 8)
//!   0 MAGIC  1 PROTOCOL_VERSION  2 layer  3 seq  4 total_words
//!   5 section_count  6 flags (0)  7 reserved (0)
//! Directory: section_count × [kind, count, stride_words, offset_words]
//! Sections at their offsets, in directory order.
//! ```
//!
//! All coordinates are f32 CSS px relative to the canvas top-left. The renderer
//! applies DPR and device-pixel snapping (ADR-003).

/// "BTRG" read as little-endian bytes `B T R G`.
pub const MAGIC: u32 = u32::from_le_bytes(*b"BTRG");
pub const PROTOCOL_VERSION: u32 = 3;
pub const HEADER_WORDS: usize = 8;
pub const DIR_ENTRY_WORDS: usize = 4;

/// Layer ids (header word 2).
pub const LAYER_MAIN: u32 = 0;
pub const LAYER_OVERLAY: u32 = 1;

/// Section kinds. 32 and up are reserved for drawings / hit-test ids.
pub mod kind {
    pub const FRAME: u32 = 1;
    pub const GRID_H: u32 = 2;
    pub const GRID_V: u32 = 3;
    pub const PRICE_BARS: u32 = 4;
    pub const VOLUME: u32 = 5;
    pub const LAST_PRICE: u32 = 6;
    pub const LABELS: u32 = 7;
    /// UTF-8 bytes; `count` = byte length, `stride_words` = 0, padded to a word.
    pub const TEXT: u32 = 8;
    pub const CROSSHAIR: u32 = 9;
    /// OHLCV legend (overlay, v2): 0 or 1 record; its text is in LABELS.
    pub const LEGEND: u32 = 10;
    /// Release-event markers (main, v3): one record per drawn marker or group.
    pub const EVENT_MARKERS: u32 = 11;
    /// Hovered event tooltip (overlay, v3): 0 or 1 record; its text is in LABELS.
    pub const EVENT_TIP: u32 = 12;
}

/// Record strides in words.
pub mod stride {
    pub const FRAME: u32 = 16;
    pub const GRID_H: u32 = 2;
    pub const GRID_V: u32 = 2;
    pub const PRICE_BARS: u32 = 6;
    pub const VOLUME: u32 = 3;
    pub const LAST_PRICE: u32 = 2;
    pub const LABELS: u32 = 9;
    pub const TEXT: u32 = 0;
    pub const CROSSHAIR: u32 = 5;
    pub const LEGEND: u32 = 9;
    pub const EVENT_MARKERS: u32 = 6;
    pub const EVENT_TIP: u32 = 10;
}

/// Section order per layer (directory order; also write order).
pub const MAIN_SECTIONS: [u32; 9] = [
    kind::FRAME,
    kind::GRID_H,
    kind::GRID_V,
    kind::PRICE_BARS,
    kind::VOLUME,
    kind::LAST_PRICE,
    kind::EVENT_MARKERS,
    kind::LABELS,
    kind::TEXT,
];
pub const OVERLAY_SECTIONS: [u32; 6] = [
    kind::FRAME,
    kind::CROSSHAIR,
    kind::LEGEND,
    kind::EVENT_TIP,
    kind::LABELS,
    kind::TEXT,
];

/// FRAME record word indices.
pub mod frame {
    pub const CSS_W: usize = 0;
    pub const CSS_H: usize = 1;
    pub const DPR: usize = 2;
    pub const PLOT_X: usize = 3;
    pub const PLOT_Y: usize = 4;
    pub const PLOT_W: usize = 5;
    pub const PLOT_H: usize = 6;
    pub const PRICE_AXIS_X: usize = 7;
    pub const PRICE_AXIS_W: usize = 8;
    pub const TIME_AXIS_Y: usize = 9;
    pub const TIME_AXIS_H: usize = 10;
    /// CSS px per bar.
    pub const BAR_SPACING: usize = 11;
    /// u32, odd, ≥ 1: candle body / OHLC-bar total width / volume bar width.
    pub const BODY_WIDTH_DEV: usize = 12;
    /// u32: [`super::style`].
    pub const PRICE_STYLE: usize = 13;
    /// Bottom of the volume histogram (= plot bottom).
    pub const VOLUME_BASE_Y: usize = 14;
    /// u32: [`super::frame_flags`].
    pub const FLAGS: usize = 15;
}

/// FRAME `PRICE_STYLE` values.
pub mod style {
    pub const CANDLE: u32 = 0;
    pub const OHLC_BAR: u32 = 1;
    pub const RANGE: u32 = 2;
}

pub mod frame_flags {
    pub const HAS_DATA: u32 = 1;
    /// Some visible bar is outside the UTC-offset table: its time labels are omitted.
    pub const TZ_UNCOVERED: u32 = 1 << 1;
    /// Log/percent requested but showing linear.
    pub const FALLBACK: u32 = 1 << 2;
    pub const RANGE_MANUAL: u32 = 1 << 3;
}

/// Direction in bits 0–1 of PRICE_BARS / VOLUME / LAST_PRICE flags.
pub mod dir {
    pub const FLAT: u32 = 0;
    pub const UP: u32 = 1;
    pub const DOWN: u32 = 2;
    pub const MASK: u32 = 3;
}

pub mod bar_flags {
    /// The record aggregates more than one bar (LOD bucket).
    pub const AGGREGATED: u32 = 1 << 2;
}

pub mod volume_flags {
    /// Some bars in the bucket have missing volume: the value is a partial sum.
    pub const PARTIAL: u32 = 1 << 2;
}

pub mod crosshair_flags {
    pub const V_LINE: u32 = 1;
    pub const H_LINE: u32 = 1 << 1;
    /// x snapped to a bar center.
    pub const SNAPPED: u32 = 1 << 2;
}

/// LEGEND record (stride 9): `[first lo, first hi, last lo, last hi, flags,
/// box_x, box_y, box_w, box_h]`. `first..=last` are the bars summarised (one bar,
/// or the LOD bucket drawn under the crosshair); the box encloses every legend
/// label (fixed per layout, independent of the hovered bar).
pub mod legend {
    pub const FIRST_LO: usize = 0;
    pub const FIRST_HI: usize = 1;
    pub const LAST_LO: usize = 2;
    pub const LAST_HI: usize = 3;
    pub const FLAGS: usize = 4;
    pub const BOX_X: usize = 5;
    pub const BOX_Y: usize = 6;
    pub const BOX_W: usize = 7;
    pub const BOX_H: usize = 8;
}

/// LEGEND `flags`: bar direction (close vs open) in bits 0–1 ([`dir`]), then:
pub mod legend_flags {
    /// The crosshair is on a bar; otherwise the legend shows the latest bar.
    pub const HOVERED: u32 = 1 << 2;
    /// More than one bar (LOD bucket).
    pub const AGGREGATED: u32 = 1 << 3;
    /// Some bars lack volume: the volume is a partial sum.
    pub const VOLUME_PARTIAL: u32 = 1 << 4;
    /// No bar in the range has volume (shown as `n/a`, never 0).
    pub const VOLUME_MISSING: u32 = 1 << 5;
    /// Some bar has inconsistent O/H/L/C (e.g. close above high).
    pub const SUSPECT: u32 = 1 << 6;
    /// No previous close (first bar), or it is 0 for the percent: change shown as `--`.
    pub const NO_CHANGE: u32 = 1 << 7;
    /// The series has no volume column: no volume field.
    pub const NO_VOLUME_COLUMN: u32 = 1 << 8;
}

/// LABELS `style` word: kind in bits 0–7, align in bits 8–9, extra in 16–23
/// (time-tick weight, or direction for the last-price label).
pub mod label {
    pub const PRICE_TICK: u32 = 1;
    pub const TIME_TICK: u32 = 2;
    pub const LAST_PRICE: u32 = 3;
    pub const CROSSHAIR_PRICE: u32 = 4;
    pub const CROSSHAIR_TIME: u32 = 5;
    /// Legend symbol (v2).
    pub const LEGEND_TITLE: u32 = 6;
    /// Legend interval and field keys (`O`, `H`, `L`, `C`, `Vol`), muted.
    pub const LEGEND_KEY: u32 = 7;
    /// Legend value; extra = [`super::dir`] for its color.
    pub const LEGEND_VALUE: u32 = 8;
    /// Legend badge; extra = [`super::badge`].
    pub const LEGEND_BADGE: u32 = 9;
    /// Event marker glyph (main, v3): `E` or the group size; centered in the
    /// marker box; extra = 1 when the marker is filled (observed).
    pub const MARKER_GLYPH: u32 = 10;
    /// Event tooltip title (overlay, v3); extra = 1 observed, 2 estimate only.
    pub const TIP_TITLE: u32 = 11;
    /// Event tooltip key column, muted.
    pub const TIP_KEY: u32 = 12;
    /// Event tooltip value.
    pub const TIP_VALUE: u32 = 13;
    pub const KIND_MASK: u32 = 0xff;
    pub const ALIGN_SHIFT: u32 = 8;
    pub const ALIGN_LEFT: u32 = 0;
    pub const ALIGN_CENTER: u32 = 1;
    pub const ALIGN_RIGHT: u32 = 2;
    pub const EXTRA_SHIFT: u32 = 16;
}

/// LEGEND_BADGE extra values.
pub mod badge {
    /// `N bars` (aggregated bucket).
    pub const BARS: u32 = 1;
    /// `partial vol`.
    pub const PARTIAL_VOLUME: u32 = 2;
    /// `suspect`.
    pub const SUSPECT: u32 = 3;
}

/// EVENT_MARKERS record (stride 6): `[x, y, size, flags, first, count]`. The
/// marker is a circle of diameter `size` centered at (x, y), drawn clipped to
/// the plot above the price bars and below the last-price line. `first..first +
/// count` are event indices (load order) in the group, oldest first; a group is
/// drawn at its latest member's bar, so no member is ever drawn before release.
pub mod marker {
    pub const X: usize = 0;
    pub const Y: usize = 1;
    pub const SIZE: usize = 2;
    pub const FLAGS: usize = 3;
    pub const FIRST: usize = 4;
    pub const COUNT: usize = 5;
}

pub mod marker_flags {
    /// Some member is an observed (reported) value: filled. Otherwise hollow.
    pub const OBSERVED: u32 = 1;
    /// More than one event (overlapping markers merged).
    pub const GROUPED: u32 = 1 << 1;
    /// In the first empty slot right of the last bar (released after the last
    /// bar, or not released yet). The x position makes no time claim.
    pub const AFTER_LAST_BAR: u32 = 1 << 2;
}

/// EVENT_TIP record (stride 10): `[first, count, flags, marker x, marker y,
/// marker size, box x, box y, box w, box h]`. `flags` = [`marker_flags`] of the
/// hovered marker plus [`tip_flags`]. The renderer fills the box, rings the
/// marker, then draws the TIP_* labels (all inside the box), clipped to the plot.
pub mod tip {
    pub const FIRST: usize = 0;
    pub const COUNT: usize = 1;
    pub const FLAGS: usize = 2;
    pub const MARKER_X: usize = 3;
    pub const MARKER_Y: usize = 4;
    pub const MARKER_SIZE: usize = 5;
    pub const BOX_X: usize = 6;
    pub const BOX_Y: usize = 7;
    pub const BOX_W: usize = 8;
    pub const BOX_H: usize = 9;
}

pub mod tip_flags {
    /// The pointer is on the marker itself (otherwise the crosshair's bar or
    /// LOD bucket contains one of the group's bars).
    pub const POINTER: u32 = 1 << 8;
}

/// No hovered bar (CROSSHAIR hover index words).
pub const NO_INDEX: u32 = u32::MAX;

/// Writes one layer buffer into a reused `Vec<u32>`. No allocation once the
/// vector has grown to its working size.
pub(crate) struct Writer<'a> {
    w: &'a mut Vec<u32>,
    sections: usize,
    current: usize,
    start: usize,
    count: u32,
}

impl<'a> Writer<'a> {
    pub fn begin(w: &'a mut Vec<u32>, layer: u32, seq: u32, kinds: &[u32]) -> Self {
        w.clear();
        w.extend_from_slice(&[
            MAGIC,
            PROTOCOL_VERSION,
            layer,
            seq,
            0,
            kinds.len() as u32,
            0,
            0,
        ]);
        for &k in kinds {
            w.extend_from_slice(&[k, 0, 0, 0]);
        }
        Writer {
            w,
            sections: kinds.len(),
            current: usize::MAX,
            start: 0,
            count: 0,
        }
    }

    fn dir(&self, i: usize) -> usize {
        HEADER_WORDS + i * DIR_ENTRY_WORDS
    }

    /// Starts section `i` (directory order) with records of `stride` words.
    pub fn section(&mut self, i: usize, stride: u32) {
        debug_assert!(i < self.sections && (self.current == usize::MAX || i == self.current + 1));
        self.current = i;
        self.start = self.w.len();
        self.count = 0;
        let d = self.dir(i);
        self.w[d + 2] = stride;
        self.w[d + 3] = self.start as u32;
    }

    pub fn f(&mut self, v: f32) {
        self.w.push(v.to_bits());
    }
    pub fn u(&mut self, v: u32) {
        self.w.push(v);
    }
    /// Ends a record.
    pub fn rec(&mut self) {
        self.count += 1;
    }

    /// Writes `bytes` as the current (TEXT) section.
    pub fn bytes(&mut self, bytes: &[u8]) {
        for chunk in bytes.chunks(4) {
            let mut b = [0u8; 4];
            b[..chunk.len()].copy_from_slice(chunk);
            self.w.push(u32::from_le_bytes(b));
        }
        self.count = bytes.len() as u32;
    }

    pub fn end_section(&mut self) {
        let d = self.dir(self.current);
        self.w[d + 1] = self.count;
        debug_assert!({
            let stride = self.w[d + 2] as usize;
            stride == 0 || self.w.len() - self.start == stride * self.count as usize
        });
    }

    pub fn finish(self) {
        debug_assert_eq!(self.current + 1, self.sections);
        self.w[4] = self.w.len() as u32;
    }
}
