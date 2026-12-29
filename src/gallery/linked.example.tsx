// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { useState } from 'react'
import { ChartSyncGroup, ComparisonChart, OhlcvChart, type PriceScale } from '@savytskyi/charts'
import { largeLine, largeOhlcv } from '@savytskyi/charts/examples'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

// 100,000 synthetic one-minute bars and a benchmark with the same timestamps.
const bars = largeOhlcv(100_000)
bars.events = [{ time: bars.time[99_800], label: 'Synthetic event', detail: 'Example event marker' }]
const benchmark = { axis: 'time', series: largeLine(100_000) } as const
const initialRange = [bars.time[99_765], bars.time[99_940]] as const

export default function App() {
  // Both charts join one stable group, which shares the visible range and the crosshair time.
  const [sync] = useState(() => new ChartSyncGroup({ retainRange: true }))
  const [scale, setScale] = useState<PriceScale>('linear')
  const [resets, setResets] = useState(0)

  function reset() {
    sync.setRange(initialRange)
    setScale('linear')
    setResets(count => count + 1) // A new key also clears manual price axes.
  }

  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d', color: '#e5e7eb' }}>
      <div className="controls">
        <label>Price scale <select value={scale} onChange={event => setScale(event.target.value as PriceScale)}>
          <option value="linear">Linear</option><option value="log">Log</option><option value="percent">Percent</option>
        </select></label>
        <button type="button" onClick={reset}>Reset linked view</button>
      </div>
      <OhlcvChart key={`price-${resets}`} data={bars} sync={sync} range={initialRange} priceScale={scale}
        brush height={300} legend="SYNTH" />
      <ComparisonChart key={`benchmark-${resets}`} spec={benchmark} sync={sync} range={initialRange}
        height={205} axisControls />
    </div>
  )
}
