// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// As-of reading of aligned series at a cursor time: each series shows its latest observation at or before the cursor
// with that observation's own date, "No observation" inside a gap (or before its first observation) and "Missing" for
// an explicit null. Pure, so the tooltip rule is unit-tested independently of any engine.

import type { Aligned } from './align.js'
import { formatValue } from './format.js'
import { formatTimeLabel, lowerBound } from './time.js'
import type { Frequency, SeriesDataset, TimeBasis } from './types.js'

export interface AsOfSeries {
  key: string
  label: string
  unit: string
  source: SeriesDataset
}

export interface AsOfRow {
  key: string
  label: string
  /** Formatted value, 'Missing' or 'No observation'. */
  text: string
  /** Date of the observation shown when it is not at the cursor time. */
  asOf: string | null
}

export function asOfReading(time: number, aligned: Aligned, series: readonly AsOfSeries[], frequency: Frequency, basis: TimeBasis, timezone?: string): {
  title: string;
  rows: AsOfRow[]
} | null {
  if (!aligned.time.length) return null
  // Grid row at or before the cursor (the cursor never reads a later observation).
  let g = lowerBound(aligned.time, time)
  if (g >= aligned.time.length || aligned.time[g] > time) g -= 1
  if (g < 0) g = 0
  return {
    title: formatTimeLabel(aligned.time[g], frequency, basis, timezone),
    rows: series.map(s => {
      const i = aligned.asOf[s.key]?.[g] ?? -1
      const exact = i >= 0 && s.source.time[i] === aligned.time[g]
      const inGap = !exact && aligned.geometry[s.key]?.[g] == null
      const value = i < 0 || inGap ? null : s.source.value[i]
      const text = i < 0 || inGap ? 'No observation' : value == null ? 'Missing' : formatValue(value, s.unit)
      const asOf = !exact && !inGap && i >= 0 ? formatTimeLabel(
        s.source.time[i],
        s.source.meta.frequency,
        s.source.meta.timeBasis,
        s.source.meta.timezone
      ) : null
      return { key: s.key, label: s.label, text, asOf }
    }),
  }
}

/** Tooltip lines for a canvas tooltip: title, then "label · value (as of date)". */
export function asOfLines(reading: { title: string; rows: AsOfRow[] } | null): string[] {
  if (!reading) return []
  return [reading.title, ...reading.rows.map(r => `${r.label} · ${r.text}${r.asOf ? ` (as of ${r.asOf})` : ''}`)]
}
