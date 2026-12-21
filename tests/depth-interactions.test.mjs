// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict'
import test from 'node:test'
import { ChartSyncGroup } from '@savytskyi/charts/sync'
import { intradayTimeTicks } from '@savytskyi/charts/core/time'
import { clampTime, createDepthProvider, inspect, liquidityRaster, liquidityReference, defaultLiquidityView,
  prepareLegacyDepth, transform } from '@savytskyi/charts/market-depth'

const frame = {
  start_ns: 0, end_ns: 10e9, range_start_ns: -10e9, range_end_ns: 20e9, bin_seconds: 5, columns: 2,
  progress: { ready: 1, preparing: 0, unavailable: 0 }, coverage: { ready: [], preparing: [], unavailable: [] },
  rows: 2, low_tick: 10, tick_size: 2, depth: [[0, 10e9]],
}

test('clamping preserves the time under the axis pointer', () => {
  const anchor = .2
  const proposed = transform([0, 20_000], .2, anchor)
  const visible = clampTime(proposed, [-20_000, 30_000], 50_000, 10_000, anchor)
  assert.deepEqual(visible, [2000, 12_000])
})

test('inspection uses the projected viewport during a loading preview', () => {
  const resized = { ...frame, channels: ['bid', 'ask'], gaps: [[5e9, 10e9, 'missing']], trade_points: [[1, 20, 1, 8]] }
  const values = Float32Array.of(0, 0, 7, 0, 0, 0, 2, 0)
  const visible = inspect(resized, values, { x: .6, y: .5 }, [-5000, 5000], [19, 21])
  assert.equal(visible.stamp, 1000)
  assert.equal(visible.price, 20)
  assert.deepEqual(visible.liquidity, [['bid', 7], ['ask', 2]])
  assert.deepEqual(visible.trades, [[1, 20, 1, 8]])
  assert.equal(inspect(resized, values, { x: .15, y: .5 }, [-5000, 5000]).liquidity, undefined)
  assert.equal(inspect(resized, values, { x: .5, y: .5 }, [5000, 10_000]).gap, 'missing')
})

test('ticks align across the spring DST boundary', () => {
  const ticks = intradayTimeTicks(Date.parse('2026-03-06T16:00:00Z'), Date.parse('2026-03-11T16:00:00Z'), 760, 'America/Chicago')
  assert.deepEqual(ticks.map(tick => tick.label), ['7 Mar', '8 Mar', '9 Mar', '10 Mar', '11 Mar'])
  assert.equal(ticks[2].at - ticks[1].at, 23 * 3_600_000)
})

test('prepared levels cluster within the same column and channel', () => {
  const first = { price: 20, quantity: 6 }, adjacent = { price: 21, quantity: 9 }
  const book = { columns: [[first, adjacent], [{ price: 22, quantity: 8 }], [], [], [{ price: 22, quantity: 12 }]], tickSize: 1 }
  const result = liquidityRaster(book, liquidityReference(book), { ...defaultLiquidityView, mode: 'cluster', percentile: 0 },
    2, 3, price => price - 20, quantity => quantity / 12, [0, 1])
  assert.equal(result.clusters.size, 2)
  assert.equal(result.clusters.get(first).total, 15)
  assert.equal(result.clusters.get(first).center, 20.6)
  assert.equal(result.intensity[1], 1)
})

test('legacy frames share the raster renderer with correct price row orientation', () => {
  const legacy = { ...frame, pixels: Buffer.from([255, 0, 0, 128, 51, 0, 0, 0]).toString('base64'),
    trades: [[1, 1, 0, 40]] }
  const prepared = prepareLegacyDepth(legacy)
  assert.deepEqual(Array.from(prepared.values), Array.from(new Float32Array([.2, 0, 1, 0, 0, 0, 0, 128 / 255])))
  assert.deepEqual(prepared.data.trade_points, [[7.5, 22, 0, 40]])
  assert.equal(prepareLegacyDepth(legacy), prepared)
})

test('viewport provider reuses decoded frames only within the same provider', async () => {
  let reads = 0
  const load = async () => { reads++; return { data: frame, values: new Float32Array(8) } }
  const provider = createDepthProvider(load)
  const other = createDepthProvider(load)
  const signal = new AbortController().signal
  const view = { time: [0, 10_000] }
  const first = await provider(view, signal)
  assert.equal(await provider({ time: [0, 10_000] }, signal), first)
  assert.notEqual(await other(view, signal), first)
  assert.equal(reads, 2)
})

test('a retained linked range survives replacing all chart controllers', () => {
  for (const retainRange of [false, true]) {
    const group = new ChartSyncGroup({ spacing: 'calendar', retainRange })
    let applied
    const join = domain => group.connect({
      domain, range: () => domain, applyRange: range => { applied = range }, applyDomain() {}, applyCrosshair() {},
    })
    const first = join([0, 100])
    first.range([25, 50])
    first.disconnect()
    join([-40, 120])
    assert.deepEqual(group.getSnapshot().window, retainRange ? [25, 50] : [-40, 120])
    assert.deepEqual(applied, retainRange ? [25, 50] : undefined)
  }
})
