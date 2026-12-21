// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Release-event markers and tooltip (ADR-005, protocol v3). Data is hand-built;
//! bar ends in the property test come from an independent reference (fixed
//! session hours), not from `BarClock`. The synthetic-calendar placements
//! (DST, holidays, half days) are in `crates/chart-fixtures/tests/earnings.rs`.

use super::protocol::{self as p, kind, marker, marker_flags as mf, tip};
use super::scene::{Chart, ChartError, Layer};
use super::tests::{Buf, DAY, Lbl, MIN, T0, chart_with, f, minute_bars, walk};
use crate::events::{Event, EventColumns, EventRelease, EventStats, EventStatus, EventsError};
use crate::series::SessionColumns;
use crate::time::{Interval, IntervalUnit};
use proptest::prelude::*;

const OPEN_OFF: i64 = 14 * 60 * MIN + 30 * MIN; // 09:30 at UTC−5
const CLOSE_OFF: i64 = 21 * 60 * MIN; // 16:00 at UTC−5

/// Weekday sessions 14:30Z–21:00Z for every day that has a bar.
fn sessions_for(times: &[i64]) -> SessionColumns {
    let mut days: Vec<i64> = times.iter().map(|t| t.div_euclid(DAY) * DAY).collect();
    days.dedup();
    SessionColumns::from_columns(
        days.iter().map(|d| d + OPEN_OFF).collect(),
        days.iter().map(|d| d + CLOSE_OFF).collect(),
    )
    .unwrap()
}

fn minutes(n: u32) -> Interval {
    Interval::new(n, IntervalUnit::Minute).unwrap()
}

fn observed(label: &str, r: i64, actual: f64, estimate: Option<f64>) -> Event {
    Event {
        label: label.into(),
        period_end_day: 19_722, // 2023-12-31
        release: EventRelease::Exact(r),
        available_at: Some(r),
        status: EventStatus::Observed,
        actual: Some(actual),
        estimate,
    }
}

fn pending(label: &str, estimate: f64) -> Event {
    Event {
        label: label.into(),
        period_end_day: 19_812, // 2024-03-30
        release: EventRelease::Pending,
        available_at: None,
        status: EventStatus::Estimate,
        actual: None,
        estimate: Some(estimate),
    }
}

/// The golden scene's events: bar 570 alone, bars 580/581 (1 bar apart:
/// grouped at 8 px), one pending estimate. Returns the single marker's center.
pub(crate) fn golden_events(c: &mut Chart) -> (f64, f64) {
    let t = c.series().columns().time().to_vec();
    let ev = EventColumns::new(
        vec![
            observed("Q1 FY24", t[570] + 30_000, 1.23, Some(1.18)),
            observed("Q2 FY24", t[580] + 1, 0.5, None),
            observed("Q3 FY24", t[581], -0.07, Some(0.02)),
            pending("Q4 FY24", 1.4),
        ],
        2,
        "Synthetic",
    )
    .unwrap();
    let _ = c.set_events(ev, &sessions_for(&t), minutes(1)).unwrap();
    marker_center(c, 570)
}

fn marker_center(c: &Chart, slot: usize) -> (f64, f64) {
    let tf = c
        .viewport()
        .time()
        .transform(c.series().columns().time())
        .unwrap();
    let e = &c.config().events;
    (
        tf.logical_to_x(slot as f64),
        c.layout().plot_h - e.bottom_pad - e.size / 2.0,
    )
}

/// EVENT_MARKERS records as (x, y, size, flags, first, count).
fn markers(c: &mut Chart) -> Vec<(f32, f32, f32, u32, u32, u32)> {
    let w = c.render(Layer::Main).to_vec();
    let b = Buf::parse(&w, p::LAYER_MAIN);
    b.records(kind::EVENT_MARKERS)
        .iter()
        .map(|r| {
            (
                f(r[marker::X]),
                f(r[marker::Y]),
                f(r[marker::SIZE]),
                r[marker::FLAGS],
                r[marker::FIRST],
                r[marker::COUNT],
            )
        })
        .collect()
}

struct Tip {
    first: u32,
    count: u32,
    flags: u32,
    bx: f32,
    by: f32,
    bw: f32,
    bh: f32,
    labels: Vec<Lbl>,
}

impl Tip {
    fn texts(&self) -> Vec<&str> {
        self.labels.iter().map(|l| l.text.as_str()).collect()
    }
    /// Value right of `key` on the same row.
    fn value(&self, key: &str) -> &str {
        let k = self
            .labels
            .iter()
            .find(|l| l.kind == p::label::TIP_KEY && l.text == key)
            .unwrap_or_else(|| panic!("no tip key {key}: {:?}", self.texts()));
        self.labels
            .iter()
            .find(|l| l.kind == p::label::TIP_VALUE && l.y == k.y)
            .map(|l| l.text.as_str())
            .expect("value on the key's row")
    }
}

fn tip(c: &mut Chart) -> Option<Tip> {
    let w = c.render(Layer::Overlay).to_vec();
    let b = Buf::parse(&w, p::LAYER_OVERLAY);
    let r = b.records(kind::EVENT_TIP).first().map(|r| r.to_vec())?;
    let labels = b
        .labels()
        .into_iter()
        .filter(|l| (p::label::TIP_TITLE..=p::label::TIP_VALUE).contains(&l.kind))
        .collect();
    Some(Tip {
        first: r[tip::FIRST],
        count: r[tip::COUNT],
        flags: r[tip::FLAGS],
        bx: f(r[tip::BOX_X]),
        by: f(r[tip::BOX_Y]),
        bw: f(r[tip::BOX_W]),
        bh: f(r[tip::BOX_H]),
        labels,
    })
}

fn golden_chart() -> (Chart, (f64, f64)) {
    let mut c = chart_with(8.0, minute_bars(600), 480.0, 240.0, 2.0);
    let m = golden_events(&mut c);
    (c, m)
}

#[test]
fn markers_sit_on_their_own_bar_and_group_when_they_would_overlap() {
    let (mut c, _) = golden_chart();
    let ms = markers(&mut c);
    let xs: Vec<f32> = [570, 581, 600]
        .iter()
        .map(|&s| marker_center(&c, s).0 as f32)
        .collect();
    let x = |slot: usize| xs[[570, 581, 600].iter().position(|&s| s == slot).unwrap()];
    // Single at bar 570 (filled, glyph E); 580+581 grouped at the latest (581);
    // the pending estimate in the first empty slot (600), hollow.
    assert_eq!(ms.len(), 3, "{ms:?}");
    assert_eq!(
        (ms[0].0, ms[0].3, ms[0].4, ms[0].5),
        (x(570), mf::OBSERVED, 0, 1)
    );
    assert_eq!(
        (ms[1].0, ms[1].3, ms[1].4, ms[1].5),
        (x(581), mf::OBSERVED | mf::GROUPED, 1, 2)
    );
    assert_eq!(
        (ms[2].0, ms[2].3, ms[2].4, ms[2].5),
        (x(600), mf::AFTER_LAST_BAR, 3, 1)
    );
    // Same strip, inside the plot.
    let plot_h = c.layout().plot_h as f32;
    assert!(
        ms.iter()
            .all(|m| m.1 == ms[0].1 && m.1 + m.2 / 2.0 <= plot_h)
    );
    // Glyph labels centered on each marker.
    let w = c.render(Layer::Main).to_vec();
    let glyphs: Vec<(f32, String, u32)> = Buf::parse(&w, p::LAYER_MAIN)
        .labels()
        .into_iter()
        .filter(|l| l.kind == p::label::MARKER_GLYPH)
        .map(|l| (l.x, l.text, l.style >> p::label::EXTRA_SHIFT))
        .collect();
    assert_eq!(
        glyphs,
        vec![
            (x(570), "E".to_string(), 1),
            (x(581), "2".to_string(), 1),
            (x(600), "E".to_string(), 0)
        ]
    );
    // Zoomed in far enough, 580 and 581 separate.
    let _ = c.zoom(x(581) as f64, 3.0);
    let ms = markers(&mut c);
    assert!(ms.iter().all(|m| m.5 == 1), "{ms:?}");
}

#[test]
fn hovering_a_marker_shows_its_details_and_leaves_main_untouched() {
    let (mut c, (mx, my)) = golden_chart();
    let main0 = c.render(Layer::Main).to_vec();
    let seq0 = c.seq(Layer::Main);
    let ch = c.pointer_move(mx + 3.0, my - 2.0);
    assert!(
        !c.is_dirty(Layer::Main),
        "hover dirties only the overlay ({ch:?})"
    );
    let t = tip(&mut c).expect("tooltip");
    assert_eq!(c.render(Layer::Main), &main0[..], "main bytes unchanged");
    assert_eq!(c.seq(Layer::Main), seq0);
    assert_eq!((t.first, t.count), (0, 1));
    assert_eq!(t.flags, mf::OBSERVED | p::tip_flags::POINTER);
    let title = &t.labels[0];
    assert_eq!(
        (
            title.kind,
            title.text.as_str(),
            title.style >> p::label::EXTRA_SHIFT
        ),
        (p::label::TIP_TITLE, "Q1 FY24 EPS", 1)
    );
    // Bar 570 = Wed 2024-01-03 17:30Z = 12:30 at UTC−5; released 30 s into it.
    assert_eq!(t.value("Status"), "Observed");
    assert_eq!(t.value("Period end"), "2023-12-31");
    assert_eq!(t.value("Released"), "2024-01-03 12:30 UTC-5");
    assert_eq!(t.value("On chart"), "2024-01-03 12:30 UTC-5 bar");
    assert_eq!(t.value("EPS"), "1.23");
    assert_eq!(t.value("EPS estimate"), "1.18");
    assert_eq!(t.value("Source"), "Synthetic");
    // Box above the marker, inside the plot, enclosing every label.
    let l = c.layout();
    assert!(t.bx >= 0.0 && t.bx + t.bw <= l.plot_w as f32 && t.by >= 0.0);
    assert!(t.by + t.bh <= (my - c.config().events.size / 2.0) as f32);
    for lb in &t.labels {
        assert!(lb.x0 >= t.bx && lb.x1 <= t.bx + t.bw + 0.01, "{lb:?}");
        assert!(lb.y0 >= t.by && lb.y1 <= t.by + t.bh + 0.01, "{lb:?}");
    }
}

#[test]
fn crosshair_on_the_marker_bar_shows_the_tooltip_without_the_pointer_flag() {
    let (mut c, (mx, _)) = golden_chart();
    let _ = c.pointer_move(mx, 40.0);
    let t = tip(&mut c).expect("tooltip via the crosshair's bar");
    assert_eq!((t.first, t.count, t.flags), (0, 1, mf::OBSERVED));
    // One bar to the left: no event there.
    let _ = c.pointer_move(mx - 8.0, 40.0);
    assert!(tip(&mut c).is_none());
    // Off the plot: nothing.
    let _ = c.pointer_leave();
    assert!(tip(&mut c).is_none());
}

#[test]
fn grouped_and_pending_tooltips() {
    let (mut c, (_, my)) = golden_chart();
    let gx = marker_center(&c, 581).0;
    let _ = c.pointer_move(gx, my);
    let t = tip(&mut c).expect("group tooltip");
    assert_eq!((t.first, t.count), (1, 2));
    assert_eq!(t.labels[0].text, "2 earnings releases");
    // Newest first; Q3's release is bar 581's start = 2024-01-03 17:41Z = 12:41 local.
    assert_eq!(t.value("Q3 FY24"), "EPS -0.07, est 0.02, 2024-01-03");
    assert_eq!(t.value("Q2 FY24"), "EPS 0.50, 2024-01-03");
    let keys: Vec<&str> = t
        .labels
        .iter()
        .filter(|l| l.kind == p::label::TIP_KEY)
        .map(|l| l.text.as_str())
        .collect();
    assert_eq!(keys, ["Q3 FY24", "Q2 FY24"]);

    let px = marker_center(&c, 600).0;
    let _ = c.pointer_move(px, my);
    let t = tip(&mut c).expect("pending tooltip in the empty slot");
    assert_eq!(t.flags, mf::AFTER_LAST_BAR | p::tip_flags::POINTER);
    assert_eq!(
        t.labels[0].style >> p::label::EXTRA_SHIFT,
        2,
        "estimate title"
    );
    assert_eq!(t.value("Status"), "Estimate (not reported yet)");
    assert_eq!(t.value("Released"), "not yet");
    assert_eq!(t.value("On chart"), "upcoming, after the last bar");
    assert_eq!(t.value("EPS estimate"), "1.40");
    assert!(!t.texts().contains(&"EPS"), "no actual for an estimate");
}

#[test]
fn many_grouped_events_list_the_newest_then_a_count() {
    let mut c = chart_with(0.05, minute_bars(20_000), 1000.0, 500.0, 1.0);
    let t = c.series().columns().time().to_vec();
    let evs: Vec<Event> = (0..7)
        .map(|i| {
            observed(
                &format!("Q{} FY2{i}", i % 4 + 1),
                t[19_000 + i * 50],
                1.0,
                None,
            )
        })
        .collect();
    let _ = c
        .set_events(
            EventColumns::new(evs, 2, "S").unwrap(),
            &sessions_for(&t),
            minutes(1),
        )
        .unwrap();
    let ms = markers(&mut c);
    assert_eq!(ms.len(), 1, "all within one pitch at 0.05 px/bar: {ms:?}");
    assert_eq!(ms[0].5, 7);
    let (x, y) = (ms[0].0 as f64, ms[0].1 as f64);
    let _ = c.pointer_move(x, y);
    let tp = tip(&mut c).unwrap();
    let keys: Vec<&str> = tp
        .labels
        .iter()
        .filter(|l| l.kind == p::label::TIP_KEY)
        .map(|l| l.text.as_str())
        .collect();
    assert_eq!(
        keys,
        ["Q3 FY26", "Q2 FY25", "Q1 FY24", "Q4 FY23", "+3 more"]
    );
}

#[test]
fn events_need_a_series_and_a_new_load_clears_them() {
    let mut c = Chart::new(
        super::scene::RenderConfig::default(),
        crate::time_scale::TimeScaleConfig::default(),
        crate::price_scale::PriceScaleConfig::default(),
    )
    .unwrap();
    let ev = EventColumns::new(vec![pending("Q1 FY24", 1.0)], 2, "S").unwrap();
    let s = sessions_for(&[T0 + OPEN_OFF]);
    assert_eq!(
        c.set_events(ev.clone(), &s, minutes(1)),
        Err(ChartError::NoSeries)
    );

    let (mut c, _) = golden_chart();
    assert_eq!(
        c.event_stats(),
        Some(EventStats {
            on_bars: 3,
            after_last_bar: 0,
            pending: 1,
            before_first_bar: 0
        })
    );
    // Bars outside the session table: rejected, previous events kept.
    let t = c.series().columns().time().to_vec();
    let ev = EventColumns::new(vec![observed("Q1 FY24", t[570], 1.0, None)], 2, "S").unwrap();
    let bad = SessionColumns::from_columns(vec![T0], vec![T0 + MIN]).unwrap();
    assert_eq!(
        c.set_events(ev, &bad, minutes(1)),
        Err(ChartError::Events(EventsError::BarOutsideSessions {
            index: 570
        }))
    );
    assert_eq!(c.event_stats().map(|s| s.on_bars), Some(3));
    let _ = c
        .load(minute_bars(600), super::tests::tz_minus5(), 2)
        .unwrap();
    assert_eq!(c.event_stats(), None);
    assert!(markers(&mut c).is_empty());
}

// ── property: never before release, never overlapping, at every zoom ─────

/// `k`-minute bars (k = 0: daily) on weekday sessions 14:30Z–21:00Z (or daily bars at the
/// open), dropping bars where `skip` says so (gaps).
fn bars(k: i64, days: i64, skip: &[bool]) -> Vec<i64> {
    let mut t = Vec::new();
    let mut i = 0usize;
    for d in 0..days {
        let day = T0 + d * DAY;
        if (day / DAY + 3).rem_euclid(7) >= 5 {
            continue;
        }
        // A partial last bar when k doesn't divide the session (60 → 15:30–16:00).
        let per = if k == 0 { 1 } else { (390 + k - 1) / k };
        for j in 0..per {
            if !skip.get(i % skip.len().max(1)).copied().unwrap_or(false) {
                t.push(day + OPEN_OFF + j * k * MIN);
            }
            i += 1;
        }
    }
    t
}

/// Independent bar end: the bar's own duration (or the session for daily
/// bars), capped at its session's 16:00 close and at the next bar's start.
fn ref_end(times: &[i64], i: usize, k: i64) -> i64 {
    let t = times[i];
    let close = t.div_euclid(DAY) * DAY + CLOSE_OFF;
    let own = if k == 0 {
        close
    } else {
        (t + k * MIN).min(close)
    };
    times.get(i + 1).map_or(own, |&n| own.min(n))
}

/// First bar whose end is after `r`, by linear scan; `n` if none.
fn ref_slot(times: &[i64], r: i64, k: i64) -> usize {
    (0..times.len())
        .find(|&i| ref_end(times, i, k) > r)
        .unwrap_or(times.len())
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(96))]

    #[test]
    fn markers_never_appear_before_release_and_never_overlap(
        k in prop::sample::select(vec![0i64, 1, 5, 30, 60]),
        skip in prop::collection::vec(prop::bool::weighted(0.1), 1..20),
        rel in prop::collection::vec(0.0f64..1.0, 1..60),
        n_pending in 0usize..3,
        width in 200.0f64..1400.0,
        dpr in prop::sample::select(vec![1.0f64, 2.0]),
        zoom in -6.0f64..3.0,
        pan in -2000.0f64..2000.0,
    ) {
        let days = if k == 0 { 400 } else { 12 };
        let times = bars(k, days, &skip);
        prop_assume!(times.len() >= 2);
        let (t0, t1) = (times[0], *times.last().unwrap());
        // Releases from two days before the data to two days after it.
        let mut rs: Vec<i64> = rel
            .iter()
            .map(|u| t0 - 2 * DAY + (u * (t1 - t0 + 4 * DAY) as f64) as i64)
            .collect();
        rs.sort_unstable();
        let mut evs: Vec<Event> = rs
            .iter()
            .enumerate()
            .map(|(i, &r)| observed(&format!("Q{} FY{}", i % 4 + 1, i / 4), r, 1.0, None))
            .collect();
        evs.extend((0..n_pending).map(|i| pending(&format!("E{i}"), 1.0)));
        let total = evs.len() as u32;
        let interval = if k == 0 {
            Interval::new(1, IntervalUnit::Day).unwrap()
        } else {
            minutes(k as u32)
        };
        let mut c = chart_with(6.0, walk(times.clone(), 3), width, 400.0, dpr);
        let _ = c
            .set_events(EventColumns::new(evs, 2, "S").unwrap(), &sessions_for(&times), interval)
            .unwrap();
        let _ = c.zoom(width / 2.0, zoom.exp());
        let _ = c.pan(pan);

        let st = c.event_stats().unwrap();
        prop_assert_eq!(st.on_bars + st.after_last_bar + st.pending + st.before_first_bar, total);
        let n = times.len();
        let (events, placed) = c.events().map(|(e, p)| (e.clone(), p.clone())).unwrap();
        // Each event's own slot is exactly the first bar whose end is after its release.
        for &(slot, ei) in &placed.slots {
            match events.get(ei as usize).unwrap().available_at {
                Some(r) => {
                    prop_assert!(r >= t0, "released before the data must not be drawn");
                    prop_assert_eq!(slot, ref_slot(&times, r, k), "event {} at {}", ei, r);
                }
                None => prop_assert_eq!(slot, n),
            }
        }

        let tf = c.viewport().time().transform(&times).unwrap();
        let pitch = c.config().events.pitch as f32;
        let ms = markers(&mut c);
        for w in ms.windows(2) {
            prop_assert!(w[1].0 - w[0].0 >= pitch - 1e-3, "overlap {:?}", w);
        }
        for m in &ms {
            let drawn = tf.x_to_logical(f64::from(m.0)).round() as usize;
            for ei in m.4..m.4 + m.5 {
                let e = events.get(ei as usize).unwrap();
                match e.available_at {
                    Some(r) if drawn < n => {
                        // The drawn bar ends after every member's release …
                        prop_assert!(ref_end(&times, drawn, k) > r, "drawn {} r {}", drawn, r);
                        // … and is not left of the member's own (first possible) bar.
                        prop_assert!(drawn >= ref_slot(&times, r, k));
                    }
                    Some(r) => prop_assert!(ref_end(&times, n - 1, k) <= r || ref_slot(&times, r, k) < n),
                    None => prop_assert_eq!(drawn, n),
                }
            }
        }
    }
}

#[test]
#[ignore = "release-mode chart interaction benchmark"]
#[allow(clippy::print_stdout)]
fn profile_chart_interaction() {
    use std::{hint::black_box, time::Instant};

    let mut dense = chart_with(0.01, minute_bars(150_000), 1300., 500., 1.);
    let mut marked = chart_with(20., minute_bars(50_000), 1300., 500., 1.);
    let times = marked.series().columns().time().to_vec();
    let events = times
        .iter()
        .map(|&time| observed("Synthetic", time, 2., Some(1.)))
        .collect();
    let events = EventColumns::new(events, 2, "Synthetic").unwrap();
    let _ = marked
        .set_events(events, &sessions_for(&times), minutes(1))
        .unwrap();
    let (_, marker_y) = marker_center(&marked, times.len() - 30);

    for (label, chart, layer, y) in [
        ("dense legend", &mut dense, Layer::Overlay, 50.),
        ("marker hover", &mut marked, Layer::Overlay, marker_y),
    ] {
        black_box(chart.render(Layer::Main));
        let mut samples = Vec::new();
        for i in 0..1100 {
            let _ = chart.pointer_move(601., y + (i % 2) as f64 * 0.1);
            let start = Instant::now();
            black_box(chart.render(layer));
            if i >= 100 {
                samples.push(start.elapsed());
            }
        }
        samples.sort_unstable();
        println!(
            "{label} p50 {:?} p95 {:?} p99 {:?}",
            samples[499], samples[949], samples[989]
        );
    }
    let mut samples = Vec::new();
    for i in 0..1100 {
        let _ = marked.pan(if i % 2 == 0 { 20. } else { -20. });
        let start = Instant::now();
        black_box(marked.render(Layer::Main));
        if i >= 100 {
            samples.push(start.elapsed());
        }
    }
    samples.sort_unstable();
    println!(
        "marker pan p50 {:?} p95 {:?} p99 {:?}",
        samples[499], samples[949], samples[989]
    );
}
