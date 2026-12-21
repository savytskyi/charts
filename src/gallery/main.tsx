// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ChartSyncGroup, ComparisonChart, ConfiguredDatasetChart, MatrixChart, OhlcvChart, RowsChart, StatisticalChart, type ChartConfig, type ChartDataset, type SeriesDataset } from '../index.js'
import { clampTime, createDepthProvider, DEFAULT_DEPTH_DISPLAY, MarketDepthCanvas, transform, useDepthViewport, type DepthView, type Display } from '../market-depth/index.js'
import { categorySeries, fanSeries, largeLine, largeOhlcv, quadrantScatter, smileSeries, stackedSeries, strikeMatrix } from './fixtures.js'
import { BOUNDS, INITIAL, syntheticDepth } from './depth-fixture.js'
import '../styles.css'
import '../standalone.css'
import './gallery.css'

const line = (series: SeriesDataset['value'], id: string): SeriesDataset => ({
  kind: 'series', time: series.map((_, i) => Date.UTC(2020, i, 1)), value: series,
  meta: { id, title: id, source: 'Synthetic', unit: 'USD', frequency: 'monthly', timeBasis: 'period' },
})
const a = line(Array.from({ length: 72 }, (_, i) => 80 + i * .4 + 8 * Math.cos(i * Math.PI / 6)), 'fixture:price')
const b = line(a.value.map((n, i) => n == null ? null : n * 1.24 + 6 * Math.sin(i)), 'fixture:comparison')
const datasets: ChartDataset[] = [a, b, {
  kind: 'curve', meta: { ...a.meta, id: 'fixture:curve' },
  axis: { kind: 'category', label: 'Delivery', categories: ['January', 'February', 'March', 'April'].map(key => ({ key, label: key })) },
  snapshots: ['latest', 'week', 'month'].map((id, i) => ({ id, label: id, asOf: a.time.at(-1)! - i * 7 * 86400000,
    points: ['January', 'February', 'March', 'April'].map((x, j) => ({ x, value: 95 + j * 2 + i * (j - 2) })),
  })),
}]
const specs: Array<Omit<ChartConfig, 'version' | 'id' | 'range'>> = [
  { title: 'Seasonality', kind: 'seasonality', series: [{ dataset: a.meta.id }], seasonality: { alignment: 'month', aggregate: 'last', years: 5 } },
  { title: 'Year × month heatmap', kind: 'heatmap', series: [{ dataset: a.meta.id, transform: 'change' }] },
  { title: 'Scatter and fit', kind: 'scatter', series: [{ dataset: a.meta.id }, { dataset: b.meta.id }], scatter: { fit: true, recent: 5 } },
  { title: 'Histogram and percentiles', kind: 'histogram', series: [{ dataset: a.meta.id, transform: 'pct_change' }] },
  { title: 'Curve snapshots and changes', kind: 'curve', series: [{ dataset: 'fixture:curve' }], curve: { changes: true } },
  { title: 'Adjacent calendar spreads', kind: 'curve', series: [{ dataset: 'fixture:curve' }], curve: { measure: 'spread' } },
  { title: 'Monthly returns', kind: 'returns', series: [{ dataset: a.meta.id }], returns: { years: 5 } },
]
const fan = fanSeries(), stacks = stackedSeries(), line100k = largeLine(100_000)
const candles = largeOhlcv(100_000)
candles.events = [{ time: candles.time[99800], label: 'Synthetic event', detail: 'Example event marker' }]
const category = categorySeries()
const categoryKeys = [...category[0].data.category]
const regions = [{ name: 'North', change: 8.4 }, { name: 'South', change: -4.2 }, { name: 'West', change: 2.7 }]
const depthProvider = createDepthProvider(syntheticDepth)

function DepthExample() {
  const [view, setView] = useState<DepthView>({ time: INITIAL })
  const [mode, setMode] = useState<Display['overlay']>('last')
  const [bubbles, setBubbles] = useState(true)
  const [preview, setPreview] = useState(false)
  const [inspection, setInspection] = useState('')
  const display = useMemo(() => ({ ...DEFAULT_DEPTH_DISPLAY, overlay: mode, bubbles }), [mode, bubbles])
  const { frame, loading, stale, error } = useDepthViewport(depthProvider, view)
  return <>
    <div className="controls">
      <button onClick={() => setView({ ...view, time: clampTime(transform(view.time ?? INITIAL, 1, .5, -.8), BOUNDS, Infinity) })}>Earlier</button>
      <button onClick={() => setView({ ...view, time: clampTime(transform(view.time ?? INITIAL, .5, .5), BOUNDS, Infinity) })}>Zoom time</button>
      <button onClick={() => setView({ time: INITIAL })}>Reset Market Depth</button>
      <label>Price overlay <select value={mode} onChange={event => setMode(event.target.value as Display['overlay'])}>
        <option value="last">Last trade</option><option value="candles">Candles</option><option value="none">None</option>
      </select></label>
      <label><input type="checkbox" checked={bubbles} onChange={event => setBubbles(event.target.checked)} /> Executed trades</label>
    </div>
    {frame && <MarketDepthCanvas {...frame} view={stale ? view : undefined} bounds={BOUNDS} display={display}
      onNavigate={next => setView(current => ({ time: next.time ?? current.time, prices: next.prices ?? current.prices }))}
      onPreview={setPreview} onInspect={cell => setInspection(cell ? `${new Date(cell.stamp).toISOString()} · ${cell.price?.toFixed(2) ?? '—'} · ${cell.gap ?? (cell.covered ? 'Observed liquidity' : 'No observation')}` : '')} />}
    <p role="status">{error ?? (preview || loading ? 'Updating view' : inspection || 'Drag to pan. Wheel to zoom time. Alt + wheel to zoom price.')}</p>
  </>
}

function App() {
  const [theme, setTheme] = useState('yellow')
  const [scale, setScale] = useState<'linear' | 'log' | 'percent'>('linear')
  const [group] = useState(() => new ChartSyncGroup())
  return <main className="savytskyi-charts" data-accent={theme}>
    <header><h1>Savytskyi Charts</h1><p>Interactive examples with deterministic synthetic data.</p>
      <label>Theme <select value={theme} onChange={event => {
        setTheme(event.target.value)
        document.documentElement.dataset.theme = event.target.value
      }}><option value="yellow">Gold</option><option value="blue">Blue</option><option value="green">Green</option></select></label>
    </header>
    <section><h2>Market Depth and executed trades</h2><DepthExample /></section>
    <section><h2>Linked OHLCV and elapsed-time panes</h2>
      <label>Price scale <select value={scale} onChange={event => setScale(event.target.value as typeof scale)}>
        <option value="linear">Linear</option><option value="log">Log</option><option value="percent">Percent</option>
      </select></label>
      <OhlcvChart data={candles} sync={group} brush priceScale={scale} />
      <ComparisonChart spec={{ axis: 'time', series: line100k }} sync={group} brush />
    </section>
    <section><h2>Line, forecast bands and stacked bars</h2>
      <ComparisonChart spec={{ axis: 'time', series: fan }} brush />
      <ComparisonChart spec={{ axis: 'time', series: stacks }} />
    </section>
    <section><h2>Category bars, numeric curves and row charts</h2>
      <ComparisonChart spec={{ axis: 'category', categories: categoryKeys, series: category }} />
      <RowsChart rows={regions} x={{ kind: 'category', value: 'name' }} horizontalBars height={180}
        series={[{ id: 'change', label: 'Change', value: 'change', kind: 'bar' }]} />
      <ComparisonChart spec={{ axis: 'numeric', formatX: String, series: smileSeries() }} />
      <RowsChart rows={a.time.map((day, i) => ({ day, price: a.value[i], other: b.value[i] }))} x={{ kind: 'time', value: 'day' }}
        series={[{ id: 'price', label: 'Price', value: 'price', kind: 'line' }, { id: 'other', label: 'Comparison', value: 'other', axis: 'right', kind: 'area' }]} />
    </section>
    <section><h2>Matrix and quadrant scatter</h2>
      <MatrixChart engineData={strikeMatrix()} title="Synthetic strike matrix" />
      <StatisticalChart dataset={quadrantScatter()} title="Synthetic quadrant scatter" />
    </section>
      {specs.map(spec => <ConfiguredDatasetChart key={spec.title} config={{ ...spec, id: spec.title, version: 1, range: 'MAX' }} datasets={datasets} />)}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
