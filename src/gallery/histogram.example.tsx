// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { ConfiguredDatasetChart, type ChartConfig } from '@savytskyi/charts'
import { price } from './research-data'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const datasets = [price]
const config: ChartConfig = {
  version: 1, id: 'histogram', title: 'Histogram and percentiles', kind: 'histogram', range: 'MAX',
  series: [{ dataset: price.meta.id, transform: 'pct_change' }],
}

export default function App() {
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <ConfiguredDatasetChart config={config} datasets={datasets} />
    </div>
  )
}
