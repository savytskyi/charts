// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Canonical time primitives: UTC instants and chart intervals.
//!
//! STABLE CONTRACT (ADR-001). `domain` re-exports these types so the server and
//! the WASM chart share one representation and one interval parser.

use std::fmt;
use std::num::NonZeroU16;
use std::str::FromStr;

/// UTC instant in milliseconds since the Unix epoch.
///
/// Signed so pre-1970 history is representable. Milliseconds are JS-native
/// (`Date`, `Intl`) and stay exact in an f64 for ±285k years, so the wire and
/// WASM boundary are lossless.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub struct UtcMillis(pub i64);

impl UtcMillis {
    pub const fn as_i64(self) -> i64 {
        self.0
    }
}

/// Unit of a chart interval.
///
/// `Second`/`Minute`/`Hour` are fixed durations. `Day`/`Week`/`Month`/`Year` are
/// session/calendar-based: `24H` is not `1D` and `7D` is not `1W`.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum IntervalUnit {
    Second,
    Minute,
    Hour,
    Day,
    Week,
    Month,
    Year,
}

impl IntervalUnit {
    const fn suffix(self) -> &'static str {
        match self {
            IntervalUnit::Second => "S",
            IntervalUnit::Minute => "",
            IntervalUnit::Hour => "H",
            IntervalUnit::Day => "D",
            IntervalUnit::Week => "W",
            IntervalUnit::Month => "M",
            IntervalUnit::Year => "Y",
        }
    }

    const fn noun(self) -> &'static str {
        match self {
            IntervalUnit::Second => "second",
            IntervalUnit::Minute => "minute",
            IntervalUnit::Hour => "hour",
            IntervalUnit::Day => "day",
            IntervalUnit::Week => "week",
            IntervalUnit::Month => "month",
            IntervalUnit::Year => "year",
        }
    }
}

/// A chart interval, always normalized so equal intervals compare equal:
/// `60S` → `1` (minute), `60` → `1H`, `12M` → `1Y`. Hours never become days and
/// days never become weeks.
#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub struct Interval {
    count: NonZeroU16,
    unit: IntervalUnit,
}

/// Maximum count accepted for any unit (before normalization).
pub const MAX_INTERVAL_COUNT: u32 = 9999;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum IntervalError {
    Zero,
    TooLarge { max: u32 },
}

impl fmt::Display for IntervalError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            IntervalError::Zero => f.write_str("interval count must be at least 1"),
            IntervalError::TooLarge { max } => write!(f, "interval count must be at most {max}"),
        }
    }
}

impl std::error::Error for IntervalError {}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum IntervalParseError {
    /// Empty or whitespace-only input.
    Empty,
    /// A character that is neither a digit nor a single trailing unit letter
    /// (includes inner whitespace, signs and non-ASCII).
    InvalidCharacter,
    /// A trailing letter that is not one of S, H, D, W, M, Y.
    UnknownUnit(char),
    Zero,
    TooLarge {
        max: u32,
    },
}

impl fmt::Display for IntervalParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            IntervalParseError::Empty => f.write_str("empty interval"),
            IntervalParseError::InvalidCharacter => {
                f.write_str("expected a number, optionally followed by S, H, D, W, M or Y")
            }
            IntervalParseError::UnknownUnit(c) => {
                write!(f, "unknown unit '{c}'; use S, H, D, W, M or Y")
            }
            IntervalParseError::Zero => f.write_str("interval count must be at least 1"),
            IntervalParseError::TooLarge { max } => {
                write!(f, "interval count must be at most {max}")
            }
        }
    }
}

impl std::error::Error for IntervalParseError {}

impl From<IntervalError> for IntervalParseError {
    fn from(e: IntervalError) -> Self {
        match e {
            IntervalError::Zero => IntervalParseError::Zero,
            IntervalError::TooLarge { max } => IntervalParseError::TooLarge { max },
        }
    }
}

impl Interval {
    /// Builds a normalized interval. `count` must be in `1..=9999`.
    pub fn new(count: u32, unit: IntervalUnit) -> Result<Self, IntervalError> {
        if count == 0 {
            return Err(IntervalError::Zero);
        }
        if count > MAX_INTERVAL_COUNT {
            return Err(IntervalError::TooLarge {
                max: MAX_INTERVAL_COUNT,
            });
        }
        let (mut count, mut unit) = (count, unit);
        if unit == IntervalUnit::Second && count % 60 == 0 {
            count /= 60;
            unit = IntervalUnit::Minute;
        }
        if unit == IntervalUnit::Minute && count % 60 == 0 {
            count /= 60;
            unit = IntervalUnit::Hour;
        }
        if unit == IntervalUnit::Month && count % 12 == 0 {
            count /= 12;
            unit = IntervalUnit::Year;
        }
        // count ≤ 9999 so it fits u16, and normalization only divides.
        let count = u16::try_from(count)
            .ok()
            .and_then(NonZeroU16::new)
            .ok_or(IntervalError::Zero)?;
        Ok(Interval { count, unit })
    }

    /// Parses a chart interval token, case-insensitively.
    ///
    /// - bare number → minutes (`5`, `60` → 1H, `240` → 4H)
    /// - number + S/H/D/W/M/Y → seconds/hours/days/weeks/**months**/years
    /// - letter alone → count 1 (`D` → 1 day)
    ///
    /// Outer whitespace is trimmed; inner whitespace is rejected.
    pub fn parse(token: &str) -> Result<Self, IntervalParseError> {
        let s = token.trim();
        if s.is_empty() {
            return Err(IntervalParseError::Empty);
        }
        let digits_end = s.find(|c: char| !c.is_ascii_digit()).unwrap_or(s.len());
        let (digits, rest) = s.split_at(digits_end);

        let mut rest_chars = rest.chars();
        let unit = match (rest_chars.next(), rest_chars.next()) {
            (None, _) => IntervalUnit::Minute,
            (Some(c), None) => match c.to_ascii_uppercase() {
                'S' => IntervalUnit::Second,
                'H' => IntervalUnit::Hour,
                'D' => IntervalUnit::Day,
                'W' => IntervalUnit::Week,
                'M' => IntervalUnit::Month,
                'Y' => IntervalUnit::Year,
                _ if c.is_ascii_alphabetic() => return Err(IntervalParseError::UnknownUnit(c)),
                _ => return Err(IntervalParseError::InvalidCharacter),
            },
            (Some(_), Some(_)) => return Err(IntervalParseError::InvalidCharacter),
        };

        let count = if digits.is_empty() {
            1
        } else {
            let significant = digits.trim_start_matches('0');
            if significant.is_empty() {
                return Err(IntervalParseError::Zero);
            }
            // Longer than the cap's digit count → too large, without risking overflow.
            if significant.len() > 4 {
                return Err(IntervalParseError::TooLarge {
                    max: MAX_INTERVAL_COUNT,
                });
            }
            significant
                .parse::<u32>()
                .map_err(|_| IntervalParseError::InvalidCharacter)?
        };
        Ok(Interval::new(count, unit)?)
    }

    pub const fn count(self) -> u16 {
        self.count.get()
    }

    pub const fn unit(self) -> IntervalUnit {
        self.unit
    }

    /// Fixed duration for S/min/H intervals; `None` for session/calendar-based D/W/M/Y.
    pub const fn fixed_duration_ms(self) -> Option<i64> {
        let c = self.count.get() as i64;
        match self.unit {
            IntervalUnit::Second => Some(c * 1_000),
            IntervalUnit::Minute => Some(c * 60_000),
            IntervalUnit::Hour => Some(c * 3_600_000),
            IntervalUnit::Day | IntervalUnit::Week | IntervalUnit::Month | IntervalUnit::Year => {
                None
            }
        }
    }

    /// True for D/W/M/Y, whose bars follow exchange sessions/calendar periods.
    pub const fn is_session_based(self) -> bool {
        self.fixed_duration_ms().is_none()
    }

    /// Human description, e.g. "5 minutes", "1 month".
    pub const fn describe(self) -> IntervalLabel {
        IntervalLabel(self)
    }
}

/// `Display` renders the canonical token: `30S`, `5`, `4H`, `1D`, `1W`, `3M`, `1Y`.
/// `Interval::parse(&i.to_string()) == Ok(i)` for every interval.
impl fmt::Display for Interval {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}{}", self.count, self.unit.suffix())
    }
}

impl FromStr for Interval {
    type Err = IntervalParseError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Interval::parse(s)
    }
}

/// English description of an interval (see [`Interval::describe`]).
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct IntervalLabel(Interval);

impl fmt::Display for IntervalLabel {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let c = self.0.count();
        let plural = if c == 1 { "" } else { "s" };
        write!(f, "{c} {}{plural}", self.0.unit.noun())
    }
}

#[cfg(test)]
mod tests {
    use super::IntervalUnit::*;
    use super::*;

    fn iv(count: u32, unit: IntervalUnit) -> Interval {
        Interval::new(count, unit).unwrap()
    }

    fn p(s: &str) -> Result<Interval, IntervalParseError> {
        Interval::parse(s)
    }

    #[test]
    fn spec_token_table() {
        // CHART_FEEL_SPEC §5 table, row by row.
        assert_eq!(p("1"), Ok(iv(1, Minute)));
        assert_eq!(p("5"), Ok(iv(5, Minute)));
        assert_eq!(p("15"), Ok(iv(15, Minute)));
        assert_eq!(p("60"), Ok(iv(1, Hour)));
        assert_eq!(p("240"), Ok(iv(4, Hour)));
        assert_eq!(p("30S"), Ok(iv(30, Second)));
        assert_eq!(p("1H"), Ok(iv(1, Hour)));
        assert_eq!(p("4H"), Ok(iv(4, Hour)));
        assert_eq!(p("1D"), Ok(iv(1, Day)));
        assert_eq!(p("1W"), Ok(iv(1, Week)));
        assert_eq!(p("1M"), Ok(iv(1, Month)));
        assert_eq!(p("3M"), Ok(iv(3, Month)));
        assert_eq!(p("1Y"), Ok(iv(1, Year)));
        assert_eq!(p("D"), Ok(iv(1, Day)));
        assert_eq!(p("W"), Ok(iv(1, Week)));
        assert_eq!(p("M"), Ok(iv(1, Month)));
    }

    #[test]
    fn case_insensitive_and_m_is_month() {
        assert_eq!(p("1m"), Ok(iv(1, Month)));
        assert_eq!(p("1m"), p("1M"));
        assert_eq!(p("1h"), p("1H"));
        assert_eq!(p("30s"), p("30S"));
        assert_eq!(p("1d"), p("1D"));
        assert_eq!(p("2w"), p("2W"));
        assert_eq!(p("1y"), p("1Y"));
        assert_eq!(p("m"), Ok(iv(1, Month)));
    }

    #[test]
    fn letter_alone_is_count_one_for_every_unit() {
        assert_eq!(p("S"), Ok(iv(1, Second)));
        assert_eq!(p("H"), Ok(iv(1, Hour)));
        assert_eq!(p("Y"), Ok(iv(1, Year)));
    }

    #[test]
    fn normalization_makes_equal_intervals_equal() {
        assert_eq!(p("60S"), Ok(iv(1, Minute)));
        assert_eq!(p("3600S"), Ok(iv(1, Hour)));
        assert_eq!(p("120"), Ok(iv(2, Hour)));
        assert_eq!(p("12M"), Ok(iv(1, Year)));
        assert_eq!(p("24M"), Ok(iv(2, Year)));
        // Not divisible: stays as-is.
        assert_eq!(p("90"), Ok(iv(90, Minute)));
        assert_eq!(p("90S"), Ok(iv(90, Second)));
        assert_eq!(p("18M"), Ok(iv(18, Month)));
    }

    #[test]
    fn session_units_are_not_folded_into_durations() {
        assert_eq!(p("24H"), Ok(iv(24, Hour)));
        assert_ne!(p("24H"), p("1D"));
        assert_eq!(p("1440"), Ok(iv(24, Hour)));
        assert_ne!(p("1440"), p("1D"));
        assert_eq!(p("7D"), Ok(iv(7, Day)));
        assert_ne!(p("7D"), p("1W"));
    }

    #[test]
    fn whitespace_and_leading_zeros() {
        assert_eq!(p("  1D \t"), Ok(iv(1, Day)));
        assert_eq!(p("05"), Ok(iv(5, Minute)));
        assert_eq!(p("1 D"), Err(IntervalParseError::InvalidCharacter));
        assert_eq!(p("1\tD"), Err(IntervalParseError::InvalidCharacter));
    }

    #[test]
    fn rejects() {
        assert_eq!(p(""), Err(IntervalParseError::Empty));
        assert_eq!(p("   "), Err(IntervalParseError::Empty));
        assert_eq!(p("0"), Err(IntervalParseError::Zero));
        assert_eq!(p("00"), Err(IntervalParseError::Zero));
        assert_eq!(p("0D"), Err(IntervalParseError::Zero));
        assert_eq!(p("1X"), Err(IntervalParseError::UnknownUnit('X')));
        assert_eq!(p("1x"), Err(IntervalParseError::UnknownUnit('x')));
        assert_eq!(p("-5"), Err(IntervalParseError::InvalidCharacter));
        assert_eq!(p("+5"), Err(IntervalParseError::InvalidCharacter));
        assert_eq!(p("1DD"), Err(IntervalParseError::InvalidCharacter));
        assert_eq!(p("D5"), Err(IntervalParseError::InvalidCharacter));
        assert_eq!(p("1.5H"), Err(IntervalParseError::InvalidCharacter));
        assert_eq!(p("1Д"), Err(IntervalParseError::InvalidCharacter));
        assert_eq!(p("５"), Err(IntervalParseError::InvalidCharacter)); // full-width digit
        let too_large = Err(IntervalParseError::TooLarge { max: 9999 });
        assert_eq!(p("10000"), too_large);
        assert_eq!(p("99999999999999999999999"), too_large);
        assert_eq!(p("10000D"), too_large);
    }

    #[test]
    fn cap_is_9999_for_all_units() {
        for unit in [Second, Minute, Hour, Day, Week, Month, Year] {
            assert!(Interval::new(9999, unit).is_ok(), "{unit:?}");
            assert_eq!(
                Interval::new(10_000, unit),
                Err(IntervalError::TooLarge { max: 9999 })
            );
            assert_eq!(Interval::new(0, unit), Err(IntervalError::Zero));
        }
        assert_eq!(p("0009999"), Ok(iv(9999, Minute)));
    }

    #[test]
    fn canonical_token_display() {
        assert_eq!(iv(30, Second).to_string(), "30S");
        assert_eq!(iv(5, Minute).to_string(), "5");
        assert_eq!(iv(240, Minute).to_string(), "4H");
        assert_eq!(iv(1, Day).to_string(), "1D");
        assert_eq!(iv(1, Week).to_string(), "1W");
        assert_eq!(iv(3, Month).to_string(), "3M");
        assert_eq!(iv(12, Month).to_string(), "1Y");
    }

    #[test]
    fn token_round_trips_for_all_units_and_counts() {
        for unit in [Second, Minute, Hour, Day, Week, Month, Year] {
            for count in (1..=9999).step_by(7).chain([60, 120, 3600, 9999]) {
                let i = iv(count, unit);
                assert_eq!(p(&i.to_string()), Ok(i), "{count} {unit:?}");
                assert_eq!(p(&i.to_string().to_lowercase()), Ok(i));
            }
        }
    }

    #[test]
    fn describe() {
        assert_eq!(iv(5, Minute).describe().to_string(), "5 minutes");
        assert_eq!(iv(1, Minute).describe().to_string(), "1 minute");
        assert_eq!(iv(60, Minute).describe().to_string(), "1 hour");
        assert_eq!(iv(1, Month).describe().to_string(), "1 month");
        assert_eq!(iv(30, Second).describe().to_string(), "30 seconds");
        assert_eq!(iv(2, Year).describe().to_string(), "2 years");
    }

    #[test]
    fn fixed_durations() {
        assert_eq!(iv(30, Second).fixed_duration_ms(), Some(30_000));
        assert_eq!(iv(5, Minute).fixed_duration_ms(), Some(300_000));
        assert_eq!(iv(4, Hour).fixed_duration_ms(), Some(14_400_000));
        for unit in [Day, Week, Month, Year] {
            assert_eq!(iv(1, unit).fixed_duration_ms(), None);
            assert!(iv(1, unit).is_session_based());
        }
        assert!(!iv(1, Hour).is_session_based());
        // Largest possible: 9999 hours, no overflow.
        assert_eq!(iv(9999, Hour).fixed_duration_ms(), Some(9999 * 3_600_000));
    }
}
