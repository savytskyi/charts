// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { RowsChart } from '@savytskyi/charts'
import { createDepthProvider, inspect, priceRange } from '@savytskyi/charts/market-depth'
import { loadEngineSync, newChartCore } from '@savytskyi/charts/engine/wasm'

const data = {
  start_ns: '1000000000', end_ns: '3000000000', range_start_ns: '0', range_end_ns: '6000000000',
  bin_seconds: 1, columns: 2, rows: 2, low_price: 10, price_step: 2,
  progress: { ready: 1, preparing: 0, unavailable: 0 },
  coverage: { ready: [], preparing: [], unavailable: [] }, depth: [['1000000000', '3000000000']],
  channels: ['bid', 'ask'], trade_points: [[0.5, 10, 1, 8]],
}
const values = Float32Array.of(12, 14, 10, 16, 22, 24, 20, 26)

test('public ESM entry renders on the server and WASM matches the build stamp', () => {
  const view = renderToString(createElement(RowsChart, {
    rows: [{ date: '2026-01-01', value: 1 }, { date: '2026-01-02', value: 2 }],
    x: { kind: 'time', value: 'date' },
    series: [{ id: 'value', label: 'Value', value: 'value' }],
  }))
  assert.match(view, /Value/)
  const stamp = JSON.parse(readFileSync(new URL(import.meta.resolve('@savytskyi/charts/engine/wasm/BUILD_INFO.json'))))
  const wasm = readFileSync(new URL(import.meta.resolve('@savytskyi/charts/engine/wasm/chart_wasm_bg.wasm')))
  assert.equal(createHash('sha256').update(wasm).digest('hex'), stamp.wasmSha256)
  assert.ok(loadEngineSync(wasm) instanceof WebAssembly.Memory)
  const chart = newChartCore()
  chart.free()
})

test('depth inspection reads the correct raster channels and trade cells', () => {
  assert.deepEqual(priceRange(data), [9, 13])
  const reading = inspect(data, values, { x: .25, y: .75 })
  assert.equal(reading.price, 10)
  assert.equal(reading.stamp, 1500)
  assert.deepEqual(reading.liquidity, [['bid', 10], ['ask', 20]])
  assert.deepEqual(reading.trades, [[0.5, 10, 1, 8]])
  assert.equal(inspect({ ...data, gaps: [[1000000000, 2000000000, 'Gap']] }, values, { x: .25, y: .75 }).liquidity, undefined)
})

test('depth cache coalesces, retains prepared frames, and isolates provider identities', async () => {
  let reads = 0
  const load = async () => {
    reads++
    return { data, values }
  }
  const first = createDepthProvider(load)
  const second = createDepthProvider(load)
  const signal = () => new AbortController().signal
  const view = { time: [1000, 3000] }
  const [a, b] = await Promise.all([first(view, signal()), first(view, signal())])
  assert.equal(a, b)
  assert.equal(await first(view, signal()), a)
  assert.notEqual(await second(view, signal()), a)
  assert.equal(reads, 2)
  const pending = createDepthProvider(async () => ({ data: { ...data, progress: { ready: 1, preparing: 1, unavailable: 0 } } }))
  assert.notEqual(await pending(view, signal()), await pending(view, signal()))
})

test('depth zoom anchors, bubble area and logarithmic contrast preserve the previous model', async () => {
  const { bubbleRadius, clampTime, intensity, transform } = await import('../dist/market-depth/viewport.js')
  assert.deepEqual(transform([100, 200], .5, .2), [110, 160])
  assert.deepEqual(clampTime([0, 100000], [40000, 200000], 50000), [40000, 90000])
  assert.equal(bubbleRadius(4, 10) ** 2 / bubbleRadius(1, 10) ** 2, 4)
  assert.ok(intensity(.1, 1, true, 1) > intensity(.1, 1, false, 1))
})
