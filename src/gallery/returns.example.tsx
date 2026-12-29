// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { ConfiguredDatasetChart, type ChartConfig } from '@savytskyi/charts'
import { price } from './research-data'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const datasets = [price]
const config: ChartConfig = {
  version: 1, id: 'returns', title: 'Monthly returns', kind: 'returns', range: 'MAX',
  series: [{ dataset: price.meta.id }],
  returns: { years: 5 },
}

export default function App() {
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <ConfiguredDatasetChart config={config} datasets={datasets} />
    </div>
  )
}
