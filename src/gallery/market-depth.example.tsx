// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useState } from 'react'
import {
  clampTime, createDepthProvider, DEFAULT_DEPTH_DISPLAY, depthReference, MarketDepthCanvas, transform, useDepthViewport,
  type DepthView, type Display, type Range,
} from '@savytskyi/charts/market-depth'
import { BOUNDS, INITIAL, syntheticDepth } from './depth-fixture'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

// Replace syntheticDepth with your own DepthProvider. Keep one stable provider per instrument.
const provider = createDepthProvider(syntheticDepth)
const inspectionTime = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Chicago',
})

export default function App() {
  const [view, setView] = useState<DepthView>({ time: INITIAL })
  const [overlay, setOverlay] = useState<Display['overlay']>('last')
  const [bubbles, setBubbles] = useState(true)
  const [preview, setPreview] = useState(false)
  const [inspection, setInspection] = useState('')
  const [navigationKey, setNavigationKey] = useState(0)
  const display = useMemo(() => ({ ...DEFAULT_DEPTH_DISPLAY, overlay, bubbles }), [overlay, bubbles])
  const { frame, loading, error } = useDepthViewport(provider, view)

  // Keep the first frame's intensity scale so colors stay comparable while navigating.
  const [reference, setReference] = useState<number>()
  const values = frame?.values
  useEffect(() => {
    if (values) setReference(previous => previous ?? depthReference(values))
  }, [values])

  const moveTime = (change: (time: Range) => Range) =>
    setView(current => ({ ...current, time: clampTime(change(current.time ?? INITIAL), BOUNDS, Infinity) }))

  return (
    <div className="savytskyi-charts" style={{ background: 'rgb(var(--color-panel))', color: 'rgb(var(--color-foreground))' }}>
      <div className="controls">
        <button type="button" onClick={() => moveTime(time => transform(time, 1, .5, -.8))}>Earlier</button>
        <button type="button" onClick={() => moveTime(time => transform(time, 1, .5, .8))}>Later</button>
        <button type="button" onClick={() => moveTime(time => transform(time, .5, .5))}>Zoom time</button>
        <button type="button" onClick={() => moveTime(time => transform(time, 2, .5))}>Zoom out</button>
        <button type="button" onClick={() => { setNavigationKey(key => key + 1); setView({ time: INITIAL }) }}>Reset Market Depth</button>
        <label>Price overlay <select value={overlay} onChange={event => setOverlay(event.target.value as Display['overlay'])}>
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
    </div>
  )
}
