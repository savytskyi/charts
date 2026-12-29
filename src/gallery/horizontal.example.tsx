// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { RowsChart } from '@savytskyi/charts'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const regions = [{ name: 'North', change: 8.4 }, { name: 'South', change: -4.2 }, { name: 'West', change: 2.7 }]
const series = [{ id: 'change', label: 'Change', value: 'change', kind: 'bar' }] as const

export default function App() {
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <RowsChart rows={regions} x={{ kind: 'category', value: 'name' }} series={series} horizontalBars height={300} />
    </div>
  )
}
