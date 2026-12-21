// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import type { DepthProvider, Range, Trade } from '../market-depth/index.js'
import { prng } from './fixtures.js'

export const DAY = 86_400_000
export const END = Date.UTC(2026, 0, 31)
export const BOUNDS: Range = [END - 30 * DAY, END]
export const INITIAL: Range = [END - 3 * DAY, END]

export const syntheticDepth: DepthProvider = async ({ time = INITIAL, prices = [86, 114] }, signal) => {
  await new Promise(resolve => setTimeout(resolve, 220))
  signal.throwIfAborted()
  const [start, end] = time
  const columns = 360
  const rows = 120
  const priceStep = (prices[1] - prices[0]) / rows
  const values = new Float32Array(columns * rows * 2)
  const binSeconds = (end - start) / columns / 1000
  const interval = [String(start * 1e6), String(end * 1e6)] as [string, string]
  const gapStart = INITIAL[0] + 1.49 * DAY
  const gapEnd = gapStart + .035 * DAY
  const gaps: [string, string, string][] = end > gapStart && start < gapEnd
    ? [[String(gapStart * 1e6), String(gapEnd * 1e6), 'Synthetic gap']] : []
  const price = (stamp: number) => {
    const t = (stamp - INITIAL[0]) / DAY
    return 99 + 2.4 * Math.sin(t * 2.2) + 1.5 * Math.sin(t * 5.3) + .55 * Math.cos(t * 18)
      + .26 * Math.sin(t * 93) + .15 * Math.cos(t * 217) + 3.2 * Math.tanh((t - 1.83) * 7)
  }
  const random = prng(27)
  const last = Array.from({ length: columns }, (_, x): [number, number] => [x * binSeconds, price(start + x * binSeconds * 1000)])
  for (let x = 0; x < columns; x++) {
    const t = (start + x * binSeconds * 1000 - INITIAL[0]) / DAY
    for (let y = 0; y < rows; y++) {
      const current = prices[1] - (y + .5) * priceStep
      const mark = last[x][1]
      const distance = Math.abs(current - mark)
      const band = Math.max(0, Math.cos(current * 3.05)) ** 9
      const activity = .14 + .86 * Math.max(0, Math.cos(t * (2.1 + y % 5) + current * 9))
      const queue = Math.abs(current - Math.round(mark * 2) / 2) < .7 ? 12 + 14 * random() : 0
      const channel = current > mark ? 1 : 0
      values[(channel * rows + y) * columns + x] = band * activity * (100 + 650 * random()) / (1 + distance) + queue + random() * 1.7
    }
  }
  const trades = last.flatMap(([offset, tradePrice], i) => {
    const stamp = start + offset * 1000
    if (i % 3 !== 0 || (stamp >= gapStart && stamp <= gapEnd) || random() < .26) return []
    const side = random() < .52 ? 1 : 0
    return [[offset, tradePrice + (side ? .08 : -.08) * random(), side, 4 + 135 * random() ** 3] as Trade]
  })
  return { values, data: {
    start_ns: interval[0], end_ns: interval[1], range_start_ns: String(BOUNDS[0] * 1e6), range_end_ns: String(BOUNDS[1] * 1e6),
    bin_seconds: binSeconds, columns, rows, low_price: prices[0] + priceStep / 2, price_step: priceStep,
    progress: { ready: 1, preparing: 0, unavailable: 0 }, coverage: { ready: [interval], preparing: [], unavailable: [] },
    channels: ['bid', 'ask'], depth: [interval], market: [interval], gaps, last, trade_points: trades,
    candles: last.flatMap(([offset, open], i) => i % 4 === 0 && i < columns - 4
      ? [[offset, open, Math.max(open, last[i + 3][1]) + .25, Math.min(open, last[i + 3][1]) - .2, last[i + 3][1]]] : []),
  } }
}
