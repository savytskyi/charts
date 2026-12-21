// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Text metrics supplied by the platform (Canvas measures the loaded chart font
//! once), so label widths and overlap culling are computed deterministically in
//! Rust without a per-frame JS round trip.
//!
//! Width of a string = sum of per-character advances. The renderer draws with
//! kerning off, so the sum matches what is drawn.

/// First and last ASCII code point in the advance table (space … tilde).
pub const FIRST_CHAR: u8 = 0x20;
pub const LAST_CHAR: u8 = 0x7e;
pub const CHAR_COUNT: usize = (LAST_CHAR - FIRST_CHAR + 1) as usize;

#[derive(Clone, PartialEq, Debug)]
pub struct TextMetrics {
    /// Advance in CSS px of `FIRST_CHAR + i`.
    advances: [f32; CHAR_COUNT],
    /// Used for anything outside the table (widest advance).
    fallback: f32,
    pub ascent: f32,
    pub descent: f32,
}

impl TextMetrics {
    /// Placeholder until the platform supplies real metrics: a uniform
    /// 0.6 em advance at `font_px`.
    pub fn uniform(font_px: f32) -> Self {
        TextMetrics {
            advances: [0.6 * font_px; CHAR_COUNT],
            fallback: 0.6 * font_px,
            ascent: 0.8 * font_px,
            descent: 0.2 * font_px,
        }
    }

    /// `None` unless `advances` has exactly [`CHAR_COUNT`] finite, non-negative
    /// entries and ascent/descent are finite and non-negative.
    pub fn new(advances: &[f32], ascent: f32, descent: f32) -> Option<Self> {
        let ok = |v: f32| v.is_finite() && v >= 0.0;
        if advances.len() != CHAR_COUNT || !advances.iter().all(|&a| ok(a)) {
            return None;
        }
        if !(ok(ascent) && ok(descent)) {
            return None;
        }
        let mut a = [0.0; CHAR_COUNT];
        a.copy_from_slice(advances);
        let fallback = a.iter().copied().fold(0.0, f32::max);
        Some(TextMetrics {
            advances: a,
            fallback,
            ascent,
            descent,
        })
    }

    pub fn width(&self, s: &str) -> f32 {
        s.bytes()
            .map(|b| {
                if (FIRST_CHAR..=LAST_CHAR).contains(&b) {
                    self.advances[(b - FIRST_CHAR) as usize]
                } else if b & 0xc0 == 0x80 {
                    0.0 // UTF-8 continuation byte: counted with its lead byte
                } else {
                    self.fallback
                }
            })
            .sum()
    }

    pub fn line_height(&self) -> f32 {
        self.ascent + self.descent
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn width_sums_advances() {
        let mut adv = [5.0f32; CHAR_COUNT];
        adv[(b'1' - FIRST_CHAR) as usize] = 3.0;
        adv[(b'.' - FIRST_CHAR) as usize] = 2.0;
        let m = TextMetrics::new(&adv, 9.0, 3.0).unwrap();
        assert_eq!(m.width("1.1"), 8.0);
        assert_eq!(m.width(""), 0.0);
        // Non-ASCII "é" (2 bytes) counts once at the widest advance.
        assert_eq!(m.width("é"), 5.0);
        assert_eq!(m.line_height(), 12.0);
    }

    #[test]
    fn rejects_bad_tables() {
        assert!(TextMetrics::new(&[1.0; 3], 1.0, 1.0).is_none());
        let mut adv = [1.0f32; CHAR_COUNT];
        adv[4] = f32::NAN;
        assert!(TextMetrics::new(&adv, 1.0, 1.0).is_none());
        assert!(TextMetrics::new(&[1.0; CHAR_COUNT], -1.0, 1.0).is_none());
    }
}
