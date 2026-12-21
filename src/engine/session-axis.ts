// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Shared horizontal coordinate for charts linked to a candlestick chart. Candles are spaced by session (bar i is
// centered at logical position i; weekends, holidays and missing sessions take no width). A SessionAxis built from
// those bar times maps any time to the same logical position, so line, area and bar charts in the group can draw on
// it and put every timestamp exactly where the candles put it:
// - a session time maps to its bar's center (an integer);
// - a time between two sessions maps linearly between their centers (a weekly value dated on a holiday sits between
//   the bars around it; nothing is moved onto a bar and nothing is filled in);
// - before the first and after the last session, positions continue at the average session density of the data.
// The mapping is strictly increasing and exactly invertible (to the millisecond), so ranges and crosshairs pass
// through the link group as times without drift.

const DAY = 86_400_000
/** Largest coordinate the line engine accepts is 8.64e15; leave room for extrapolated history. */
const COORDINATE_BUDGET = 4e15

export class SessionAxis {
  readonly times: Float64Array
  /** Line-engine coordinate units per session: at least one per millisecond of the longest session gap. */
  readonly unit: number
  /** The chart that provided the bar times (one axis per group). */
  readonly owner: string
  /** Sessions per millisecond outside the data. */
  readonly #density: number

  constructor(times: ArrayLike<number>, owner: string) {
    this.owner = owner
    if (!times.length) throw new Error('A session axis needs at least one session')
    const t = Float64Array.from(times)
    let longest = 1
    for (let i = 1; i < t.length; i++) {
      const step = t[i] - t[i - 1]
      if (!(step > 0) || !Number.isFinite(t[i])) throw new Error('Session times must be finite and strictly increasing')
      longest = Math.max(longest, step)
    }
    this.times = t
    const n = t.length
    this.#density = n > 1 ? (n - 1) / (t[n - 1] - t[0]) : 1 / DAY
    // ≥ 1 unit per ms inside every gap and outside the data (1 / density ≤ longest), within the coordinate budget.
    this.unit = Math.max(1, Math.min(longest, COORDINATE_BUDGET / (n + 100_000)))
  }

  get count(): number {
    return this.times.length
  }

  /** Fractional session position of `t` (bar i at i). */
  logical(t: number): number {
    const s = this.times, n = s.length
    if (t <= s[0]) return (t - s[0]) * this.#density
    if (t >= s[n - 1]) return n - 1 + (t - s[n - 1]) * this.#density
    let lo = 0, hi = n - 1 // s[lo] <= t < s[hi]
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (s[mid] <= t) lo = mid
      else hi = mid
    }
    return lo + (t - s[lo]) / (s[lo + 1] - s[lo])
  }

  /** Inverse of `logical`. */
  time(l: number): number {
    const s = this.times, n = s.length
    if (l <= 0) return s[0] + l / this.#density
    if (l >= n - 1) return s[n - 1] + (l - (n - 1)) / this.#density
    const i = Math.floor(l)
    return s[i] + (l - i) * (s[i + 1] - s[i])
  }

  /** Line-engine coordinate (an integer) of `t`. */
  coordinate(t: number): number {
    return Math.round(this.logical(t) * this.unit)
  }

  /** Time of a line-engine coordinate, rounded to the millisecond (exact for coordinates of whole-ms times). */
  timeAt(coordinate: number): number {
    return Math.round(this.time(coordinate / this.unit))
  }

  /** True when this axis was built from exactly these bar times. */
  matches(times: ArrayLike<number>): boolean {
    if (times.length !== this.times.length) return false
    for (let i = 0; i < times.length; i++) if (times[i] !== this.times[i]) return false
    return true
  }
}
