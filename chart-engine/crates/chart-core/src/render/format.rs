// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Label text. Formatting is decided here (one authority); the platform only
//! draws the strings. All output is ASCII so widths come from the advance table.

use crate::tz::Civil;
use std::fmt::Write;

const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const WEEKDAYS: [&str; 7] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/// Time-tick weights: the most significant calendar unit that changes at a bar.
/// Ordered; a higher weight wins label collisions.
pub mod weight {
    pub const NONE: u8 = 0;
    pub const MINUTE1: u8 = 1;
    pub const MINUTE5: u8 = 2;
    pub const MINUTE15: u8 = 3;
    pub const MINUTE30: u8 = 4;
    pub const HOUR: u8 = 5;
    pub const DAY: u8 = 6;
    pub const WEEK: u8 = 7;
    pub const MONTH: u8 = 8;
    pub const YEAR: u8 = 9;
    pub const YEAR5: u8 = 10;
    pub const YEAR10: u8 = 11;
    pub const YEAR100: u8 = 12;
    pub const COUNT: usize = 13;
}

/// Monotone key of `c` at level `w` (changes exactly at that level's boundaries).
pub fn level_key(c: &Civil, w: u8) -> i64 {
    let y = i64::from(c.year);
    let minute = c.epoch_day * 1440 + i64::from(c.hour) * 60 + i64::from(c.minute);
    match w {
        weight::MINUTE1 => minute,
        weight::MINUTE5 => minute.div_euclid(5),
        weight::MINUTE15 => minute.div_euclid(15),
        weight::MINUTE30 => minute.div_euclid(30),
        weight::HOUR => minute.div_euclid(60),
        weight::DAY => c.epoch_day,
        weight::WEEK => c.epoch_week,
        weight::MONTH => y * 12 + i64::from(c.month) - 1,
        weight::YEAR => y,
        weight::YEAR5 => y.div_euclid(5),
        weight::YEAR10 => y.div_euclid(10),
        weight::YEAR100 => y.div_euclid(100),
        _ => 0,
    }
}

/// Weight of the boundary between consecutive instants `a` < `b`: the highest
/// level whose key differs (`NONE` if none does).
pub fn boundary_weight(a: &Civil, b: &Civil) -> u8 {
    (weight::MINUTE1..=weight::YEAR100)
        .rev()
        .find(|&w| level_key(a, w) != level_key(b, w))
        .unwrap_or(weight::NONE)
}

/// Axis text of a time tick of weight `w` at `c`.
pub fn time_tick(out: &mut String, c: &Civil, w: u8) {
    out.clear();
    let _ = match w {
        weight::YEAR..=weight::YEAR100 => write!(out, "{}", c.year),
        weight::MONTH => write!(out, "{}", MONTHS[usize::from(c.month - 1) % 12]),
        weight::DAY | weight::WEEK => write!(out, "{}", c.day),
        _ => write!(out, "{:02}:{:02}", c.hour, c.minute),
    };
}

/// Crosshair time label: `Mon 11 Mar '24 09:30` (intraday) or `Mon 11 Mar '24`.
pub fn crosshair_time(out: &mut String, c: &Civil, intraday: bool) {
    out.clear();
    let _ = write!(
        out,
        "{} {} {} '{:02}",
        WEEKDAYS[usize::from(c.weekday) % 7],
        c.day,
        MONTHS[usize::from(c.month - 1) % 12],
        c.year.rem_euclid(100)
    );
    if intraday {
        let _ = write!(out, " {:02}:{:02}", c.hour, c.minute);
    }
}

/// Appends an ISO civil date: `2024-09-28`.
pub fn push_iso_date(out: &mut String, epoch_day: i64) {
    let (y, m, d) = crate::tz::civil_from_days(epoch_day);
    let _ = write!(out, "{y:04}-{m:02}-{d:02}");
}

/// Appends exchange-local date and time with its UTC offset:
/// `2024-10-31 16:05 UTC-4`, `2024-03-11 09:30 UTC+5:30`. The offset is always
/// shown (we have offset tables, not zone abbreviations), so DST is visible.
pub fn push_local_datetime(out: &mut String, c: &Civil, offset_min: i32) {
    push_iso_date(out, c.epoch_day);
    let sign = if offset_min < 0 { '-' } else { '+' };
    let a = offset_min.unsigned_abs();
    let _ = write!(out, " {:02}:{:02} UTC{sign}{}", c.hour, c.minute, a / 60);
    if !a.is_multiple_of(60) {
        let _ = write!(out, ":{:02}", a % 60);
    }
}

/// Fixed-decimal price (never `-0.00`).
pub fn price(out: &mut String, p: f64, decimals: u8) {
    out.clear();
    push_price(out, p, decimals);
}

/// [`price`], appended to `out`.
pub fn push_price(out: &mut String, p: f64, decimals: u8) {
    let d = usize::from(decimals);
    let p = if (p * 10f64.powi(i32::from(decimals))).round() == 0.0 {
        0.0
    } else {
        p
    };
    let _ = write!(out, "{p:.d$}");
}

/// Use scientific labels when fixed decimals would display a positive log
/// price as zero or make the axis excessively wide.
pub fn log_price(out: &mut String, p: f64, decimals: u8) {
    if p < 0.5 * 10f64.powi(-i32::from(decimals)) || p >= 1e15 {
        out.clear();
        let _ = write!(out, "{p:e}");
    } else {
        price(out, p, decimals);
    }
}

/// Percent with explicit sign: `+12.50%`, `0.00%`, `-3.10%`.
pub fn percent(out: &mut String, v: f64) {
    out.clear();
    let v = if (v * 100.0).round() == 0.0 { 0.0 } else { v };
    let _ = if v > 0.0 {
        write!(out, "+{v:.2}%")
    } else {
        write!(out, "{v:.2}%")
    };
}

/// Price change with an explicit sign: `+0.68`, `-1.20`, `0.00` (never `-0.00`).
pub fn signed_price(out: &mut String, v: f64, decimals: u8) {
    price(out, v, decimals);
    if v > 0.0 && out.bytes().any(|b| (b'1'..=b'9').contains(&b)) {
        out.insert(0, '+');
    }
}

/// Volume suffixes: none, thousand, million, billion, trillion.
pub const VOLUME_SUFFIXES: [&str; 5] = ["", "K", "M", "B", "T"];
/// Fixed decimals of every volume value (stable width).
pub const VOLUME_DECIMALS: usize = 2;

/// Compact volume with a fixed number of decimals: `512.00`, `1.23K`, `45.60M`,
/// `1.20B`, `3.00T`. A value that would round to `1000.00` of a unit moves to the
/// next unit (`999996` → `1.00M`). Above the trillions the integer part grows.
pub fn volume(out: &mut String, v: f64) {
    out.clear();
    let mut k = 0;
    while k + 1 < VOLUME_SUFFIXES.len() && v.abs() >= 1000f64.powi(k as i32 + 1) {
        k += 1;
    }
    loop {
        out.clear();
        let s = v / 1000f64.powi(k as i32);
        let _ = write!(out, "{s:.prec$}", prec = VOLUME_DECIMALS);
        // Decide on the formatted text itself, so rounding can't yield "1000.00K".
        let int_digits = out.len() - VOLUME_DECIMALS - 1 - usize::from(out.starts_with('-'));
        if int_digits <= 3 || k + 1 == VOLUME_SUFFIXES.len() {
            break;
        }
        k += 1;
    }
    out.push_str(VOLUME_SUFFIXES[k]);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tz::UtcOffsets;

    #[test]
    fn signed_price_and_volume_text() {
        let mut s = String::new();
        signed_price(&mut s, 0.68, 2);
        assert_eq!(s, "+0.68");
        signed_price(&mut s, -1.2, 2);
        assert_eq!(s, "-1.20");
        signed_price(&mut s, 0.001, 2);
        assert_eq!(s, "0.00");
        signed_price(&mut s, -0.001, 2);
        assert_eq!(s, "0.00");
        let cases: [(f64, &str); 10] = [
            (0.0, "0.00"),
            (512.0, "512.00"),
            (999.994, "999.99"),
            (999.996, "1.00K"),
            (1234.0, "1.23K"),
            (45_600_000.0, "45.60M"),
            (999_996.0, "1.00M"),
            (1.2e9, "1.20B"),
            (3e12, "3.00T"),
            (4.5e15, "4500.00T"),
        ];
        for (v, want) in cases {
            volume(&mut s, v);
            assert_eq!(s, want, "volume({v})");
        }
    }

    #[test]
    fn iso_dates_and_local_datetimes_with_offsets() {
        let mut s = String::new();
        // 2024-09-28 = day 19_994 (hand-computed: 2024-01-01 is day 19_723).
        push_iso_date(&mut s, 19_994);
        assert_eq!(s, "2024-09-28");
        s.clear();
        push_iso_date(&mut s, -1);
        assert_eq!(s, "1969-12-31");
        // Thu 2024-10-31 20:05Z at UTC-4 = 16:05 local.
        let tz = UtcOffsets::fixed(-240, 0, 2_000_000_000_000).unwrap();
        let c = tz.civil(1_730_405_100_000).unwrap();
        s.clear();
        push_local_datetime(&mut s, &c, -240);
        assert_eq!(s, "2024-10-31 16:05 UTC-4");
        let tz = UtcOffsets::fixed(330, 0, 2_000_000_000_000).unwrap();
        let c = tz.civil(1_730_405_100_000).unwrap();
        s.clear();
        push_local_datetime(&mut s, &c, 330);
        assert_eq!(s, "2024-11-01 01:35 UTC+5:30");
    }

    fn civil(t: i64) -> Civil {
        UtcOffsets::fixed(-300, i64::MIN / 2, i64::MAX / 2)
            .unwrap()
            .civil(t)
            .unwrap()
    }

    // 2024-03-11T13:30Z = 08:30 at UTC−5 (fixed table; Monday).
    const T: i64 = 1_710_163_800_000;
    const MIN: i64 = 60_000;

    #[test]
    fn price_and_percent_text() {
        let mut s = String::new();
        price(&mut s, 1234.5, 2);
        assert_eq!(s, "1234.50");
        price(&mut s, -0.001, 2);
        assert_eq!(s, "0.00");
        price(&mut s, -40.0, 2);
        assert_eq!(s, "-40.00");
        price(&mut s, 0.30000000000000004, 2);
        assert_eq!(s, "0.30");
        price(&mut s, 7.0, 0);
        assert_eq!(s, "7");
        percent(&mut s, 12.5);
        assert_eq!(s, "+12.50%");
        percent(&mut s, -0.001);
        assert_eq!(s, "0.00%");
        percent(&mut s, -3.1);
        assert_eq!(s, "-3.10%");
    }

    #[test]
    fn weights_pick_the_highest_changed_unit() {
        let w = |a: i64, b: i64| boundary_weight(&civil(a), &civil(b));
        assert_eq!(w(T, T + MIN), weight::MINUTE1); // 08:30 → 08:31
        assert_eq!(w(T + 4 * MIN, T + 5 * MIN), weight::MINUTE5); // 08:34 → 08:35
        assert_eq!(w(T + 14 * MIN, T + 15 * MIN), weight::MINUTE15); // 08:44 → 08:45
        assert_eq!(w(T - MIN, T), weight::MINUTE30); // 08:29 → 08:30
        assert_eq!(w(T + 29 * MIN, T + 30 * MIN), weight::HOUR); // 08:59 → 09:00
        // Mon 03-11 → Tue 03-12: day; Fri 03-08 → Mon 03-11: week.
        assert_eq!(w(T, T + 1440 * MIN), weight::DAY);
        assert_eq!(w(T - 3 * 1440 * MIN, T), weight::WEEK);
        // Fri 2024-03-29 → Mon 04-01: month beats week.
        assert_eq!(w(T + 18 * 1440 * MIN, T + 21 * 1440 * MIN), weight::MONTH);
        // 2019 → 2021 crosses 2020 (a multiple of 10).
        let y2019 = 1_546_300_800_000 + 12 * 3_600_000; // 2019-01-01T12:00Z
        let y2021 = 1_609_459_200_000 + 12 * 3_600_000; // 2021-01-01T12:00Z
        assert_eq!(w(y2019, y2021), weight::YEAR10);
        assert_eq!(w(T, T), weight::NONE);
    }

    #[test]
    fn tick_and_crosshair_text() {
        let mut s = String::new();
        let c = civil(T);
        time_tick(&mut s, &c, weight::YEAR5);
        assert_eq!(s, "2024");
        time_tick(&mut s, &c, weight::MONTH);
        assert_eq!(s, "Mar");
        time_tick(&mut s, &c, weight::DAY);
        assert_eq!(s, "11");
        time_tick(&mut s, &c, weight::MINUTE30);
        assert_eq!(s, "08:30");
        crosshair_time(&mut s, &c, true);
        assert_eq!(s, "Mon 11 Mar '24 08:30");
        crosshair_time(&mut s, &c, false);
        assert_eq!(s, "Mon 11 Mar '24");
    }
}
