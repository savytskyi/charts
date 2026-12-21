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

/** Paint axis marks and fit their labels within the plot at CSS-pixel coordinates. */
export function drawTimeTickLabels(
  ctx: CanvasRenderingContext2D,
  ticks: readonly { at: number; label: string }[],
  position: (at: number) => number,
  left: number, width: number, marksY: number, labelsY: number,
) {
  ctx.textAlign = 'center'
  const available = Math.max(1, width - 8)
  let previousRight = -Infinity
  for (const tick of ticks) {
    const x = position(tick.at)
    if (x < left || x > left + width) continue
    ctx.fillRect(x, marksY, 1, 4)
    const half = Math.min(ctx.measureText(tick.label).width, available) / 2
    const center = Math.min(left + width - 4 - half, Math.max(left + 4 + half, x))
    if (center - half < previousRight + 8) continue
    ctx.fillText(tick.label, center, labelsY, available)
    previousRight = center + half
  }
}
