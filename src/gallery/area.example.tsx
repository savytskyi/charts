// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { RowsChart } from '@savytskyi/charts'
import { index, price } from './research-data'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const rows = price.time.map((day, i) => ({ day, price: price.value[i], other: index.value[i] }))
const series = [
  { id: 'price', label: 'Price', value: 'price', color: '#f5b942' },
  { id: 'other', label: 'Index', value: 'other', axis: 'right', kind: 'area', color: '#4cc9f0' },
] as const

export default function App() {
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <RowsChart rows={rows} x={{ kind: 'time', value: 'day' }} series={series} height={300}
        units={{ left: 'USD', right: 'Points' }}
        vertical={[{ at: rows[35].day, label: 'Rebalance' }]}
        shading={[{ from: rows[46].day, to: rows[53].day, fill: '#f5b942', opacity: .13 }]} />
    </div>
  )
}
