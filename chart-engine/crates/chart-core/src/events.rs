// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Discrete release events on the price chart (v1: quarterly earnings, ADR-005).
//!
//! STABLE CONTRACT (series model, additive in ADR-005). `domain` converts
//! observations into [`EventColumns`]; this module only validates them and
//! places each one on a bar:
//!
//! > An event is placed on **the first bar whose end is after its release**:
//! > the bar containing the release, or the next bar when the release falls in
//! > a gap (after the close, a weekend, a holiday).
//!
//! So a marker never sits on a bar that closed before the release, and a
//! mid-session release stays on its own daily/weekly bar. Bar ends are derived
//! from the session table and the interval ([`BarClock`]); no column is stored.
//! Placement is computed once per [`crate::render::Chart::set_events`], never
//! per frame.

use crate::series::SessionColumns;
use crate::time::{Interval, IntervalUnit};
use crate::time_scale::index_at_or_before;
use crate::tz::UtcOffsets;
use std::fmt;

/// Group overlapping visible markers around their latest coordinate.
pub(crate) fn group_start(
    first: usize,
    end: usize,
    pitch: f64,
    distance: impl Fn(usize) -> f64,
) -> usize {
    let mut start = end - 1;
    while start > first && distance(start - 1) < pitch {
        start -= 1;
    }
    start
}

/// Longest fiscal label (`Q3 FY24`, as given by the source), printable ASCII.
pub const MAX_EVENT_LABEL: usize = 16;
/// Longest source name, printable ASCII.
pub const MAX_EVENT_SOURCE: usize = 32;
/// Most decimals for event values.
pub const MAX_EVENT_DECIMALS: u8 = 6;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum EventStatus {
    /// The reported value (an actual).
    Observed,
    /// Only an estimate exists (upcoming quarter): drawn hollow.
    Estimate,
}

/// When the value became public, as the source states it.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum EventRelease {
    /// Exact UTC instant (ms).
    Exact(i64),
    /// Exchange-local date only (days since 1970-01-01). Available from the
    /// first session open after it (resolved by `domain` with the calendar).
    DateOnly(i64),
    /// Not released yet (estimate for an upcoming quarter).
    Pending,
}

#[derive(Clone, PartialEq, Debug)]
pub struct Event {
    /// Fiscal label from the source (never inferred), e.g. `Q3 FY24`.
    pub label: String,
    /// Last day of the reporting period (days since 1970-01-01, civil date).
    pub period_end_day: i64,
    pub release: EventRelease,
    /// Instant the value became available: the exact release, or the resolved
    /// session open of a `DateOnly` release. `None` only for `Pending`.
    pub available_at: Option<i64>,
    pub status: EventStatus,
    pub actual: Option<f64>,
    pub estimate: Option<f64>,
}

#[derive(Clone, PartialEq, Debug)]
pub enum EventsError {
    /// Label empty, too long or not printable ASCII.
    InvalidLabel {
        index: usize,
    },
    InvalidSource,
    InvalidDecimals(u8),
    NonFinite {
        index: usize,
    },
    /// Fields contradict each other, e.g. an `Observed` event without an actual
    /// or release, or an `Estimate` with an actual.
    Inconsistent {
        index: usize,
    },
    /// Events must be sorted by `available_at`, pending ones last.
    NotSorted {
        index: usize,
    },
    BarIndexOutOfBounds {
        index: usize,
    },
    /// A bar starts outside every session of the table (can't derive its end).
    BarOutsideSessions {
        index: usize,
    },
    /// A session open is outside the UTC-offset table (W/M/Y bar ends).
    TzDoesNotCover {
        time: i64,
    },
}

impl fmt::Display for EventsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            EventsError::InvalidLabel { index } => write!(
                f,
                "event {index}: label must be 1..={MAX_EVENT_LABEL} printable ASCII bytes"
            ),
            EventsError::InvalidSource => write!(
                f,
                "event source must be 1..={MAX_EVENT_SOURCE} printable ASCII bytes"
            ),
            EventsError::InvalidDecimals(d) => {
                write!(f, "event decimals {d} > {MAX_EVENT_DECIMALS}")
            }
            EventsError::NonFinite { index } => write!(f, "event {index}: non-finite value"),
            EventsError::Inconsistent { index } => {
                write!(f, "event {index}: status, release and values disagree")
            }
            EventsError::NotSorted { index } => {
                write!(f, "event {index} is out of order (sort by availability)")
            }
            EventsError::BarIndexOutOfBounds { index } => {
                write!(f, "bar index {index} is out of bounds")
            }
            EventsError::BarOutsideSessions { index } => {
                write!(f, "bar {index} starts outside every session")
            }
            EventsError::TzDoesNotCover { time } => {
                write!(f, "UTC-offset table does not cover {time}")
            }
        }
    }
}

impl std::error::Error for EventsError {}

fn printable(s: &str, max: usize) -> bool {
    !s.is_empty() && s.len() <= max && s.bytes().all(|b| (0x20..=0x7e).contains(&b))
}

/// Validated events of one series. Row-oriented (not struct-of-arrays): there
/// are tens to hundreds per series and they are read only for layout/tooltips.
#[derive(Clone, PartialEq, Debug)]
pub struct EventColumns {
    events: Vec<Event>,
    decimals: u8,
    source: String,
}

impl EventColumns {
    pub(crate) fn heap_bytes(&self) -> usize {
        crate::reserved(&self.events)
            + self.source.capacity()
            + self
                .events
                .iter()
                .map(|event| event.label.capacity())
                .sum::<usize>()
    }

    /// Rules: labels/source printable ASCII; values finite; `Observed` has an
    /// actual and a non-pending release with `available_at`; `Estimate` has an
    /// estimate, no actual, `Pending` release and no `available_at`; sorted by
    /// `available_at` (non-decreasing), pending events last.
    pub fn new(events: Vec<Event>, decimals: u8, source: &str) -> Result<Self, EventsError> {
        if decimals > MAX_EVENT_DECIMALS {
            return Err(EventsError::InvalidDecimals(decimals));
        }
        if !printable(source, MAX_EVENT_SOURCE) {
            return Err(EventsError::InvalidSource);
        }
        let mut prev: Option<Option<i64>> = None;
        for (index, e) in events.iter().enumerate() {
            if !printable(&e.label, MAX_EVENT_LABEL) {
                return Err(EventsError::InvalidLabel { index });
            }
            if [e.actual, e.estimate]
                .into_iter()
                .flatten()
                .any(|v| !v.is_finite())
            {
                return Err(EventsError::NonFinite { index });
            }
            let ok = match e.status {
                EventStatus::Observed => {
                    e.actual.is_some()
                        && match e.release {
                            EventRelease::Exact(t) => e.available_at == Some(t),
                            EventRelease::DateOnly(_) => e.available_at.is_some(),
                            EventRelease::Pending => false,
                        }
                }
                EventStatus::Estimate => {
                    e.actual.is_none()
                        && e.estimate.is_some()
                        && e.release == EventRelease::Pending
                        && e.available_at.is_none()
                }
            };
            if !ok {
                return Err(EventsError::Inconsistent { index });
            }
            // Some(t) ascending, then None.
            let sorted = match (prev, e.available_at) {
                (None, _) => true,
                (Some(Some(p)), Some(t)) => t >= p,
                (Some(_), None) => true,
                (Some(None), Some(_)) => false,
            };
            if !sorted {
                return Err(EventsError::NotSorted { index });
            }
            prev = Some(e.available_at);
        }
        Ok(EventColumns {
            events,
            decimals,
            source: source.to_owned(),
        })
    }

    pub fn len(&self) -> usize {
        self.events.len()
    }
    pub fn is_empty(&self) -> bool {
        self.events.is_empty()
    }
    pub fn events(&self) -> &[Event] {
        &self.events
    }
    pub fn get(&self, i: usize) -> Option<&Event> {
        self.events.get(i)
    }
    pub fn decimals(&self) -> u8 {
        self.decimals
    }
    pub fn source(&self) -> &str {
        &self.source
    }
}

/// Derives bar ends `[start, end)` from bar starts, the interval and the
/// session table:
///
/// - S/min/H: `min(start + duration, close of the session containing start)`;
/// - `nD`: close of the n-th session from the one containing start;
/// - `nW` / `nM` / `nY`: close of the last session that opens within n calendar
///   weeks (Monday-based) / months / years of the bar's start, in exchange time.
///
/// Every end is capped at the next bar's start, so ends are strictly increasing
/// and each bar ends after it starts.
pub struct BarClock<'a> {
    times: &'a [i64],
    interval: Interval,
    sessions: &'a SessionColumns,
    tz: &'a UtcOffsets,
}

impl<'a> BarClock<'a> {
    pub fn new(
        times: &'a [i64],
        interval: Interval,
        sessions: &'a SessionColumns,
        tz: &'a UtcOffsets,
    ) -> Self {
        BarClock {
            times,
            interval,
            sessions,
            tz,
        }
    }

    /// End (exclusive, UTC ms) of bar `i` (`i < times.len()`).
    pub fn end(&self, i: usize) -> Result<i64, EventsError> {
        let &t = self
            .times
            .get(i)
            .ok_or(EventsError::BarIndexOutOfBounds { index: i })?;
        let open = self.sessions.open();
        let close = self.sessions.close();
        let k = index_at_or_before(open, crate::time::UtcMillis(t))
            .filter(|&k| t < close[k])
            .ok_or(EventsError::BarOutsideSessions { index: i })?;
        let count = usize::from(self.interval.count());
        let end = match self.interval.fixed_duration_ms() {
            Some(d) => t.saturating_add(d).min(close[k]),
            None => match self.interval.unit() {
                IntervalUnit::Day => close[(k.saturating_add(count - 1)).min(close.len() - 1)],
                unit => {
                    let key = |ms: i64| -> Result<i64, EventsError> {
                        let c = self
                            .tz
                            .civil(ms)
                            .ok_or(EventsError::TzDoesNotCover { time: ms })?;
                        Ok(match unit {
                            IntervalUnit::Week => c.epoch_week,
                            IntervalUnit::Month => i64::from(c.year) * 12 + i64::from(c.month) - 1,
                            _ => i64::from(c.year),
                        })
                    };
                    let limit = key(t)? + count as i64;
                    // Last session j >= k whose open is in the bar's period (monotone key).
                    let (mut lo, mut hi) = (k + 1, open.len());
                    while lo < hi {
                        let mid = lo + (hi - lo) / 2;
                        if key(open[mid])? < limit {
                            lo = mid + 1;
                        } else {
                            hi = mid;
                        }
                    }
                    close[lo - 1]
                }
            },
        };
        Ok(match self.times.get(i + 1) {
            Some(&next) => end.min(next),
            None => end,
        })
    }

    /// Where an event released at `r` goes (see the module docs).
    pub fn place(&self, r: i64) -> Result<Placement, EventsError> {
        let n = self.times.len();
        let Some(c) = index_at_or_before(self.times, crate::time::UtcMillis(r)) else {
            return Ok(Placement::BeforeFirstBar);
        };
        if self.end(c)? > r {
            Ok(Placement::Bar(c))
        } else if c + 1 < n {
            // times[c + 1] > r, and every bar ends after it starts.
            Ok(Placement::Bar(c + 1))
        } else {
            Ok(Placement::AfterLastBar)
        }
    }
}

/// Result of placing one release.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Placement {
    /// The first bar whose end is after the release.
    Bar(usize),
    /// Released at or after the end of the last loaded bar.
    AfterLastBar,
    /// Released before the first loaded bar starts: outside the loaded data,
    /// not shown (like price history before the first bar).
    BeforeFirstBar,
}

/// Counts of a placed event set (for the UI and tests).
#[derive(Copy, Clone, PartialEq, Eq, Debug, Default)]
pub struct EventStats {
    /// Released events on a loaded bar.
    pub on_bars: u32,
    /// Released after the last loaded bar: drawn in the first empty slot.
    pub after_last_bar: u32,
    /// Not released yet (estimates): drawn in the first empty slot.
    pub pending: u32,
    /// Released before the first loaded bar: not drawn.
    pub before_first_bar: u32,
}

/// Events placed on logical slots: a bar index, or `n_bars` for the first
/// empty slot right of the last bar. Slots are non-decreasing in event order.
#[derive(Clone, PartialEq, Debug, Default)]
pub struct PlacedEvents {
    /// `(slot, event index)`, ascending by slot.
    pub slots: Vec<(usize, u32)>,
    pub n_bars: usize,
    pub stats: EventStats,
}

impl PlacedEvents {
    pub fn place(events: &EventColumns, clock: &BarClock<'_>) -> Result<Self, EventsError> {
        let n = clock.times.len();
        let mut out = PlacedEvents {
            n_bars: n,
            ..PlacedEvents::default()
        };
        if n == 0 {
            return Ok(out);
        }
        for (i, e) in events.events().iter().enumerate() {
            let slot = match e.available_at {
                None => {
                    out.stats.pending += 1;
                    n
                }
                Some(r) => match clock.place(r)? {
                    Placement::Bar(b) => {
                        out.stats.on_bars += 1;
                        b
                    }
                    Placement::AfterLastBar => {
                        out.stats.after_last_bar += 1;
                        n
                    }
                    Placement::BeforeFirstBar => {
                        out.stats.before_first_bar += 1;
                        continue;
                    }
                },
            };
            out.slots.push((slot, i as u32));
        }
        debug_assert!(out.slots.windows(2).all(|w| w[0].0 <= w[1].0));
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::time::IntervalUnit as U;

    // Hand-computed instants (UTC ms, `date -u`): synthetic New York sessions
    // 09:30–16:00 local; EDT (UTC−4) until Sun 2024-11-03, EST (UTC−5) after.
    const MIN: i64 = 60_000;
    const OCT28_OPEN: i64 = 1_730_122_200_000; // Mon 13:30Z
    const NOV01_CLOSE: i64 = 1_730_491_200_000; // Fri 20:00Z
    const NOV04_OPEN: i64 = 1_730_730_600_000; // Mon 14:30Z (EST)
    const NOV08_CLOSE: i64 = 1_731_099_600_000; // Fri 21:00Z
    const DAY: i64 = 86_400_000;

    /// Mon 2024-10-28 .. Fri 2024-11-08 (10 sessions).
    fn sessions() -> SessionColumns {
        let mut open = Vec::new();
        let mut close = Vec::new();
        for d in 0..5 {
            open.push(OCT28_OPEN + d * DAY);
            close.push(OCT28_OPEN + d * DAY + 390 * MIN);
        }
        for d in 0..5 {
            open.push(NOV04_OPEN + d * DAY);
            close.push(NOV04_OPEN + d * DAY + 390 * MIN);
        }
        SessionColumns::from_columns(open, close).unwrap()
    }

    fn ny() -> UtcOffsets {
        // EDT until 2024-11-03T06:00Z, then EST.
        UtcOffsets::new(
            vec![OCT28_OPEN - 10 * DAY, 1_730_613_600_000],
            vec![-240, -300],
            OCT28_OPEN + 60 * DAY,
        )
        .unwrap()
    }

    fn iv(c: u32, u: U) -> Interval {
        Interval::new(c, u).unwrap()
    }

    #[test]
    fn intraday_bar_ends_cap_at_the_session_close_and_next_bar() {
        let s = sessions();
        let tz = ny();
        // 5-minute bars: the last bar of a session, then the next session's first.
        let last = s.close()[0] - 5 * MIN;
        let times = [s.open()[0], last, s.open()[1]];
        let c = BarClock::new(&times, iv(5, U::Minute), &s, &tz);
        assert_eq!(c.end(0).unwrap(), s.open()[0] + 5 * MIN);
        assert_eq!(c.end(1).unwrap(), s.close()[0]);
        assert_eq!(c.end(2).unwrap(), s.open()[1] + 5 * MIN);
        // A 1H bar starting at 15:30 ends at the 16:00 close, not 16:30.
        let t = [s.close()[0] - 30 * MIN];
        let c = BarClock::new(&t, iv(1, U::Hour), &s, &tz);
        assert_eq!(c.end(0).unwrap(), s.close()[0]);
        // A missing bar does not stretch the previous one past its own duration.
        let t = [s.open()[0], s.open()[0] + 10 * MIN];
        let c = BarClock::new(&t, iv(5, U::Minute), &s, &tz);
        assert_eq!(c.end(0).unwrap(), s.open()[0] + 5 * MIN);
    }

    #[test]
    fn daily_and_weekly_bar_ends_are_session_closes() {
        let s = sessions();
        let tz = ny();
        let times: Vec<i64> = s.open().to_vec();
        let c = BarClock::new(&times, iv(1, U::Day), &s, &tz);
        assert_eq!(c.end(4).unwrap(), NOV01_CLOSE);
        assert_eq!(c.end(9).unwrap(), NOV08_CLOSE);
        // Weekly: Mon 10-28 → Fri 11-01 close; Mon 11-04 → Fri 11-08 close.
        let weeks = [OCT28_OPEN, NOV04_OPEN];
        let c = BarClock::new(&weeks, iv(1, U::Week), &s, &tz);
        assert_eq!(c.end(0).unwrap(), NOV01_CLOSE);
        assert_eq!(c.end(1).unwrap(), NOV08_CLOSE);
        // Monthly bar of October ends at the last October session (Thu 10-31).
        let months = [OCT28_OPEN];
        let c = BarClock::new(&months, iv(1, U::Month), &s, &tz);
        assert_eq!(c.end(0).unwrap(), OCT28_OPEN + 3 * DAY + 390 * MIN);
    }

    #[test]
    fn bars_outside_sessions_are_an_error() {
        let s = sessions();
        let tz = ny();
        let t = [OCT28_OPEN - DAY];
        let c = BarClock::new(&t, iv(1, U::Day), &s, &tz);
        assert_eq!(c.end(0), Err(EventsError::BarOutsideSessions { index: 0 }));
        let t = [NOV01_CLOSE]; // exactly at a close: no session contains it
        let c = BarClock::new(&t, iv(5, U::Minute), &s, &tz);
        assert_eq!(c.end(0), Err(EventsError::BarOutsideSessions { index: 0 }));
    }

    #[test]
    fn placement_on_daily_bars() {
        let s = sessions();
        let tz = ny();
        let times: Vec<i64> = s.open().to_vec();
        let c = BarClock::new(&times, iv(1, U::Day), &s, &tz);
        // Wed 10-30 16:05 EDT (20:05Z), after the close → Thu 10-31 (index 3).
        assert_eq!(c.place(1_730_318_700_000).unwrap(), Placement::Bar(3));
        // Tue 10-29 12:03 EDT, mid-session → its own day (index 1).
        assert_eq!(c.place(1_730_217_780_000).unwrap(), Placement::Bar(1));
        // Exactly at the 16:00 close: that bar has ended → next day.
        assert_eq!(c.place(1_730_232_000_000).unwrap(), Placement::Bar(2));
        // Before the first open, same day: the first bar contains nothing earlier.
        assert_eq!(c.place(OCT28_OPEN - 1).unwrap(), Placement::BeforeFirstBar);
        // After the last close.
        assert_eq!(c.place(NOV08_CLOSE).unwrap(), Placement::AfterLastBar);
        assert_eq!(c.place(NOV08_CLOSE - 1).unwrap(), Placement::Bar(9));
    }

    #[test]
    fn placement_on_weekly_bars_keeps_mid_week_releases_on_their_week() {
        let s = sessions();
        let tz = ny();
        let weeks = [OCT28_OPEN, NOV04_OPEN];
        let c = BarClock::new(&weeks, iv(1, U::Week), &s, &tz);
        // Wed 10-30 after close → still week 1 (ends Fri 11-01 close).
        assert_eq!(c.place(1_730_318_700_000).unwrap(), Placement::Bar(0));
        // Fri 11-01 16:05 EDT, after week 1's last close → week 2.
        assert_eq!(c.place(1_730_491_500_000).unwrap(), Placement::Bar(1));
    }

    fn ev(available_at: Option<i64>, status: EventStatus) -> Event {
        Event {
            label: "Q1 FY25".into(),
            period_end_day: 20_000,
            release: match (status, available_at) {
                (EventStatus::Observed, Some(t)) => EventRelease::Exact(t),
                _ => EventRelease::Pending,
            },
            available_at,
            status,
            actual: (status == EventStatus::Observed).then_some(1.0),
            estimate: Some(0.9),
        }
    }

    #[test]
    fn event_columns_validate_order_and_consistency() {
        use EventStatus::*;
        let ok = vec![
            ev(Some(1), Observed),
            ev(Some(1), Observed),
            ev(Some(5), Observed),
            ev(None, Estimate),
        ];
        assert!(EventColumns::new(ok, 2, "Synthetic").is_ok());
        let unsorted = vec![ev(Some(5), Observed), ev(Some(1), Observed)];
        assert_eq!(
            EventColumns::new(unsorted, 2, "S"),
            Err(EventsError::NotSorted { index: 1 })
        );
        let pending_first = vec![ev(None, Estimate), ev(Some(1), Observed)];
        assert_eq!(
            EventColumns::new(pending_first, 2, "S"),
            Err(EventsError::NotSorted { index: 1 })
        );
        let mut no_actual = ev(Some(1), Observed);
        no_actual.actual = None;
        assert_eq!(
            EventColumns::new(vec![no_actual], 2, "S"),
            Err(EventsError::Inconsistent { index: 0 })
        );
        let mut est_with_actual = ev(None, Estimate);
        est_with_actual.actual = Some(1.0);
        assert_eq!(
            EventColumns::new(vec![est_with_actual], 2, "S"),
            Err(EventsError::Inconsistent { index: 0 })
        );
        let mut bad_label = ev(Some(1), Observed);
        bad_label.label = "Q1 FY25 \u{e9}".into();
        assert_eq!(
            EventColumns::new(vec![bad_label], 2, "S"),
            Err(EventsError::InvalidLabel { index: 0 })
        );
        let mut nan = ev(Some(1), Observed);
        nan.estimate = Some(f64::NAN);
        assert_eq!(
            EventColumns::new(vec![nan], 2, "S"),
            Err(EventsError::NonFinite { index: 0 })
        );
        assert_eq!(
            EventColumns::new(vec![], 2, ""),
            Err(EventsError::InvalidSource)
        );
        assert_eq!(
            EventColumns::new(vec![], 7, "S"),
            Err(EventsError::InvalidDecimals(7))
        );
    }

    #[test]
    fn placed_events_count_every_outcome() {
        use EventStatus::*;
        let s = sessions();
        let tz = ny();
        let times: Vec<i64> = s.open().to_vec();
        let clock = BarClock::new(&times, iv(1, U::Day), &s, &tz);
        let events = EventColumns::new(
            vec![
                ev(Some(OCT28_OPEN - DAY), Observed), // before the data
                ev(Some(1_730_318_700_000), Observed),
                ev(Some(1_730_318_700_000), Observed), // same bar
                ev(Some(NOV08_CLOSE + MIN), Observed), // after the last bar
                ev(None, Estimate),
            ],
            2,
            "Synthetic",
        )
        .unwrap();
        let p = PlacedEvents::place(&events, &clock).unwrap();
        assert_eq!(p.slots, vec![(3, 1), (3, 2), (10, 3), (10, 4)]);
        assert_eq!(
            p.stats,
            EventStats {
                on_bars: 2,
                after_last_bar: 1,
                pending: 1,
                before_first_bar: 1
            }
        );
    }
}

#[cfg(test)]
mod extreme_clock_tests {
    use super::*;

    #[test]
    fn clips_overflowing_end_to_session_close_and_rejects_bad_index() {
        let start = i64::MAX - 2;
        let times = [start];
        let sessions = SessionColumns::from_columns(vec![start], vec![i64::MAX]).unwrap();
        let tz = UtcOffsets::fixed(0, start, i64::MAX).unwrap();
        let clock = BarClock::new(&times, "1".parse().unwrap(), &sessions, &tz);
        assert_eq!(clock.end(0), Ok(i64::MAX));
        assert_eq!(
            clock.end(1),
            Err(EventsError::BarIndexOutOfBounds { index: 1 })
        );
        assert_eq!(clock.place(start + 1), Ok(Placement::Bar(0)));
        assert_eq!(clock.place(i64::MAX), Ok(Placement::AfterLastBar));
    }
}
