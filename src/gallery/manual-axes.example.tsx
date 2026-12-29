// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { useMemo, useState } from 'react'
import { RowsChart } from '@savytskyi/charts'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

// Five-minute rows across the November daylight-saving change in Chicago.
const source = Array.from({ length: 49 }, (_, i) => ({
  time: Date.UTC(2026, 10, 1, 4, i * 5), price: 99 + Math.sin(i / 5) * 2 + i / 20,
}))
const series = [{ id: 'price', label: 'Price', value: 'price', color: '#f5b942' }] as const
const axis = { kind: 'time', value: 'time', timeZone: 'America/Chicago' } as const

export default function App() {
  const [refresh, setRefresh] = useState(0)
  const rows = useMemo(() => source.slice(), [refresh])
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d', color: '#e5e7eb' }}>
      <div className="controls">
        <button type="button" onClick={() => setRefresh(count => count + 1)}>Refresh data</button>
        <span>Drag or scroll either axis, then refresh to see the bounds persist.</span>
      </div>
      <RowsChart rows={rows} x={axis} series={series} height={260} axisControls />
    </div>
  )
}
