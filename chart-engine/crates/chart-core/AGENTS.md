# chart-core: module rules

Pure Rust chart model: series, time axis, scales, viewport, LOD, geometry, hit-testing.
Read the [chart engine README](../../README.md) for architecture, build instructions and provenance.

## Dependencies
- No browser, WASM, Axum, Tokio, Postgres, provider or platform crates. `wasm-bindgen` lives in `chart-wasm` only.
- New external crates need a reason in the PR (e.g. `chrono-tz` for IANA tz). Prefer `std`.
- Must compile natively and for `wasm32-unknown-unknown`.

## Single authority
- This crate is the **only** place that converts time↔x and price↔y, computes visible range,
  session compression and price formatting. Never duplicate these in TS, drawing tools or hit-testing.
- Timestamps: UTC epoch + explicit exchange calendar/timezone. Never local wall-clock without a zone.
- Document per chart mode whether horizontal spacing is logical bars or real elapsed time.

## Stable contracts (version changes with an ADR)
- Series model, time axis/scales, render geometry protocol (ADR-003, `src/render/protocol.rs`).
- Geometry buffers are versioned, contiguous, with typed headers/offsets. Bump the version on any layout change
  and regenerate the golden buffers under a new `fixtures/render/vN` (`cargo test -p chart-core regenerate_golden -- --ignored`).
  Current: v3 (ADR-005, EVENT_MARKERS in main, EVENT_TIP in the overlay).
- Exchange-local time comes only from a caller-supplied `UtcOffsets` table (no tz database here); data
  outside the table is rejected, never shown in UTC.

## Events (ADR-005)
- An event goes on **the first bar whose end is after its release** (`events::BarClock`); bar ends come from the
  session table + interval, never a stored column. Marker groups are drawn at their **latest** member's bar.
  Never draw a marker at an LOD bucket center or clamp it to the plot edge: both can put it before its release.

## Hot paths (per frame / per pointer event)
- No heap allocation; reuse buffers owned by the viewport/renderer state.
- No per-candle calls across the WASM boundary: write whole batches into geometry buffers.
- No panics on user input. Clamp/saturate and return explicit errors instead.
- Deterministic: same inputs → identical buffers (no hash-map iteration order, no clocks, no randomness).
- Price extents (autoscale, LOD) use `bar_low`/`bar_high` = min/max over all of O/H/L/C, never H/L alone:
  OHLC-inconsistent (SUSPECT) vendor bars are kept unmodified and must stay visible.

## Gotchas (learned in ADR-003 commits A–C)
- **Load before resize.** The browser loads data before the first resize, at plot width 0. Resetting the viewport then clamps the right edge, so `follow_latest` ends up false. `Chart` defers the reset (`pending_reset`) until `relayout` has a plot width; keep that order when touching load/resize.
- **DST/tz tests must check labels, not just their existence.** A label test once passed with a wrong offset table. The fixture test now centers on a session open and asserts the exact local "10:00" label. Mutation-check new calendar tests the same way.
- **Bar-spacing floor.** `TimeScaleConfig::min_spacing` = 0.01 CSS px, so at most `plot_w / 0.01` bars are visible. The 100,000-bar bench level needs a ≥ 1000 px plot; phones can't reach it.

## Tests (mandatory)
- Round-trip properties: x→time→x and time→x→time, price→y→price, across sessions, gaps and US DST.
- DST ambiguous/nonexistent local times, holidays, half-days, duplicate timestamps.
- Expected values come from independent reasoning or fixtures, never from the code under test.
- Chart-affecting changes: run the benchmark and report p50/p95/p99, or say "not measured".
