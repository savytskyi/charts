// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Seasonal comparison of one series: each year as a path over calendar slots, with the prior years' range (min–max),
// and average. Computed from observations only: a slot without an observation in a year is missing for that year,
// never filled. Pure; unit-tested.

import type { SeriesDataset } from './types.js'

export type SeasonalAlignment = 'month' | 'week' | 'day'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAY = 86_400_000
// Cumulative day counts at month start in a leap year (Feb 29 keeps its own slot).
const LEAP_STARTS = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335]

/** ISO-8601 week number (1–53) of a UTC date. */
export function isoWeek(ms: number): number {
  const d = new Date(ms)
  const day = (d.getUTCDay() + 6) % 7 // Monday = 0
  // The ISO week belongs to the year of its Thursday; week 1 holds that year's first Thursday.
  const thursday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3)
  const yearStart = Date.UTC(new Date(thursday).getUTCFullYear(), 0, 1)
  return 1 + Math.floor((thursday - yearStart) / DAY / 7)
}

/** ISO week-numbering year (differs from the calendar year around January 1). */
function isoYear(ms: number): number {
  const d = new Date(ms)
  const day = (d.getUTCDay() + 6) % 7
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3)).getUTCFullYear()
}

export interface SeasonalSlots {
  alignment: SeasonalAlignment
  keys: string[]
  labels: string[]
}

export function seasonalSlots(alignment: SeasonalAlignment): SeasonalSlots {
  if (alignment === 'month') return { alignment, keys: MONTHS.map((_, i) => `m${String(i + 1).padStart(2, '0')}`), labels: MONTHS }
  if (alignment === 'week') {
    const keys = Array.from({ length: 53 }, (_, i) => `w${String(i + 1).padStart(2, '0')}`)
    return { alignment, keys, labels: keys.map(k => `W${Number(k.slice(1))}`) }
  }
  const keys: string[] = [], labels: string[] = []
  for (let m = 0; m < 12; m++) {
    const days = (LEAP_STARTS[m + 1] ?? 366) - LEAP_STARTS[m]
    for (let d = 1; d <= days; d++) {
      keys.push(`d${String(LEAP_STARTS[m] + d).padStart(3, '0')}`)
      labels.push(`${d} ${MONTHS[m]}`)
    }
  }
  return { alignment, keys, labels }
}

/** (season year, slot index) of an observation time. Weeks use ISO years, so W01 never belongs to the old year. */
export function slotOf(ms: number, alignment: SeasonalAlignment): { year: number; slot: number } {
  const d = new Date(ms)
  if (alignment === 'month') return { year: d.getUTCFullYear(), slot: d.getUTCMonth() }
  if (alignment === 'week') return { year: isoYear(ms), slot: isoWeek(ms) - 1 }
  return { year: d.getUTCFullYear(), slot: LEAP_STARTS[d.getUTCMonth()] + d.getUTCDate() - 1 }
}

export interface SeasonalResult {
  slots: SeasonalSlots
  /** Years with at least one observation, newest first; `years[0]` is the current (latest) year. */
  years: number[]
  /** Per year: one value per slot (mean of that slot's observations, or the last when `aggregate` is 'last'). */
  values: Map<number, Array<number | null>>
  /** Over the prior `window` years (excluding the current year): slot min, max, mean and count. */
  range: { min: Array<number | null>; max: Array<number | null>; mean: Array<number | null>; count: number[]; years: number[] }
}

/**
 * `window`: how many years before the latest form the historical range and average (default 5). A slot needs at
 * least two prior years with an observation to have a range; otherwise its range is missing.
 */
export function seasonalProfile(series: SeriesDataset, alignment: SeasonalAlignment, window = 5, aggregate: 'mean' | 'last' = 'mean'): SeasonalResult {
  const slots = seasonalSlots(alignment)
  const n = slots.keys.length
  const acc = new Map<number, Array<{ sum: number; count: number; last: number } | null>>()
  series.time.forEach((t, i) => {
    const v = series.value[i]
    if (v == null || !Number.isFinite(v)) return
    const { year, slot } = slotOf(t, alignment)
    if (slot < 0 || slot >= n) return
    const row = acc.get(year) ?? new Array(n).fill(null)
    const cell = row[slot] ?? { sum: 0, count: 0, last: v }
    cell.sum += v
    cell.count += 1
    cell.last = v
    row[slot] = cell
    acc.set(year, row)
  })
  const years = [...acc.keys()].sort((a, b) => b - a)
  const values = new Map<number, Array<number | null>>()
  for (const y of years) values.set(y, acc.get(y)!.map(c => (c ? (aggregate === 'last' ? c.last : c.sum / c.count) : null)))
  const prior = years.slice(1, 1 + Math.max(1, window))
  const min: Array<number | null> = [], max: Array<number | null> = [], mean: Array<number | null> = [], count: number[] = []
  for (let s = 0; s < n; s++) {
    const xs = prior.map(y => values.get(y)![s]).filter((v): v is number => v != null)
    count.push(xs.length)
    min.push(xs.length >= 2 ? Math.min(...xs) : null)
    max.push(xs.length >= 2 ? Math.max(...xs) : null)
    mean.push(xs.length >= 2 ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
  }
  return { slots, years, values, range: { min, max, mean, count, years: prior } }
}
