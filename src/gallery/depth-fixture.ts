// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import type { DepthProvider, Range } from '../market-depth/index.js'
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
  const gap = [String((start + (end - start) * .46) * 1e6), String((start + (end - start) * .52) * 1e6), 'Synthetic gap'] as [string, string, string]
  const price = (stamp: number) => 100 + 3 * Math.sin(stamp / 17_000_000) + 2 * Math.sin(stamp / 47_000_000)
  const random = prng(27)
  const last = Array.from({ length: columns }, (_, x): [number, number] => [x * binSeconds, price(start + x * binSeconds * 1000)])
  for (let x = 0; x < columns; x++) {
    for (let y = 0; y < rows; y++) {
      const current = prices[1] - (y + .5) * priceStep
      const mark = last[x][1]
      const distance = Math.abs(current - mark)
      const band = Math.max(0, Math.cos(current * 3.2)) ** 15
      const channel = current > mark ? 1 : 0
      values[(channel * rows + y) * columns + x] = band * (100 + 900 * random()) / (1 + distance) + random() * 3
    }
  }
  return { values, data: {
    start_ns: interval[0], end_ns: interval[1], range_start_ns: String(BOUNDS[0] * 1e6), range_end_ns: String(BOUNDS[1] * 1e6),
    bin_seconds: binSeconds, columns, rows, low_price: prices[0] + priceStep / 2, price_step: priceStep,
    progress: { ready: 1, preparing: 0, unavailable: 0 }, coverage: { ready: [interval], preparing: [], unavailable: [] },
    channels: ['bid', 'ask'], depth: [interval], market: [interval], gaps: [gap], last,
    trade_points: last.flatMap(([offset, tradePrice], i) => i % 5 === 0 && (i / columns < .46 || i / columns > .52)
      ? [[offset, tradePrice, i % 3, 5 + random() * 35]] : []),
    candles: last.flatMap(([offset, open], i) => i % 4 === 0 && i < columns - 4
      ? [[offset, open, Math.max(open, last[i + 3][1]) + .25, Math.min(open, last[i + 3][1]) - .2, last[i + 3][1]]] : []),
  } }
}
