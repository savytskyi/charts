// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { ComparisonChart } from '@savytskyi/charts'
import { smileSeries } from '@savytskyi/charts/examples'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const spec = { axis: 'numeric', formatX: String, series: smileSeries() } as const

export default function App() {
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <ComparisonChart spec={spec} height={300} />
    </div>
  )
}
