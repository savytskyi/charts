// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { StatisticalChart } from '@savytskyi/charts'
import { quadrantScatter } from '@savytskyi/charts/examples'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const dataset = quadrantScatter()

export default function App() {
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <StatisticalChart dataset={dataset} title="Synthetic quadrant scatter" />
    </div>
  )
}
