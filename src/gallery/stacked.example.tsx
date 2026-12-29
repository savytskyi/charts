// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { ComparisonChart } from '@savytskyi/charts'
import { stackedSeries } from '@savytskyi/charts/examples'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const spec = { axis: 'time', series: stackedSeries() } as const

export default function App() {
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <ComparisonChart spec={spec} height={300} />
    </div>
  )
}
