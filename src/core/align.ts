// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Series transforms, multi-series alignment and display downsampling.
//
// Alignment never changes what a series says. Series of different frequencies (daily prices beside weekly stocks)
// share one time grid for drawing. Between two contiguous observations of a series, the grid carries the straight
// line between them (exactly what a line chart draws anyway); across a gap, it carries null so the line breaks.
// Tooltips never read those drawing values: `asOf` points each grid row at the series' latest real observation,
// which is reported with its own date.

import { monthsBefore } from './ranges.js'
import { changeUnit } from './value-format.js'
import { atOrBefore, maxContiguousGap } from './time.js'
import type { SeriesDataset } from './types.js'

export type Transform = 'level' | 'change' | 'pct_change' | 'yoy_pct' | 'rebase_100'

export const TRANSFORMS: Array<{ value: Transform; label: string }> = [
  { value: 'level', label: 'Level' },
  { value: 'change', label: 'Change' },
  { value: 'pct_change', label: '% change' },
  { value: 'yoy_pct', label: 'YoY %' },
  { value: 'rebase_100', label: 'Rebased = 100' },
]

/** Unit of a transformed series. */
export function transformUnit(unit: string, transform: Transform): string {
  if (transform === 'change') return changeUnit(unit)
  if (transform === 'pct_change' || transform === 'yoy_pct') return '%'
  if (transform === 'rebase_100') return 'index'
  return unit
}

function contiguous(series: SeriesDataset): number {
  return maxContiguousGap(series.meta.frequency, series.meta.calendar)
}

export const POSITIVE_PRICE_NOTE = 'Percentage returns require strictly positive prices.'

export function priceReturn(from: number, to: number): number | null {
  return from > 0 && to > 0 ? (to / from - 1) * 100 : null
}

/** Same series with transformed values (same times). Rebasing happens per visible window: see `rebase`. */
export function applyTransform(series: SeriesDataset, transform: Transform): SeriesDataset {
  if (transform === 'level' || transform === 'rebase_100') return series
  const { time, value } = series
  const gap = contiguous(series)
  const out: Array<number | null> = new Array(value.length).fill(null)
  if (transform === 'change' || transform === 'pct_change') {
    for (let i = 1; i < value.length; i++) {
      const a = value[i - 1]
      const b = value[i]
      // A change across a reporting gap would silently span several periods.
      if (a == null || b == null || time[i] - time[i - 1] > gap) continue
      if (transform === 'change') out[i] = b - a
      else out[i] = priceReturn(a, b)
    }
  } else {
    let lastNonPositive = -1
    for (let i = 0; i < value.length; i++) {
      const b = value[i]
      if (b == null) continue
      if (b <= 0) lastNonPositive = i
      const j = yearEarlier(series, i)
      if (j <= lastNonPositive) continue
      const a = value[j]
      if (a != null) out[i] = priceReturn(a, b)
    }
  }
  const notes = transform !== 'change' && value.some(v => v != null && v <= 0)
    ? [...(series.meta.notes ?? []), POSITIVE_PRICE_NOTE]
    : series.meta.notes
  return { ...series, value: out, meta: { ...series.meta, notes, unit: transformUnit(series.meta.unit, transform) } }
}

/**
 * Index of the observation one year before row i, or -1. Monthly and coarser: the same calendar period exactly.
 * Daily and weekly: the observation nearest the same date a year earlier, at most half a week away (weekly reports
 * fall 364 days apart, and move by a day or two around holidays).
 */
function yearEarlier(series: SeriesDataset, i: number): number {
  const t = new Date(series.time[i])
  const f = series.meta.frequency
  if (f === 'monthly' || f === 'quarterly' || f === 'annual') {
    const width = f === 'monthly' ? 1 : f === 'quarterly' ? 3 : 12
    const month = Math.floor(t.getUTCMonth() / width) * width
    const year = t.getUTCFullYear() - 1
    const j = atOrBefore(series.time, Date.UTC(year, month + width, 1) - 1)
    return j >= 0 && series.time[j] >= Date.UTC(year, month, 1) ? j : -1
  }
  const target = monthsBefore(series.time[i], 12)
  const j = atOrBefore(series.time, target)
  let best = -1
  for (const k of [j, j + 1]) {
    if (k < 0 || k >= i) continue
    const distance = Math.abs(series.time[k] - target)
    if (distance <= 3.5 * 86_400_000 && (best < 0 || distance < Math.abs(series.time[best] - target))) best = k
  }
  return best
}

/** Values divided by the first present value (×100). Null when the base is missing or not positive. */
export function rebase(values: ReadonlyArray<number | null>): Array<number | null> {
  const base = values.find(v => v != null)
  if (base == null || base <= 0) return values.map(() => null)
  return values.map(v => (v == null ? null : (v / base) * 100))
}

export interface AlignInput {
  key: string
  series: SeriesDataset
}

export interface Aligned {
  /** Union of all series times, increasing. */
  time: number[]
  /** Drawing values on the grid: observations, straight-line points between contiguous observations, null at breaks. */
  geometry: Record<string, Array<number | null>>
  /** Per grid row: index (into that series' own arrays) of its latest observation at or before the row, or -1. */
  asOf: Record<string, Int32Array>
}

export function alignSeries(inputs: readonly AlignInput[]): Aligned {
  const all = new Set<number>()
  for (const { series } of inputs) for (const t of series.time) all.add(t)
  const time = [...all].sort((a, b) => a - b)
  const geometry: Aligned['geometry'] = Object.create(null)
  const asOf: Aligned['asOf'] = Object.create(null)
  for (const { key, series } of inputs) {
    const gap = contiguous(series)
    const g: Array<number | null> = new Array(time.length).fill(null)
    const idx = new Int32Array(time.length).fill(-1)
    let j = -1 // latest observation index at or before time[r]
    for (let r = 0; r < time.length; r++) {
      const t = time[r]
      while (j + 1 < series.time.length && series.time[j + 1] <= t) j++
      idx[r] = j
      if (j >= 0 && series.time[j] === t) {
        g[r] = series.value[j]
        continue
      }
      const next = j + 1
      if (j < 0 || next >= series.time.length) continue
      const a = series.value[j]
      const b = series.value[next]
      const t0 = series.time[j]
      const t1 = series.time[next]
      if (a == null || b == null || t1 - t0 > gap) continue
      g[r] = a + ((b - a) * (t - t0)) / (t1 - t0)
    }
    geometry[key] = g
    asOf[key] = idx
  }
  return { time, geometry, asOf }
}

/**
 * Grid rows to draw in [from, to) so that at most about `target` buckets remain. Each bucket keeps its first and
 * last rows, every series' minimum and maximum, and the rows where a series starts or stops having a value, so
 * extremes and gaps survive. Returns all rows when they already fit.
 */
export function downsampleRows(aligned: Aligned, from: number, to: number, target: number): number[] {
  const n = to - from
  if (n <= target * 2 || target < 1) return Array.from({ length: Math.max(0, n) }, (_, i) => from + i)
  const keys = Object.keys(aligned.geometry)
  const keep = new Set<number>()
  // Multiply before dividing so the final bucket ends exactly at to.
  for (let b = 0; b < target; b++) {
    const lo = from + Math.floor(b * n / target)
    const hi = Math.min(to, from + Math.floor((b + 1) * n / target))
    if (lo >= hi) continue
    keep.add(lo)
    keep.add(hi - 1)
    for (const key of keys) {
      const g = aligned.geometry[key]
      let min = -1
      let max = -1
      for (let r = lo; r < hi; r++) {
        const v = g[r]
        if (v == null) {
          if (r > from && g[r - 1] != null) keep.add(r)
          continue
        }
        if (r > from && g[r - 1] == null) keep.add(r)
        if (min < 0 || v < (g[min] as number)) min = r
        if (max < 0 || v > (g[max] as number)) max = r
      }
      if (min >= 0) keep.add(min)
      if (max >= 0) keep.add(max)
    }
  }
  return [...keep].sort((a, b) => a - b)
}
