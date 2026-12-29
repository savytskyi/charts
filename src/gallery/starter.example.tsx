// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { OhlcvChart } from '@savytskyi/charts'
import { largeOhlcv } from '@savytskyi/charts/examples'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const sample = largeOhlcv(240)

export default function App() {
  return (
    <main className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <OhlcvChart data={sample} brush legend="SYNTH" />
    </main>
  )
}
