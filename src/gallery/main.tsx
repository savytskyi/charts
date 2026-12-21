// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ChartSyncGroup, ComparisonChart, ConfiguredDatasetChart, MatrixChart, OhlcvChart, RowsChart, StatisticalChart, type ChartConfig, type ChartDataset, type SeriesDataset } from '../index.js'
import { clampTime, createDepthProvider, DEFAULT_DEPTH_DISPLAY, depthReference, MarketDepthCanvas, transform, useDepthViewport, type DepthView, type Display } from '../market-depth/index.js'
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
function ChartExample({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section className="chart-example" data-example={id}>
    <h2>{title}</h2>
    {children}
  </section>
}

const fan = fanSeries(), stacks = stackedSeries(), line100k = largeLine(100_000)
const linkedSpec = { axis: 'time', series: line100k } as const
const candles = largeOhlcv(100_000)
candles.events = [{ time: candles.time[99800], label: 'Synthetic event', detail: 'Example event marker' }]
const candleRange = [candles.time[99765], candles.time[99940]] as const
const ohlcRange = [candles.time[99610], candles.time[99940]] as const
const rows = a.time.map((day, i) => ({ day, price: a.value[i], other: b.value[i] }))
const category = categorySeries()
const categoryKeys = [...category[0].data.category]
const regions = [{ name: 'North', change: 8.4 }, { name: 'South', change: -4.2 }, { name: 'West', change: 2.7 }]
const depthProvider = createDepthProvider(syntheticDepth)
const inspectionTime = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Chicago',
})
const intradayRows = Array.from({ length: 49 }, (_, i) => ({
  time: Date.UTC(2026, 10, 1, 4, i * 5), price: 99 + Math.sin(i / 5) * 2 + i / 20,
}))
const intradaySeries = [{ id: 'price', label: 'Price', value: 'price', color: '#f5b942' }]
const intradayAxis = { kind: 'time', value: 'time', timeZone: 'America/Chicago' } as const

function DepthExample() {
  const [view, setView] = useState<DepthView>({ time: INITIAL })
  const [mode, setMode] = useState<Display['overlay']>('last')
  const [bubbles, setBubbles] = useState(true)
  const [preview, setPreview] = useState(false)
  const [inspection, setInspection] = useState('')
  const [navigationKey, setNavigationKey] = useState(0)
  const display = useMemo(() => ({ ...DEFAULT_DEPTH_DISPLAY, overlay: mode, bubbles }), [mode, bubbles])
  const { frame, loading, error } = useDepthViewport(depthProvider, view)
  const [reference, setReference] = useState<number>()
  const values = frame?.values
  useEffect(() => {
    if (values) setReference(previous => previous ?? depthReference(values))
  }, [values])
  return <>
    <div className="controls">
      <button onClick={() => setView({ ...view, time: clampTime(transform(view.time ?? INITIAL, 1, .5, -.8), BOUNDS, Infinity) })}>Earlier</button>
      <button onClick={() => setView({ ...view, time: clampTime(transform(view.time ?? INITIAL, .5, .5), BOUNDS, Infinity) })}>Zoom time</button>
      <button onClick={() => { setNavigationKey(key => key + 1); setView({ time: INITIAL }) }}>Reset Market Depth</button>
      <label>Price overlay <select value={mode} onChange={event => setMode(event.target.value as Display['overlay'])}>
        <option value="last">Last trade</option><option value="candles">Candles</option><option value="none">None</option>
      </select></label>
      <label><input type="checkbox" checked={bubbles} onChange={event => setBubbles(event.target.checked)} /> Executed trades</label>
    </div>
    {frame && <div className="depth-plot"><MarketDepthCanvas {...frame} view={view} bounds={BOUNDS} display={display}
      reference={reference} navigationKey={navigationKey} timeZone="America/Chicago"
      onResetAxis={axis => setView(current => axis === 'time' ? { ...current, time: INITIAL } : { ...current, prices: undefined })}
      onNavigate={next => setView(current => ({ time: next.time ?? current.time, prices: next.prices ?? current.prices }))}
      onPreview={setPreview} onInspect={cell => {
        const quantities = cell?.liquidity?.map(([side, size]) => `${side} ${size.toFixed(1)}`) ?? []
        const trades = cell?.trades.map(([, price, side, size]) =>
          `${side === 0 ? 'Sell' : 'Buy'} ${size.toFixed(1)} @ ${price.toFixed(2)}`) ?? []
        setInspection(cell ? [inspectionTime.format(cell.stamp), cell.price?.toFixed(2),
          cell.gap ?? (cell.covered ? 'Observed liquidity' : 'No observation'), ...quantities, ...trades].filter(Boolean).join(' · ') : '')
      }} /></div>}
    <p role="status">{error ?? (preview || loading ? 'Updating view' : inspection || 'Drag the plot to pan. Drag or scroll an axis to scale. Double-click an axis to reset.')}</p>
    <p>America/Chicago · Amber band shows partial coverage. Green shows verified book coverage. Gold shows an unchanged book.</p>
  </>
}

function App() {
  const [theme, setTheme] = useState('yellow')
  const [scale, setScale] = useState<'linear' | 'log' | 'percent'>('linear')
  const [group] = useState(() => new ChartSyncGroup({ retainRange: true }))
  const [refresh, setRefresh] = useState(0)
  const refreshedRows = useMemo(() => intradayRows.slice(), [refresh])
  return <main className="savytskyi-charts" data-accent={theme}>
    <header><h1>Savytskyi Charts</h1><p>Interactive examples with deterministic synthetic data.</p>
      <label>Theme <select value={theme} onChange={event => {
        setTheme(event.target.value)
        document.documentElement.dataset.theme = event.target.value
      }}><option value="yellow">Gold</option><option value="blue">Blue</option><option value="green">Green</option><option value="light">Light Market Depth</option></select></label>
    </header>
    <ChartExample id="market-depth" title="Market Depth · Synthetic instrument">
      <DepthExample />
    </ChartExample>
    <ChartExample id="linked" title="Linked price, volume and benchmark">
      <label>Price scale <select value={scale} onChange={event => setScale(event.target.value as typeof scale)}>
        <option value="linear">Linear</option><option value="log">Log</option><option value="percent">Percent</option>
      </select></label>
      <OhlcvChart data={candles} sync={group} brush priceScale={scale} range={candleRange} height={300} legend="SYNTH" />
      <ComparisonChart spec={linkedSpec} range={candleRange} sync={group} height={205} axisControls />
    </ChartExample>
    <ChartExample id="manual-axes" title="Manual axes · America/Chicago">
      <div className="controls">
        <button onClick={() => setRefresh(count => count + 1)}>Refresh data</button>
        <span>Drag or scroll either axis, then refresh to see the bounds persist.</span>
      </div>
      <RowsChart rows={refreshedRows} x={intradayAxis} series={intradaySeries} height={260} axisControls />
    </ChartExample>
    <ChartExample id="ohlc" title="OHLC bars and volume">
      <OhlcvChart data={candles} range={ohlcRange} height={300} legend="SYNTH" />
    </ChartExample>
    <ChartExample id="line" title="Line, forecast bands and overlapping intervals">
      <ComparisonChart spec={{ axis: 'time', series: fan }} height={300} />
    </ChartExample>
    <ChartExample id="stacked" title="Stacked time bars">
      <ComparisonChart spec={{ axis: 'time', series: stacks }} height={300} />
    </ChartExample>
    <ChartExample id="category" title="Grouped category bars">
      <ComparisonChart spec={{ axis: 'category', categories: categoryKeys, series: category }} height={300} />
    </ChartExample>
    <ChartExample id="horizontal" title="Horizontal category bars">
      <RowsChart rows={regions} x={{ kind: 'category', value: 'name' }} horizontalBars height={300}
        series={[{ id: 'change', label: 'Change', value: 'change', kind: 'bar' }]} />
    </ChartExample>
    <ChartExample id="numeric" title="Numeric curves">
      <ComparisonChart spec={{ axis: 'numeric', formatX: String, series: smileSeries() }} height={300} />
    </ChartExample>
    <ChartExample id="area" title="Dual axes · Line and area">
      <RowsChart rows={rows} x={{ kind: 'time', value: 'day' }} height={300} units={{ left: 'USD', right: 'Points' }}
        series={[{ id: 'price', label: 'Price', value: 'price', color: '#f5b942' },
          { id: 'other', label: 'Index', value: 'other', axis: 'right', kind: 'area', color: '#4cc9f0' }]}
        vertical={[{ at: rows[35].day, label: 'Rebalance' }]}
        shading={[{ from: rows[46].day, to: rows[53].day, fill: '#f5b942', opacity: .13 }]} />
    </ChartExample>
    <ChartExample id="matrix" title="Matrix heatmap">
      <MatrixChart engineData={strikeMatrix()} title="Synthetic strike matrix" />
    </ChartExample>
    <ChartExample id="quadrant" title="Quadrant scatter">
      <StatisticalChart dataset={quadrantScatter()} title="Synthetic quadrant scatter" />
    </ChartExample>
    {specs.map(spec => <div key={spec.title} data-example={spec.kind === 'curve' && spec.curve?.measure === 'spread' ? 'spreads' : spec.kind}>
      <ConfiguredDatasetChart config={{ ...spec, id: spec.title, version: 1, range: 'MAX' }} datasets={datasets} />
    </div>)}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
