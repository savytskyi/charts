// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { ConfiguredDatasetChart, type ChartConfig } from '@savytskyi/charts'
import { curve } from './research-data'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const datasets = [curve]
const config: ChartConfig = {
  version: 1, id: 'curve', title: 'Curve snapshots and changes', kind: 'curve', range: 'MAX',
  series: [{ dataset: curve.meta.id }],
  curve: { changes: true },
}

export default function App() {
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <ConfiguredDatasetChart config={config} datasets={datasets} />
    </div>
  )
}
