// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Monthly return statistics of one series (Platform research-widgets `monthlyReturnStatistics`, computed here instead
// of by a producer): each calendar month's % change from the previous month's last observation to its own last
// observation, the historical distribution of that return over a window of completed years (with optional excluded
// years), the current year's month-by-month returns, an annual row and month rankings. Pure; unit-tested.
//
// No invented values: a month's return needs an observation in that month and in the month before it; otherwise the
// return is missing for that year (counted as an incomplete year, never zero). The latest month is month-to-date
// (provisional) until a later observation exists. Months after the latest observation are not yet observed.

import { priceReturn } from './align.js'
import type { SeriesDataset } from './types.js'

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export interface ReturnStatistics {
  /** Years in the window with an observed return. */
  sampleSize: number
  mean: number | null
  median: number | null
  /** Share of observed years with a positive / negative return, in percent. */
  positiveShare: number | null
  negativeShare: number | null
  best: { year: number; value: number } | null
  worst: { year: number; value: number } | null
  /** Window years (not excluded) without an observed return. */
  incompleteYears: number[]
}

export type CurrentReturn =
  | { status: 'complete' | 'provisional'; value: number; asOf: number }
  | { status: 'missing' | 'not-yet-observed' | 'non-positive-price'; value: null }

export interface PeriodReturns {
  historical: ReturnStatistics
  /** The same window before exclusions (only when years are excluded). */
  withoutExclusions?: ReturnStatistics
  current: CurrentReturn
  /** Every window year's return (excluded years included, flagged by the caller's list), oldest first. */
  distribution: Array<{ year: number; value: number | null }>
}

export interface MonthlyReturnResult {
  currentYear: number
  /** Completed years in the window, oldest first (before exclusions). */
  windowYears: number[]
  excludedYears: number[]
  hasNonPositivePrices: boolean
  months: Array<PeriodReturns & { month: number }>
  annual: PeriodReturns
  rankings: { strongest: number; weakest: number; mostOftenPositive: number; mostOftenNegative: number } | null
  /** Time of the latest observation. */
  latest: number
}

/** Last present observation of each (year, month): key year*12+month(0-based). */
function monthEnds(series: SeriesDataset): Map<number, { value: number; time: number }> {
  const out = new Map<number, { value: number; time: number }>()
  for (let i = 0; i < series.time.length; i++) {
    const v = series.value[i]
    if (v == null || !Number.isFinite(v)) continue
    const d = new Date(series.time[i])
    out.set(d.getUTCFullYear() * 12 + d.getUTCMonth(), { value: v, time: series.time[i] })
  }
  return out
}

function statistics(values: Array<{ year: number; value: number | null }>): ReturnStatistics {
  const observed = values.filter((v): v is { year: number; value: number } => v.value != null)
  const sorted = observed.map(v => v.value).sort((a, b) => a - b)
  const n = sorted.length
  const median = n ? (n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2) : null
  let best: ReturnStatistics['best'] = null, worst: ReturnStatistics['worst'] = null
  for (const v of observed) {
    if (!best || v.value > best.value) best = v
    if (!worst || v.value < worst.value) worst = v
  }
  return {
    sampleSize: n,
    mean: n ? sorted.reduce((a, b) => a + b, 0) / n : null,
    median,
    positiveShare: n ? (observed.filter(v => v.value > 0).length / n) * 100 : null,
    negativeShare: n ? (observed.filter(v => v.value < 0).length / n) * 100 : null,
    best, worst,
    incompleteYears: values.filter(v => v.value == null).map(v => v.year),
  }
}

/**
 * `years`: completed calendar years before the latest observation's year; `exclude`: years left out of the
 * statistics (e.g. 2020). Returns null without observations.
 */
export function monthlyReturns(series: SeriesDataset, years: number, exclude: readonly number[] = []): MonthlyReturnResult | null {
  const ends = monthEnds(series)
  if (!ends.size) return null
  const lastKey = Math.max(...ends.keys())
  const nonPositive = new Set(series.time.flatMap((time, i) => {
    const value = series.value[i]
    if (value == null || !Number.isFinite(value) || value > 0) return []
    const date = new Date(time)
    return [date.getUTCFullYear() * 12 + date.getUTCMonth()]
  }))
  const latest = ends.get(lastKey)!.time
  const currentYear = Math.floor(lastKey / 12)
  const excluded = [...new Set(exclude)].filter(y => y < currentYear && y >= currentYear - years).sort((a, b) => a - b)
  const windowYears = Array.from({ length: years }, (_, i) => currentYear - years + i)
  // Return of (year, month m 0-based): previous month's last observation → this month's last observation.
  const windowReturn = (first: number, last: number): CurrentReturn => {
    const start = ends.get(first), end = ends.get(last)
    if (!start || !end) return { status: 'missing', value: null }
    for (let month = first + 1; month <= last; month++) {
      if (nonPositive.has(month)) return { status: 'non-positive-price', value: null }
    }
    const value = priceReturn(start.value, end.value)
    return value == null
      ? { status: 'non-positive-price', value: null }
      : { status: last === lastKey ? 'provisional' : 'complete', value, asOf: end.time }
  }
  const period = (value: (year: number) => number | null, current: CurrentReturn): PeriodReturns => {
    const distribution = windowYears.map(year => ({ year, value: value(year) }))
    const kept = distribution.filter(d => !excluded.includes(d.year))
    return {
      historical: statistics(kept), current, distribution,
      ...(excluded.length ? { withoutExclusions: statistics(distribution) } : {}),
    }
  }
  const months = MONTHS.map((_, m) => {
    const key = currentYear * 12 + m
    const current: CurrentReturn = key > lastKey
      ? { status: 'not-yet-observed', value: null }
      : windowReturn(key - 1, key)
    return { month: m + 1, ...period(year => windowReturn(year * 12 + m - 1, year * 12 + m).value, current) }
  })
  // Current year to date: from last December's close to the latest observation. Provisional like the latest month
  // it ends in (that month is month to date until a later observation exists).
  const annual = period(
    year => windowReturn(year * 12 - 1, year * 12 + 11).value,
    windowReturn(currentYear * 12 - 1, lastKey),
  )
  const ranked = months.filter(m => m.historical.sampleSize > 0)
  const pick = (score: (m: typeof months[number]) => number) => ranked.reduce((a, b) => (score(b) > score(a) ? b : a)).month
  return {
    currentYear, windowYears, excludedYears: excluded, months, annual, latest,
    hasNonPositivePrices: nonPositive.size > 0,
    rankings: ranked.length ? {
      strongest: pick(m => m.historical.mean ?? -Infinity),
      weakest: pick(m => -(m.historical.mean ?? Infinity)),
      mostOftenPositive: pick(m => m.historical.positiveShare ?? -Infinity),
      mostOftenNegative: pick(m => m.historical.negativeShare ?? -Infinity),
    } : null,
  }
}
