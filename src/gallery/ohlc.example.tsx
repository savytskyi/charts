// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { OhlcvChart } from '@savytskyi/charts'
import { largeOhlcv } from '@savytskyi/charts/examples'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const bars = largeOhlcv(100_000)
bars.events = [{ time: bars.time[99_800], label: 'Synthetic event', detail: 'Example event marker' }]
const range = [bars.time[99_610], bars.time[99_940]] as const

export default function App() {
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <OhlcvChart data={bars} range={range} height={300} legend="SYNTH" />
    </div>
  )
}
