// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Engine-neutral chart datasets. Adapters (src/charts/data) turn API payloads into these shapes; chart engines
// (src/charts/engines) render them. Neither side knows the other's details.
//
// Time is UTC epoch milliseconds. `timeBasis` says what that number means:
// - 'period': a calendar period start (a date, month, quarter or year with no time of day). Formatted in UTC, so
//   2024-03-01 stays March whatever the viewer's zone.
// - 'instant': a moment (an intraday bar time). Formatted in `meta.timezone` when given, else UTC.
// Missing observations are `null`, never 0 and never interpolated. A dataset never invents rows; gaps between rows are
// the engine's business (line breaks, empty slots), driven by `meta.frequency`.

export type CalendarFrequency = 'hourly' | 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'annual'
export type Frequency = CalendarFrequency | 'intraday' | 'irregular'
export type TimeBasis = 'period' | 'instant'

export interface DatasetMeta {
  /** Namespaced, stable: `<adapter>:<native id>` (e.g. `energy:eia.wcestus1`, `futures:CL:1d`). */
  id: string
  title: string
  /** Publisher or collection (e.g. 'EIA', 'IBKR'). */
  source: string
  /** Dashboard unit vocabulary (lib/format.ts formatValue): 'USD/barrel', 'MBBL', 'KBD', '%', 'contracts', … */
  unit: string
  frequency: Frequency
  /**
   * 'continuous' (default): every calendar period is expected, so a missed period breaks a line.
   * 'trading': observations follow a trading calendar; weekends and holidays are not gaps.
   */
  calendar?: 'continuous' | 'trading'
  timeBasis: TimeBasis
  /** IANA zone for instant data labels (e.g. 'America/New_York'). */
  timezone?: string
  /** Value label precision; defaults per unit. */
  decimals?: number
  /** Provenance and caveats shown under the chart. */
  notes?: string[]
  /** What the values are and how complete they are (shown with the chart; engine-neutral). */
  quality?: DataQuality
}

/**
 * Data-quality statement of a dataset. Adapters fill it from the API; charts show it. `basis` names what one value is
 * (e.g. 'Exchange trade bars (IBKR)', 'Snapshot-derived'), so snapshot-derived values are never presented as complete
 * exchange data.
 */
export interface DataQuality {
  basis: string
  /** Neutral facts: session definition, roll rule, adjustment, volume meaning. */
  statements: string[]
  /** Completeness problems found in this load (missing sessions, revisions, unverified front month). */
  warnings: string[]
}

export interface SeriesDataset {
  kind: 'series'
  meta: DatasetMeta
  /** Strictly increasing UTC ms. */
  time: number[]
  value: Array<number | null>
}

export interface OhlcvDataset {
  kind: 'ohlcv'
  meta: DatasetMeta
  /** Strictly increasing UTC ms (bar open time; for daily bars, the session date at 00:00 UTC). */
  time: number[]
  open: Array<number | null>
  high: Array<number | null>
  low: Array<number | null>
  close: Array<number | null>
  /** null: the source has no volume column. A null entry: that bar's volume is missing. */
  volume: Array<number | null> | null
  /** Discrete events on the time axis (contract rolls, releases). */
  events?: ChartEvent[]
}

/** Row × column grid (year × month, strike × date). Cells are null when missing. */
export interface MatrixDataset {
  kind: 'matrix'
  meta: DatasetMeta
  rowLabel: string
  columnLabel: string
  rows: string[]
  columns: string[]
  /** values[row][column] */
  values: Array<Array<number | null>>
}

/**
 * Curves on a non-time axis (futures by delivery month, an option smile by strike): one or more snapshots sharing
 * the axis. `x` holds category keys ('2027-01') for a category axis, or numbers for a numeric axis.
 */
export interface CurveDataset {
  kind: 'curve'
  meta: DatasetMeta
  axis: { kind: 'category'; label: string; categories: Array<{ key: string; label: string }> }
    | { kind: 'numeric'; label: string; unit: string }
  /**
   * What a category key identifies: 'contract' (a dated contract, e.g. a delivery month: the same key in two
   * snapshots is the same contract) or 'rank' (M1, M2… of each snapshot: the contracts behind a rank roll). Default
   * 'contract'.
   */
  keys?: 'contract' | 'rank'
  snapshots: Array<{
    id: string
    label: string
    /** UTC ms of the observation the snapshot represents. */
    asOf: number
    points: Array<{ x: string | number; value: number | null; detail?: string }>
  }>
}

export type ChartDataset = SeriesDataset | OhlcvDataset | MatrixDataset | CurveDataset

export interface ChartEvent {
  time: number
  label: string
  detail?: string
}

/** Load state every chart frame renders the same way. */
export type LoadState<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: T }
