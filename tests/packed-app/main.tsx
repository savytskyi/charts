// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { createRoot } from 'react-dom/client'
import { ConfiguredDatasetChart, OhlcvChart, RowsChart, type OhlcvDataset } from '@savytskyi/charts'
import { MarketDepthCanvas, type Heatmap } from '@savytskyi/charts/market-depth'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const time = Array.from({ length: 30 }, (_, i) => Date.UTC(2026, 0, i + 1))
const open = time.map((_, i) => 70 + Math.sin(i / 3))
const data: OhlcvDataset = {
  kind: 'ohlcv', time, open, high: open.map(v => v + 1), low: open.map(v => v - 1),
  close: open.map(v => v + .2), volume: time.map((_, i) => 5 + i),
  meta: { id: 'test:candles', title: 'Candles', source: 'Synthetic', timeBasis: 'period', frequency: 'daily', unit: 'USD' },
}
const interval = [String(time[0] * 1e6), String(time[29] * 1e6)] as [string, string]
const depth: Heatmap = {
  start_ns: interval[0], end_ns: interval[1], range_start_ns: interval[0], range_end_ns: interval[1],
  bin_seconds: (time[29] - time[0]) / 2000, columns: 2, rows: 2, low_price: 70, price_step: 2,
  progress: { ready: 1, preparing: 0, unavailable: 0 }, coverage: { ready: [interval], preparing: [], unavailable: [] },
  depth: [interval], market: [interval], channels: ['bid', 'ask'], last: [[0, 70], [86400, 71]],
  trade_points: [[86400, 71, 1, 100]],
}
createRoot(document.getElementById('root')!).render(<main className="savytskyi-charts">
  <ConfiguredDatasetChart datasets={[data]} config={{
    version: 1, id: 'controls', title: 'Configured candles', kind: 'ohlcv',
    series: [{ dataset: data.meta.id }], range: 'MAX',
  }} />
  <RowsChart rows={time.map((date, i) => ({ date, value: open[i] }))} x={{ kind: 'time', value: 'date' }}
    series={[{ id: 'value', label: 'Value', value: 'value' }]} />
  {/* An incomplete second bar must not consume a navigator slot. */}
  <OhlcvChart data={{ ...data, close: data.close.map((v, i) => i === 1 ? null : v) }} brush />
  <MarketDepthCanvas data={depth} values={Float32Array.of(15, 2, 11, 40, 100, 25, 4, 6)} />
</main>)
