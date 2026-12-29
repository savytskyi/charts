// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { MatrixChart } from '@savytskyi/charts'
import { strikeMatrix } from '@savytskyi/charts/examples'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const matrix = strikeMatrix()

export default function App() {
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <MatrixChart engineData={matrix} title="Synthetic strike matrix" />
    </div>
  )
}
