// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { ConfiguredDatasetChart, type ChartConfig } from '@savytskyi/charts'
import { index, price } from './research-data'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const datasets = [price, index]
const config: ChartConfig = {
  version: 1, id: 'scatter', title: 'Scatter and fit', kind: 'scatter', range: 'MAX',
  series: [{ dataset: price.meta.id }, { dataset: index.meta.id }],
  scatter: { fit: true, recent: 5 },
}

export default function App() {
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <ConfiguredDatasetChart config={config} datasets={datasets} />
    </div>
  )
}
