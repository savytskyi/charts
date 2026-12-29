// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { ConfiguredDatasetChart, type ChartConfig } from '@savytskyi/charts'
import { price } from './research-data'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const datasets = [price]
const config: ChartConfig = {
  version: 1, id: 'heatmap', title: 'Year × month heatmap', kind: 'heatmap', range: 'MAX',
  series: [{ dataset: price.meta.id, transform: 'change' }],
}

export default function App() {
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <ConfiguredDatasetChart config={config} datasets={datasets} />
    </div>
  )
}
