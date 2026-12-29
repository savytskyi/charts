// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { ComparisonChart, type ComparisonSpec } from '@savytskyi/charts'
import { categorySeries } from '@savytskyi/charts/examples'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const series = categorySeries()
const spec: ComparisonSpec = { axis: 'category', categories: [...series[0].data.category], series }

export default function App() {
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <ComparisonChart spec={spec} height={300} />
    </div>
  )
}
