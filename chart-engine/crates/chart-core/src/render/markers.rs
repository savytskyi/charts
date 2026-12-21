// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Release-event markers (ADR-005): grouping of overlapping markers and the
//! tooltip text. Placement on bars is in [`crate::events`]; geometry is written
//! by `scene`.
//!
//! **Grouping.** A marker sits at the center of its own bar (also when zoomed
//! out to LOD buckets), never at a bucket center. Scanning from the right, the
//! latest marker starts a group at its own slot and every earlier marker closer
//! than one `pitch` joins it; the next one further left starts a new group. A
//! group is drawn at its **latest** member, so no member is drawn before its
//! release. Groups can't chain (the anchor is fixed), drawn markers are always
//! ≥ one pitch apart, and the result depends only on bar spacing (zoom), not on
//! the pan position. Cost O(events) per zoom change.

use super::format;
use crate::events::{EventColumns, EventRelease, EventStatus, PlacedEvents, group_start};
use crate::tz::UtcOffsets;
use std::fmt::Write;

/// Marker and tooltip geometry in CSS px.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct EventStyle {
    /// Marker diameter.
    pub size: f64,
    /// Minimum distance between drawn marker centers; closer markers group.
    pub pitch: f64,
    /// Gap between the marker strip and the plot bottom.
    pub bottom_pad: f64,
    /// Extra hit area around a marker.
    pub hit_pad: f64,
    /// Gap between the marker top and the tooltip box.
    pub tip_gap: f64,
    pub tip_pad_x: f64,
    pub tip_pad_y: f64,
    /// Gap between the tooltip's key and value columns.
    pub tip_col_gap: f64,
    /// Extra px per tooltip row over the font line height.
    pub tip_row_extra: f64,
    /// Members listed in a grouped tooltip before "+N more".
    pub tip_max_rows: usize,
}

impl Default for EventStyle {
    fn default() -> Self {
        EventStyle {
            size: 15.0,
            pitch: 18.0,
            bottom_pad: 4.0,
            hit_pad: 2.0,
            tip_gap: 6.0,
            tip_pad_x: 8.0,
            tip_pad_y: 6.0,
            tip_col_gap: 12.0,
            tip_row_extra: 3.0,
            tip_max_rows: 4,
        }
    }
}

impl EventStyle {
    pub(crate) fn valid(&self) -> bool {
        let pos = |v: f64| v.is_finite() && v > 0.0;
        let nonneg = |v: f64| v.is_finite() && v >= 0.0;
        pos(self.size)
            && self.pitch.is_finite()
            && self.pitch >= self.size
            && nonneg(self.bottom_pad)
            && nonneg(self.hit_pad)
            && nonneg(self.tip_gap)
            && nonneg(self.tip_pad_x)
            && nonneg(self.tip_pad_y)
            && nonneg(self.tip_col_gap)
            && nonneg(self.tip_row_extra)
            && self.tip_max_rows >= 1
    }
}

/// One drawn marker: members `first..first + count` of `PlacedEvents::slots`.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct Group {
    pub first: usize,
    pub count: usize,
    /// Logical slot drawn at: the latest member's bar (or `n_bars`).
    pub slot: usize,
    /// Some member is observed (filled marker).
    pub observed: bool,
}

/// Groups `placed` for `spacing` CSS px per bar (see the module docs).
pub fn group(
    placed: &PlacedEvents,
    events: &EventColumns,
    spacing: f64,
    pitch: f64,
    out: &mut Vec<Group>,
) {
    out.clear();
    let s = &placed.slots;
    let mut end = s.len();
    while end > 0 {
        let anchor = s[end - 1].0;
        let start = group_start(0, end, pitch, |i| (anchor - s[i].0) as f64 * spacing);
        let observed = s[start..end].iter().any(|&(_, e)| {
            events
                .get(e as usize)
                .is_some_and(|ev| ev.status == EventStatus::Observed)
        });
        out.push(Group {
            first: start,
            count: end - start,
            slot: anchor,
            observed,
        });
        end = start;
    }
    out.reverse();
}

/// Glyph of a marker: `E` (one event) or the group size (`9+` above nine).
pub fn glyph(out: &mut String, count: usize) {
    out.clear();
    match count {
        0 | 1 => out.push('E'),
        2..=9 => {
            let _ = write!(out, "{count}");
        }
        _ => out.push_str("9+"),
    }
}

/// Reused tooltip text: a title and key/value rows.
#[derive(Default)]
pub struct TipText {
    pub title: String,
    rows: Vec<(String, String)>,
    n: usize,
}

impl TipText {
    pub(crate) fn heap_bytes(&self) -> usize {
        crate::reserved(&self.rows)
            + self.title.capacity()
            + self
                .rows
                .iter()
                .map(|(a, b)| a.capacity() + b.capacity())
                .sum::<usize>()
    }

    pub fn clear(&mut self) {
        self.title.clear();
        self.n = 0;
    }
    /// A new empty row (reusing earlier rows' capacity).
    pub fn row(&mut self) -> (&mut String, &mut String) {
        if self.n == self.rows.len() {
            self.rows.push((String::new(), String::new()));
        }
        let r = &mut self.rows[self.n];
        self.n += 1;
        r.0.clear();
        r.1.clear();
        (&mut r.0, &mut r.1)
    }
    pub fn rows(&self) -> &[(String, String)] {
        &self.rows[..self.n]
    }
}

/// What the tooltip needs to know about the chart.
pub struct TipContext<'a> {
    pub events: &'a EventColumns,
    pub placed: &'a PlacedEvents,
    pub times: &'a [i64],
    pub tz: &'a UtcOffsets,
}

impl TipContext<'_> {
    fn push_instant(&self, out: &mut String, t: i64) {
        match (self.tz.civil(t), self.tz.offset_at(t)) {
            (Some(c), Some(off)) => format::push_local_datetime(out, &c, off),
            // Never UTC: outside the offset table there is no exchange time.
            _ => out.push_str("n/a (outside time-zone table)"),
        }
    }

    fn push_value(&self, out: &mut String, v: f64) {
        format::push_price(out, v, self.events.decimals());
    }

    /// Full details of one event placed at `slot`.
    pub fn single(&self, tip: &mut TipText, event: usize, slot: usize) {
        tip.clear();
        let Some(e) = self.events.get(event) else {
            return;
        };
        let _ = write!(tip.title, "{} EPS", e.label);
        let (k, v) = tip.row();
        k.push_str("Status");
        v.push_str(match e.status {
            EventStatus::Observed => "Observed",
            EventStatus::Estimate => "Estimate (not reported yet)",
        });
        let (k, v) = tip.row();
        k.push_str("Period end");
        format::push_iso_date(v, e.period_end_day);
        let (k, v) = tip.row();
        k.push_str("Released");
        match e.release {
            EventRelease::Exact(t) => self.push_instant(v, t),
            EventRelease::DateOnly(d) => {
                format::push_iso_date(v, d);
                v.push_str(" (date only)");
            }
            EventRelease::Pending => v.push_str("not yet"),
        }
        let (k, v) = tip.row();
        k.push_str("On chart");
        if e.release == EventRelease::Pending {
            v.push_str("upcoming, after the last bar");
        } else if let Some(&t) = self.times.get(slot) {
            self.push_instant(v, t);
            v.push_str(" bar");
        } else {
            v.push_str("after the last bar");
        }
        if let Some(a) = e.actual {
            let (k, v) = tip.row();
            k.push_str("EPS");
            self.push_value(v, a);
        }
        if let Some(est) = e.estimate {
            let (k, v) = tip.row();
            k.push_str("EPS estimate");
            self.push_value(v, est);
        }
        let (k, v) = tip.row();
        k.push_str("Source");
        v.push_str(self.events.source());
    }

    /// Compact rows of a group, newest first, at most `max_rows` then `+N more`.
    pub fn grouped(&self, tip: &mut TipText, first: usize, count: usize, max_rows: usize) {
        tip.clear();
        let _ = write!(tip.title, "{count} earnings releases");
        let members = &self.placed.slots[first..first + count];
        for &(_, ei) in members.iter().rev().take(max_rows) {
            let Some(e) = self.events.get(ei as usize) else {
                continue;
            };
            let (k, v) = tip.row();
            k.push_str(&e.label);
            match (e.actual, e.estimate) {
                (Some(a), Some(est)) => {
                    v.push_str("EPS ");
                    self.push_value(v, a);
                    v.push_str(", est ");
                    self.push_value(v, est);
                }
                (Some(a), None) => {
                    v.push_str("EPS ");
                    self.push_value(v, a);
                }
                (None, Some(est)) => {
                    v.push_str("est ");
                    self.push_value(v, est);
                }
                (None, None) => v.push_str("--"),
            }
            match e.release {
                EventRelease::Exact(t) => {
                    v.push_str(", ");
                    match self.tz.civil(t) {
                        Some(c) => format::push_iso_date(v, c.epoch_day),
                        None => v.push_str("n/a"),
                    }
                }
                EventRelease::DateOnly(d) => {
                    v.push_str(", ");
                    format::push_iso_date(v, d);
                }
                EventRelease::Pending => v.push_str(", upcoming"),
            }
        }
        if count > max_rows {
            let (k, v) = tip.row();
            let _ = write!(k, "+{} more", count - max_rows);
            v.push_str("zoom in to separate");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::{Event, EventRelease, EventStatus};

    fn events(n: usize) -> EventColumns {
        EventColumns::new(
            (0..n)
                .map(|i| Event {
                    label: format!("Q{} FY{}", i % 4 + 1, 20 + i / 4),
                    period_end_day: 19_000 + 91 * i as i64,
                    release: EventRelease::Exact(i as i64),
                    available_at: Some(i as i64),
                    status: EventStatus::Observed,
                    actual: Some(1.0),
                    estimate: None,
                })
                .collect(),
            2,
            "Synthetic",
        )
        .unwrap()
    }

    fn placed(slots: &[usize]) -> PlacedEvents {
        PlacedEvents {
            slots: slots
                .iter()
                .enumerate()
                .map(|(i, &s)| (s, i as u32))
                .collect(),
            n_bars: 1000,
            ..PlacedEvents::default()
        }
    }

    fn spans(g: &[Group]) -> Vec<(usize, usize, usize)> {
        g.iter().map(|g| (g.first, g.count, g.slot)).collect()
    }

    #[test]
    fn groups_anchor_at_the_latest_member_and_never_chain() {
        let ev = events(6);
        let mut out = Vec::new();
        // 6 px per bar, pitch 18 → members < 3 bars left of the anchor join.
        // Slots 10, 12, 14, 16, 18, 30 (all 2 bars apart: a chain if anchors moved).
        group(&placed(&[10, 12, 14, 16, 18, 30]), &ev, 6.0, 18.0, &mut out);
        assert_eq!(
            spans(&out),
            vec![(0, 1, 10), (1, 2, 14), (3, 2, 18), (5, 1, 30)]
        );
        // Drawn markers are at least one pitch apart.
        assert!(
            out.windows(2)
                .all(|w| (w[1].slot - w[0].slot) as f64 * 6.0 >= 18.0)
        );
        // Zoomed in, nothing overlaps: one group per event.
        group(
            &placed(&[10, 12, 14, 16, 18, 30]),
            &ev,
            10.0,
            18.0,
            &mut out,
        );
        assert_eq!(out.len(), 6);
        // Same bar always groups.
        group(&placed(&[5, 5, 5]), &ev, 50.0, 18.0, &mut out);
        assert_eq!(spans(&out), vec![(0, 3, 5)]);
        group(&placed(&[]), &ev, 6.0, 18.0, &mut out);
        assert!(out.is_empty());
    }

    #[test]
    fn glyphs() {
        let mut s = String::new();
        for (n, want) in [(1, "E"), (2, "2"), (9, "9"), (10, "9+"), (40, "9+")] {
            glyph(&mut s, n);
            assert_eq!(s, want);
        }
    }
}
