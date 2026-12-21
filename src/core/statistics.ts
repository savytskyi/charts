// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Relationships and distributions computed from observations: date-matched pairs, least-squares fit, histogram bins
// and percentiles. Pure; unit-tested. Pairs never use a stale observation: an x value is matched to a y observation
// only when it is the latest x at or before that date and no older than the x series' contiguous gap.

import { maxContiguousGap } from './time.js'
import type { SeriesDataset } from './types.js'

export interface Pair {
  time: number
  x: number
  y: number
  /** Time of the x observation used (≤ time). */
  xTime: number
}

export function pairSeries(x: SeriesDataset, y: SeriesDataset): Pair[] {
  const tolerance = maxContiguousGap(x.meta.frequency, x.meta.calendar)
  const out: Pair[] = []
  let j = -1
  for (let i = 0; i < y.time.length; i++) {
    const t = y.time[i]
    const yv = y.value[i]
    while (j + 1 < x.time.length && x.time[j + 1] <= t) j++
    if (yv == null || !Number.isFinite(yv) || j < 0) continue
    const xv = x.value[j]
    if (xv == null || !Number.isFinite(xv) || t - x.time[j] > tolerance) continue
    out.push({ time: t, x: xv, y: yv, xTime: x.time[j] })
  }
  return out
}

/** Ordinary least squares y = a + b·x; null with fewer than 3 pairs or no x variance. */
export function leastSquares(pairs: readonly { x: number; y: number }[]): { intercept: number; slope: number; r2: number; n: number } | null {
  const n = pairs.length
  if (n < 3) return null
  let sx = 0, sy = 0
  for (const p of pairs) {
    sx += p.x
    sy += p.y
  }
  const mx = sx / n, my = sy / n
  let sxx = 0, sxy = 0, syy = 0
  for (const p of pairs) {
    sxx += (p.x - mx) ** 2
    sxy += (p.x - mx) * (p.y - my)
    syy += (p.y - my) ** 2
  }
  if (sxx === 0) return null
  const slope = sxy / sxx
  return { intercept: my - slope * mx, slope, r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy), n }
}

/** Linear-interpolated percentile (0–100) of finite values; null when empty. */
export function percentile(values: readonly number[], p: number): number | null {
  const xs = values.filter(Number.isFinite).slice().sort((a, b) => a - b)
  if (!xs.length) return null
  const rank = (Math.min(100, Math.max(0, p)) / 100) * (xs.length - 1)
  const lo = Math.floor(rank), hi = Math.ceil(rank)
  return xs[lo] + (xs[hi] - xs[lo]) * (rank - lo)
}

function minMax(values: readonly number[]): [number, number] {
  let lo = values[0], hi = values[0]
  for (let i = 1; i < values.length; i++) {
    const v = values[i]
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return [lo, hi]
}

/** Equal-width bins over [min, max] of the values: edges (bins + 1) and counts. Lower edges included; the last bin includes max. */
export function histogram(values: readonly number[], bins: number): { edges: number[]; counts: number[] } {
  const xs = values.filter(Number.isFinite)
  if (!xs.length) return { edges: [], counts: [] }
  let [lo, hi] = minMax(xs)
  if (lo === hi) {
    lo -= 0.5
    hi += 0.5
  }
  const k = Math.max(1, Math.min(200, Math.round(bins)))
  const width = (hi - lo) / k
  const edges = Array.from({ length: k + 1 }, (_, i) => (i === k ? hi : lo + i * width))
  const counts = new Array<number>(k).fill(0)
  for (const v of xs) counts[Math.min(k - 1, Math.floor((v - lo) / width))]++
  return { edges, counts }
}

/** [min, max] padded by `pad` of the span on each side (a degenerate span gets ±1). */
export function paddedDomain(values: readonly number[], pad = 0.05): [number, number] {
  const xs = values.filter(Number.isFinite)
  if (!xs.length) return [0, 1]
  const [lo, hi] = minMax(xs)
  if (lo === hi) return [lo - 1, hi + 1]
  const d = (hi - lo) * pad
  return [lo - d, hi + d]
}
