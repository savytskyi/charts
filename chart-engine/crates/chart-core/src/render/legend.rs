// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! OHLCV legend (ADR-004): the values for one bar or LOD bucket, the bounds that
//! fix every value slot's width for a loaded series, and the slot layout.
//!
//! Width stability: each value is right-aligned in a slot whose width is computed
//! from the series bounds with the widest digit of the font, so moving the
//! crosshair never moves or resizes anything. The layout depends only on the
//! plot width, the text metrics, the title and the bounds.
//!
//! Values are never invented: missing volume is `n/a`, a missing previous close
//! gives `--` for the change, and suspect bars show their raw O/H/L/C plus a flag.

use super::format;
use super::text::TextMetrics;
use crate::series::OhlcvColumns;

/// Values summarised for bars `first..=last`.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct LegendValues {
    pub first: usize,
    /// Inclusive.
    pub last: usize,
    /// Open of bar `first`.
    pub open: f64,
    /// Raw maximum of the bars' highs (not the drawn all-four extreme).
    pub high: f64,
    /// Raw minimum of the bars' lows.
    pub low: f64,
    /// Close of bar `last`.
    pub close: f64,
    /// Sum of the volumes present; `None` without a volume column or when no bar has one.
    pub volume: Option<f64>,
    /// Bars without volume.
    pub volume_missing: u32,
    pub has_volume_column: bool,
    /// `close[last] - close[first - 1]`; `None` on the first bar.
    pub change: Option<f64>,
    /// `change / |close[first - 1]| · 100`; `None` without a previous close or when it is 0.
    pub change_pct: Option<f64>,
    /// Some bar has O/H/L/C that contradict each other.
    pub suspect: bool,
}

/// A bar is suspect when its high/low don't enclose its open and close.
pub fn is_suspect(o: f64, h: f64, l: f64, c: f64) -> bool {
    !(l <= o.min(c) && h >= o.max(c))
}

/// Legend values for bars `first..=last`; `None` if the range is empty or out of
/// bounds. O(last − first + 1): a bucket covers at most a few device px of bars.
pub fn values(cols: &OhlcvColumns, first: usize, last: usize) -> Option<LegendValues> {
    if first > last || last >= cols.len() {
        return None;
    }
    let (o, h, l, c) = (cols.open(), cols.high(), cols.low(), cols.close());
    let mut high = f64::NEG_INFINITY;
    let mut low = f64::INFINITY;
    let mut suspect = false;
    for i in first..=last {
        high = high.max(h[i]);
        low = low.min(l[i]);
        suspect |= is_suspect(o[i], h[i], l[i], c[i]);
    }
    let (volume, volume_missing) = match cols.volume() {
        None => (None, (last - first + 1) as u32),
        Some(v) => {
            let mut sum = 0.0;
            let mut missing = 0u32;
            for &x in &v[first..=last] {
                if x.is_nan() {
                    missing += 1;
                } else {
                    sum += x;
                }
            }
            let all_missing = missing as usize == last - first + 1;
            ((!all_missing).then_some(sum), missing)
        }
    };
    let prev = first.checked_sub(1).map(|i| c[i]);
    let change = prev.map(|p| c[last] - p);
    let change_pct = match (change, prev) {
        (Some(d), Some(p)) if p != 0.0 => Some(100.0 * d / p.abs()),
        _ => None,
    };
    Some(LegendValues {
        first,
        last,
        open: o[first],
        high,
        low,
        close: c[last],
        volume,
        volume_missing,
        has_volume_column: cols.volume().is_some(),
        change,
        change_pct,
        suspect,
    })
}

/// Series-wide bounds of every legend value, computed once per load (O(n)).
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct LegendBounds {
    /// Integer digits of the largest |price| at the display precision.
    pub price_int_digits: usize,
    /// Some price is negative (the slot reserves a minus sign).
    pub price_negative: bool,
    /// Integer digits of the largest possible |change| (max close − min close).
    pub change_int_digits: usize,
    /// Integer digits of the largest possible |change %|.
    pub pct_int_digits: usize,
    pub has_volume: bool,
    /// Sum of all volumes: no bucket can exceed it.
    pub volume_total: f64,
    /// Digits of the bar count (`N bars` badge).
    pub bars_digits: usize,
    pub decimals: u8,
}

/// Integer digits of `|v|` once formatted at `decimals` (rounding included).
fn int_digits(v: f64, decimals: u8) -> usize {
    let mut s = String::new();
    format::price(&mut s, v.abs(), decimals);
    s.split('.').next().map_or(1, str::len)
}

impl LegendBounds {
    pub fn compute(cols: &OhlcvColumns, decimals: u8) -> Self {
        let mut abs_max = 0f64;
        let mut negative = false;
        for col in [cols.open(), cols.high(), cols.low(), cols.close()] {
            for &p in col {
                abs_max = abs_max.max(p.abs());
                negative |= p < 0.0;
            }
        }
        let mut c_min = f64::INFINITY;
        let mut c_max = f64::NEG_INFINITY;
        let mut c_abs_min_nonzero = f64::INFINITY;
        for &c in cols.close() {
            c_min = c_min.min(c);
            c_max = c_max.max(c);
            if c != 0.0 {
                c_abs_min_nonzero = c_abs_min_nonzero.min(c.abs());
            }
        }
        let range = if cols.is_empty() { 0.0 } else { c_max - c_min };
        let pct_max = if c_abs_min_nonzero.is_finite() {
            100.0 * range / c_abs_min_nonzero
        } else {
            0.0
        };
        let volume_total = cols
            .volume()
            .map_or(0.0, |v| v.iter().filter(|x| !x.is_nan()).sum());
        LegendBounds {
            price_int_digits: int_digits(abs_max, decimals),
            price_negative: negative,
            change_int_digits: int_digits(range, decimals),
            pct_int_digits: int_digits(pct_max, 2),
            has_volume: cols.volume().is_some(),
            volume_total,
            bars_digits: cols.len().max(1).to_string().len(),
            decimals,
        }
    }
}

/// Width of `template` where every digit counts as the font's widest digit and
/// `+` counts as the wider of `+` and `-`.
pub fn template_width(m: &TextMetrics, template: &str) -> f32 {
    let digit = (b'0'..=b'9')
        .map(|d| m.width(std::str::from_utf8(&[d]).unwrap_or("0")))
        .fold(0.0, f32::max);
    let sign = m.width("+").max(m.width("-"));
    let mut buf = [0u8; 4];
    template
        .chars()
        .map(|ch| match ch {
            '0'..='9' => digit,
            '+' => sign,
            _ => m.width(ch.encode_utf8(&mut buf)),
        })
        .sum()
}

fn number_template(sign: bool, int: usize, decimals: usize) -> String {
    let mut s = String::new();
    if sign {
        s.push('+');
    }
    s.extend(std::iter::repeat_n('8', int.max(1)));
    if decimals > 0 {
        s.push('.');
        s.extend(std::iter::repeat_n('8', decimals));
    }
    s
}

/// Text of the change placeholder (no previous close). ASCII (advance table).
pub const NO_VALUE: &str = "--";
/// Text of a missing volume.
pub const NO_VOLUME: &str = "n/a";
pub const PARTIAL_VOLUME: &str = "partial vol";
pub const SUSPECT: &str = "suspect";
pub const KEYS: [&str; 4] = ["O", "H", "L", "C"];
pub const VOLUME_KEY: &str = "Vol";

/// Slots in drawing order.
pub mod slot {
    pub const SYMBOL: usize = 0;
    pub const INTERVAL: usize = 1;
    /// `O`, `H`, `L`, `C` keys at `KEY + 2i`, values at `KEY + 2i + 1`.
    pub const KEY: usize = 2;
    pub const CHANGE: usize = 10;
    pub const PCT: usize = 11;
    pub const VOLUME_KEY: usize = 12;
    pub const VOLUME: usize = 13;
    pub const BARS: usize = 14;
    pub const PARTIAL: usize = 15;
    pub const SUSPECT: usize = 16;
    pub const COUNT: usize = 17;
}

/// Slot groups: a group never wraps internally. (first slot, slot count).
const GROUPS: [(usize, usize); 10] = [
    (slot::SYMBOL, 2),
    (slot::KEY, 2),
    (slot::KEY + 2, 2),
    (slot::KEY + 4, 2),
    (slot::KEY + 6, 2),
    (slot::CHANGE, 2),
    (slot::VOLUME_KEY, 2),
    (slot::BARS, 1),
    (slot::PARTIAL, 1),
    (slot::SUSPECT, 1),
];

/// Legend spacing in CSS px (part of [`super::RenderConfig`]).
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct LegendStyle {
    /// Box offset from the plot's top-left corner.
    pub margin_x: f64,
    pub margin_y: f64,
    /// Box padding around the text.
    pub pad: f64,
    /// Gap between groups (`O 1.00` … `H 2.00`).
    pub gap: f64,
    /// Gap inside a group (key → value, symbol → interval, change → percent).
    pub inner_gap: f64,
    /// Extra px between lines.
    pub line_gap: f64,
}

impl Default for LegendStyle {
    fn default() -> Self {
        LegendStyle {
            margin_x: 4.0,
            margin_y: 4.0,
            pad: 4.0,
            gap: 10.0,
            inner_gap: 4.0,
            line_gap: 2.0,
        }
    }
}

impl LegendStyle {
    pub fn valid(&self) -> bool {
        [
            self.margin_x,
            self.margin_y,
            self.pad,
            self.gap,
            self.inner_gap,
            self.line_gap,
        ]
        .iter()
        .all(|v| v.is_finite() && *v >= 0.0)
    }
}

#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub struct Slot {
    pub present: bool,
    /// Left edge, CSS px (plot-relative = canvas-relative).
    pub x: f64,
    pub w: f64,
    /// Top of the slot's line.
    pub y: f64,
}

/// Fixed slot positions for one layout. Independent of the hovered bar.
#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub struct LegendLayout {
    pub slots: [Slot; slot::COUNT],
    /// Line height (box height of one line).
    pub line_h: f64,
    /// Baseline offset from a line's top.
    pub baseline: f64,
    /// Enclosing box: x, y, w, h.
    pub bbox: [f64; 4],
    pub lines: u32,
}

/// Lays out the legend inside a plot `plot_w` wide.
pub fn layout(
    m: &TextMetrics,
    b: &LegendBounds,
    st: &LegendStyle,
    symbol: &str,
    interval: &str,
    plot_w: f64,
) -> LegendLayout {
    let w = |s: &str| f64::from(m.width(s));
    let tw = |s: &str| f64::from(template_width(m, s));
    let d = usize::from(b.decimals);
    let sign_w = if b.price_negative { w("-") } else { 0.0 };
    let price_w = sign_w + tw(&number_template(false, b.price_int_digits, d));
    let change_w = tw(&number_template(true, b.change_int_digits, d)).max(w(NO_VALUE));
    let pct_w =
        (w("(") + tw(&number_template(true, b.pct_int_digits, 2)) + w("%)")).max(w(NO_VALUE));
    let mut vol_w = w(NO_VOLUME);
    let mut s = String::new();
    for suffix in format::VOLUME_SUFFIXES {
        vol_w = vol_w.max(tw(&number_template(false, 3, format::VOLUME_DECIMALS)) + w(suffix));
    }
    format::volume(&mut s, b.volume_total);
    vol_w = vol_w.max(tw(&s));
    let bars_w = tw(&number_template(false, b.bars_digits, 0)) + w(" bars");

    let mut widths = [0f64; slot::COUNT];
    let mut present = [true; slot::COUNT];
    widths[slot::SYMBOL] = w(symbol);
    widths[slot::INTERVAL] = w(interval);
    present[slot::SYMBOL] = !symbol.is_empty();
    present[slot::INTERVAL] = !interval.is_empty();
    for (i, k) in KEYS.iter().enumerate() {
        widths[slot::KEY + 2 * i] = w(k);
        widths[slot::KEY + 2 * i + 1] = price_w;
    }
    widths[slot::CHANGE] = change_w;
    widths[slot::PCT] = pct_w;
    widths[slot::VOLUME_KEY] = w(VOLUME_KEY);
    widths[slot::VOLUME] = vol_w;
    present[slot::VOLUME_KEY] = b.has_volume;
    present[slot::VOLUME] = b.has_volume;
    widths[slot::BARS] = bars_w;
    widths[slot::PARTIAL] = w(PARTIAL_VOLUME);
    present[slot::PARTIAL] = b.has_volume;
    widths[slot::SUSPECT] = w(SUSPECT);

    let line_h = f64::from(m.line_height()) + st.line_gap;
    let baseline = st.line_gap / 2.0 + f64::from(m.ascent);
    let x0 = st.margin_x + st.pad;
    let y0 = st.margin_y + st.pad;
    let right = plot_w - st.margin_x - st.pad;
    let mut out = LegendLayout {
        line_h,
        baseline,
        ..LegendLayout::default()
    };
    let (mut x, mut line, mut max_x) = (x0, 0u32, x0);
    let mut line_empty = true;
    for (start, n) in GROUPS {
        let members = || (start..start + n).filter(|&i| present[i]);
        let count = members().count();
        if count == 0 {
            continue;
        }
        let gw = members().map(|i| widths[i]).sum::<f64>() + st.inner_gap * (count - 1) as f64;
        if !line_empty {
            if x + st.gap + gw > right {
                line += 1;
                x = x0;
            } else {
                x += st.gap;
            }
        }
        for (k, i) in members().enumerate() {
            if k > 0 {
                x += st.inner_gap;
            }
            out.slots[i] = Slot {
                present: true,
                x,
                w: widths[i],
                y: y0 + f64::from(line) * line_h,
            };
            x += widths[i];
        }
        max_x = max_x.max(x);
        line_empty = false;
    }
    out.lines = line + 1;
    out.bbox = [
        st.margin_x,
        st.margin_y,
        max_x - x0 + 2.0 * st.pad,
        f64::from(out.lines) * line_h + 2.0 * st.pad,
    ];
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cols(o: &[f64], h: &[f64], l: &[f64], c: &[f64], v: Option<Vec<f64>>) -> OhlcvColumns {
        let t = (0..o.len() as i64).map(|i| 1_000 + i * 60_000).collect();
        OhlcvColumns::from_columns(t, o.to_vec(), h.to_vec(), l.to_vec(), c.to_vec(), v).unwrap()
    }

    #[test]
    fn single_bar_values_and_change_vs_previous_close() {
        let s = cols(
            &[10.0, 11.0, 12.0],
            &[10.5, 12.5, 12.2],
            &[9.5, 10.8, 11.1],
            &[10.2, 12.0, 11.5],
            Some(vec![100.0, 250.0, 75.0]),
        );
        let v = values(&s, 2, 2).unwrap();
        assert_eq!((v.open, v.high, v.low, v.close), (12.0, 12.2, 11.1, 11.5));
        assert_eq!(v.volume, Some(75.0));
        assert_eq!(v.volume_missing, 0);
        // 11.5 − 12.0 = −0.5; −0.5 / 12 = −4.1666…%
        assert_eq!(v.change, Some(-0.5));
        assert!((v.change_pct.unwrap() + 4.166_666_666).abs() < 1e-6);
        assert!(!v.suspect);
    }

    #[test]
    fn first_bar_has_no_change_and_never_zero() {
        let s = cols(
            &[10.0, 11.0],
            &[11.0, 12.0],
            &[9.0, 10.0],
            &[10.5, 11.5],
            None,
        );
        let v = values(&s, 0, 0).unwrap();
        assert_eq!(v.change, None);
        assert_eq!(v.change_pct, None);
        assert_eq!(v.volume, None);
        assert!(!v.has_volume_column);
        assert!(values(&s, 0, 2).is_none());
        assert!(values(&s, 1, 0).is_none());
    }

    #[test]
    fn bucket_uses_first_open_last_close_raw_extremes_and_close_before_it() {
        // Bars 1..=3 form the bucket; bar 2 is suspect (close 15 above high 14).
        let s = cols(
            &[5.0, 6.0, 7.0, 8.0],
            &[5.5, 6.5, 14.0, 9.0],
            &[4.5, 5.5, 6.8, 7.5],
            &[5.2, 6.4, 15.0, 8.8],
            Some(vec![1.0, 2.0, f64::NAN, 4.0]),
        );
        let v = values(&s, 1, 3).unwrap();
        assert_eq!(v.open, 6.0);
        assert_eq!(v.close, 8.8);
        assert_eq!(v.high, 14.0, "raw max of highs, not the close 15");
        assert_eq!(v.low, 5.5);
        assert!(v.suspect);
        assert_eq!(v.volume, Some(6.0));
        assert_eq!(v.volume_missing, 1);
        // 8.8 − 5.2 = 3.6 (close before the bucket).
        assert!((v.change.unwrap() - 3.6).abs() < 1e-12);
    }

    #[test]
    fn all_missing_volume_is_none_not_zero() {
        let s = cols(
            &[1.0, 1.0],
            &[1.0, 1.0],
            &[1.0, 1.0],
            &[1.0, 1.0],
            Some(vec![f64::NAN, f64::NAN]),
        );
        let v = values(&s, 0, 1).unwrap();
        assert_eq!(v.volume, None);
        assert_eq!(v.volume_missing, 2);
        assert!(v.has_volume_column);
    }

    #[test]
    fn zero_previous_close_gives_change_but_no_percent() {
        let s = cols(&[0.0, 0.0], &[1.0, 1.0], &[-1.0, -1.0], &[0.0, 0.5], None);
        let v = values(&s, 1, 1).unwrap();
        assert_eq!(v.change, Some(0.5));
        assert_eq!(v.change_pct, None);
    }

    #[test]
    fn suspect_rule() {
        assert!(!is_suspect(10.0, 11.0, 9.0, 10.5));
        assert!(!is_suspect(10.0, 10.0, 10.0, 10.0));
        assert!(is_suspect(10.0, 11.0, 9.0, 12.0)); // close above high
        assert!(is_suspect(10.0, 11.0, 10.5, 10.8)); // open below low
        assert!(is_suspect(10.0, 9.0, 11.0, 10.0)); // high below low
    }

    #[test]
    fn bounds_cover_prices_changes_percents_and_volume() {
        let s = cols(
            &[99.0, 120.0, -5.0],
            &[130.0, 1250.0, 1.0],
            &[-12.0, 100.0, -6.0],
            &[100.0, 110.0, 50.0],
            Some(vec![1.0, f64::NAN, 2.0]),
        );
        let b = LegendBounds::compute(&s, 2);
        assert_eq!(b.price_int_digits, 4); // 1250
        assert!(b.price_negative);
        assert_eq!(b.change_int_digits, 2); // 110 − 50 = 60
        assert_eq!(b.pct_int_digits, 3); // 60 / 50 = 120%
        assert_eq!(b.volume_total, 3.0);
        assert_eq!(b.bars_digits, 1);
        // Rounding up adds a digit: 999.996 at 2 decimals is "1000.00".
        assert_eq!(int_digits(999.996, 2), 4);
    }

    fn metrics() -> TextMetrics {
        // Digits differ on purpose: slots must use the widest one ('8' = 7).
        let mut a = [6.0f32; super::super::text::CHAR_COUNT];
        for d in b'0'..=b'9' {
            a[(d - 0x20) as usize] = if d == b'8' { 7.0 } else { 5.0 };
        }
        a[0] = 3.0; // space
        TextMetrics::new(&a, 9.0, 3.0).unwrap()
    }

    #[test]
    fn template_width_uses_the_widest_digit_and_sign() {
        let m = metrics();
        assert_eq!(template_width(&m, "11.1"), 7.0 * 3.0 + 6.0);
        assert_eq!(template_width(&m, "+1"), 6.0 + 7.0);
    }

    #[test]
    fn layout_wraps_whole_groups_and_is_wider_than_any_value() {
        let m = metrics();
        let s = cols(&[10.0], &[11.0], &[9.0], &[10.5], Some(vec![5.0]));
        let b = LegendBounds::compute(&s, 2);
        let st = LegendStyle::default();
        let wide = layout(&m, &b, &st, "AAPL", "1m", 2000.0);
        assert_eq!(wide.lines, 1);
        let narrow = layout(&m, &b, &st, "AAPL", "1m", 180.0);
        assert!(narrow.lines > 1);
        for l in [&wide, &narrow] {
            // Key and value of a group share a line; slots don't overlap.
            for i in 0..4 {
                let (k, v) = (l.slots[slot::KEY + 2 * i], l.slots[slot::KEY + 2 * i + 1]);
                assert_eq!(k.y, v.y);
                assert!(v.x >= k.x + k.w);
            }
            let [bx, by, bw, bh] = l.bbox;
            for sl in l.slots.iter().filter(|s| s.present) {
                assert!(sl.x >= bx && sl.x + sl.w <= bx + bw + 1e-9);
                assert!(sl.y >= by && sl.y + l.line_h <= by + bh + 1e-9);
            }
        }
        // Price slot: 2 integer + 2 decimal widest digits and ".", no sign (no negatives).
        assert_eq!(wide.slots[slot::KEY + 1].w, 7.0 * 4.0 + 6.0);
    }
}
