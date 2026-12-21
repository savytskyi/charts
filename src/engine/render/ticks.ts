// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

/** Up to about `count` round values (1, 2, 2.5, 5 × 10^k) covering [low, high]. */
export function niceTicks(low: number, high: number, count: number): number[] {
  if (!Number.isFinite(low) || !Number.isFinite(high)) return []
  if (high < low) [low, high] = [high, low]
  if (high === low) return [low]
  const raw = (high - low) / Math.max(1, count)
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(m => m * power).find(s => s >= raw) ?? 10 * power
  const first = Math.ceil(low / step - 1e-9) * step
  const ticks: number[] = []
  for (let v = first; v <= high + step * 1e-9 && ticks.length < 100; v += step) {
    // Round away binary noise (0.30000000000000004).
    ticks.push(Number(v.toPrecision(12)))
  }
  return ticks
}
