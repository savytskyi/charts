// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Time series → matrix layouts for heatmaps. Cells hold only observed values; a month without observations is null.

import type { MatrixDataset, SeriesDataset } from './types.js'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * Year × calendar-month grid (rows: years, newest first; columns: Jan…Dec). `mean` averages the month's observations;
 * `last` takes its final observation (month-end level for stocks). Uses each observation's UTC calendar month.
 */
export function yearMonthMatrix(series: SeriesDataset, aggregate: 'mean' | 'last'): MatrixDataset {
  const cells = new Map<string, { sum: number; n: number; last: number }>()
  const years = new Set<number>()
  series.time.forEach((t, i) => {
    const v = series.value[i]
    if (v == null) return
    const d = new Date(t)
    const y = d.getUTCFullYear()
    years.add(y)
    const key = `${y}-${d.getUTCMonth()}`
    const c = cells.get(key) ?? { sum: 0, n: 0, last: v }
    c.sum += v
    c.n += 1
    c.last = v
    cells.set(key, c)
  })
  const rows = [...years].sort((a, b) => b - a)
  return {
    kind: 'matrix',
    meta: {
      ...series.meta,
      id: `${series.meta.id}#year-month-${aggregate}`,
      title: `${series.meta.title} · ${aggregate === 'mean' ? 'monthly average' : 'month-end'}`,
      frequency: 'monthly'
    },
    rowLabel: 'Year',
    columnLabel: 'Month',
    rows: rows.map(String),
    columns: MONTHS,
    values: rows.map(y => MONTHS.map((_, m) => {
      const c = cells.get(`${y}-${m}`)
      return c ? (aggregate === 'mean' ? c.sum / c.n : c.last) : null
    })),
  }
}

/** Finite min/max over all cells (null when the matrix is empty). */
export function matrixExtent(values: ReadonlyArray<ReadonlyArray<number | null>>): [number, number] | null {
  let lo = Infinity
  let hi = -Infinity
  for (const row of values) for (const v of row) {
    if (v == null || !Number.isFinite(v)) continue
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return lo <= hi ? [lo, hi] : null
}
