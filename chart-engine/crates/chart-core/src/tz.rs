// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Exchange-local civil time from an explicit UTC-offset transition table.
//!
//! chart-core carries no tz database. The caller supplies the offsets of the
//! exchange timezone over the loaded data range (the API computes them with
//! `chrono-tz`; synthetic fixtures use their own US rule). A table covers
//! `[start, until)`; instants outside it have **no** civil time (`None`), never
//! a silent UTC fallback. See ADR-003.

use std::fmt;

const MS_PER_MIN: i64 = 60_000;
const MS_PER_DAY: i64 = 86_400_000;
/// Offsets beyond ±18 h don't exist in the tz database.
const MAX_OFFSET_MIN: i32 = 18 * 60;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum UtcOffsetsError {
    /// No entries, or `at`/`offset_min` lengths differ.
    Empty,
    LengthMismatch,
    /// `at` must be strictly increasing and `until > last at`.
    NotIncreasing,
    /// |offset| > 18 h.
    OffsetOutOfRange,
}

impl fmt::Display for UtcOffsetsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            UtcOffsetsError::Empty => "offset table is empty",
            UtcOffsetsError::LengthMismatch => "offset table columns differ in length",
            UtcOffsetsError::NotIncreasing => {
                "offset table times must be strictly increasing and end before `until`"
            }
            UtcOffsetsError::OffsetOutOfRange => "UTC offset beyond ±18 h",
        })
    }
}

impl std::error::Error for UtcOffsetsError {}

/// `offset_min[i]` applies on `[at[i], at[i+1])`; the last one until `until`.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct UtcOffsets {
    at: Vec<i64>,
    offset_min: Vec<i32>,
    until: i64,
}

/// Local calendar fields of an instant.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct Civil {
    pub year: i32,
    /// 1..=12
    pub month: u8,
    /// 1..=31
    pub day: u8,
    /// 0 = Monday … 6 = Sunday.
    pub weekday: u8,
    pub hour: u8,
    pub minute: u8,
    /// Days since 1970-01-01 in local time (monotone in time).
    pub epoch_day: i64,
    /// Monday-based week number since the epoch (monotone; week boundary = Monday).
    pub epoch_week: i64,
}

impl UtcOffsets {
    pub(crate) fn heap_bytes(&self) -> usize {
        crate::reserved(&self.at) + crate::reserved(&self.offset_min)
    }

    pub fn new(at: Vec<i64>, offset_min: Vec<i32>, until: i64) -> Result<Self, UtcOffsetsError> {
        if at.len() != offset_min.len() {
            return Err(UtcOffsetsError::LengthMismatch);
        }
        let Some(&last) = at.last() else {
            return Err(UtcOffsetsError::Empty);
        };
        if at.windows(2).any(|w| w[0] >= w[1]) || until <= last {
            return Err(UtcOffsetsError::NotIncreasing);
        }
        if offset_min
            .iter()
            .any(|o| !(-MAX_OFFSET_MIN..=MAX_OFFSET_MIN).contains(o))
        {
            return Err(UtcOffsetsError::OffsetOutOfRange);
        }
        Ok(UtcOffsets {
            at,
            offset_min,
            until,
        })
    }

    /// A single fixed offset over `[start, until)`.
    pub fn fixed(offset_min: i32, start: i64, until: i64) -> Result<Self, UtcOffsetsError> {
        Self::new(vec![start], vec![offset_min], until)
    }

    pub fn start(&self) -> i64 {
        self.at[0]
    }
    pub fn until(&self) -> i64 {
        self.until
    }

    /// True if every instant in `[first, last]` is covered.
    pub fn covers(&self, first: i64, last: i64) -> bool {
        first >= self.at[0] && last < self.until
    }

    /// Offset in minutes at `t`; `None` outside the table. O(log transitions).
    pub fn offset_at(&self, t: i64) -> Option<i32> {
        if t >= self.until {
            return None;
        }
        let i = self.at.partition_point(|&a| a <= t).checked_sub(1)?;
        Some(self.offset_min[i])
    }

    /// Local civil time at `t`; `None` outside the table.
    pub fn civil(&self, t: i64) -> Option<Civil> {
        let off = self.offset_at(t)?;
        Some(civil_from_local_ms(
            t.checked_add(i64::from(off) * MS_PER_MIN)?,
        ))
    }
}

/// Civil fields of a local wall-clock instant given as ms since local epoch.
fn civil_from_local_ms(local: i64) -> Civil {
    let epoch_day = local.div_euclid(MS_PER_DAY);
    let ms_of_day = local.rem_euclid(MS_PER_DAY);
    let (year, month, day) = civil_from_days(epoch_day);
    // 1970-01-01 was a Thursday (3 with Monday = 0).
    let weekday = (epoch_day + 3).rem_euclid(7) as u8;
    let minute_of_day = ms_of_day / MS_PER_MIN;
    Civil {
        year,
        month,
        day,
        weekday,
        hour: (minute_of_day / 60) as u8,
        minute: (minute_of_day % 60) as u8,
        epoch_day,
        epoch_week: (epoch_day + 3).div_euclid(7),
    }
}

/// Proleptic Gregorian date from days since 1970-01-01 (H. Hinnant's
/// `civil_from_days`, public-domain algorithm).
pub(crate) fn civil_from_days(z: i64) -> (i32, u8, u8) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u8;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u8;
    let y = if m <= 2 { y + 1 } else { y };
    (y.clamp(i32::MIN as i64, i32::MAX as i64) as i32, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    // Hand-checked: 2024-03-10 is a Sunday; US DST starts 02:00 EST = 07:00Z.
    const D_20240310: i64 = 1_710_028_800_000; // 2024-03-10T00:00Z
    const H: i64 = 3_600_000;

    fn ny_2024() -> UtcOffsets {
        // EST until 2024-03-10T07:00Z, EDT until 2024-11-03T06:00Z, then EST.
        UtcOffsets::new(
            vec![
                1_704_067_200_000 + 5 * H,
                D_20240310 + 7 * H,
                1_730_613_600_000,
            ],
            vec![-300, -240, -300],
            1_735_689_600_000 + 5 * H, // 2025-01-01T00:00 EST
        )
        .unwrap()
    }

    #[test]
    fn extreme_offset_inputs_do_not_wrap() {
        assert_eq!(
            UtcOffsets::fixed(i32::MIN, 0, 1),
            Err(UtcOffsetsError::OffsetOutOfRange)
        );
        let tz = UtcOffsets::fixed(60, 0, i64::MAX).unwrap();
        assert_eq!(tz.civil(i64::MAX - 1), None);
    }

    #[test]
    fn civil_known_dates() {
        let utc = UtcOffsets::fixed(0, i64::MIN / 2, i64::MAX / 2).unwrap();
        let c = utc.civil(0).unwrap();
        assert_eq!((c.year, c.month, c.day, c.weekday), (1970, 1, 1, 3));
        // 2000-02-29T12:34Z (leap day, Tuesday) = 951827640000 ms.
        let c = utc.civil(951_827_640_000).unwrap();
        assert_eq!(
            (c.year, c.month, c.day, c.weekday, c.hour, c.minute),
            (2000, 2, 29, 1, 12, 34)
        );
        // 1969-12-31T23:59Z (Wednesday).
        let c = utc.civil(-60_000).unwrap();
        assert_eq!(
            (c.year, c.month, c.day, c.weekday, c.hour, c.minute),
            (1969, 12, 31, 2, 23, 59)
        );
    }

    #[test]
    fn dst_transition_local_times() {
        let ny = ny_2024();
        // 06:59Z on 03-10 = 01:59 EST; 07:00Z = 03:00 EDT (02:xx skipped).
        let a = ny.civil(D_20240310 + 7 * H - 60_000).unwrap();
        assert_eq!((a.day, a.hour, a.minute), (10, 1, 59));
        let b = ny.civil(D_20240310 + 7 * H).unwrap();
        assert_eq!((b.day, b.hour, b.minute), (10, 3, 0));
        // 2024-03-11 09:30 EDT = 13:30Z.
        let c = ny
            .civil(D_20240310 + 24 * H + 13 * H + 30 * 60_000)
            .unwrap();
        assert_eq!(
            (c.month, c.day, c.weekday, c.hour, c.minute),
            (3, 11, 0, 9, 30)
        );
    }

    #[test]
    fn outside_table_is_none_not_utc() {
        let ny = ny_2024();
        assert_eq!(ny.civil(ny.start() - 1), None);
        assert_eq!(ny.civil(ny.until()), None);
        assert!(ny.civil(ny.until() - 1).is_some());
        assert!(ny.covers(ny.start(), ny.until() - 1));
        assert!(!ny.covers(ny.start(), ny.until()));
        assert!(!ny.covers(ny.start() - 1, ny.start()));
    }

    #[test]
    fn rejects_bad_tables() {
        assert_eq!(
            UtcOffsets::new(vec![], vec![], 1),
            Err(UtcOffsetsError::Empty)
        );
        assert_eq!(
            UtcOffsets::new(vec![0], vec![], 1),
            Err(UtcOffsetsError::LengthMismatch)
        );
        assert_eq!(
            UtcOffsets::new(vec![0, 0], vec![0, 0], 1),
            Err(UtcOffsetsError::NotIncreasing)
        );
        assert_eq!(
            UtcOffsets::new(vec![5], vec![0], 5),
            Err(UtcOffsetsError::NotIncreasing)
        );
        assert_eq!(
            UtcOffsets::new(vec![0], vec![19 * 60], 5),
            Err(UtcOffsetsError::OffsetOutOfRange)
        );
    }

    #[test]
    fn weeks_start_on_monday() {
        let utc = UtcOffsets::fixed(0, i64::MIN / 2, i64::MAX / 2).unwrap();
        let sun = utc.civil(D_20240310).unwrap();
        let mon = utc.civil(D_20240310 + 24 * H).unwrap();
        assert_eq!((sun.weekday, mon.weekday), (6, 0));
        assert_eq!(mon.epoch_week, sun.epoch_week + 1);
        let tue = utc.civil(D_20240310 + 48 * H).unwrap();
        assert_eq!(tue.epoch_week, mon.epoch_week);
    }
}
