// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict'
import test from 'node:test'
import { alignSeries } from '@savytskyi/charts/core/align'
import { asOfLines, asOfReading } from '@savytskyi/charts/core/asof'
import { atOrBefore } from '@savytskyi/charts/core/time'

test('atOrBefore includes ties without rounding fractional cursors forward', () => {
  const times = [1, 1.5, 1.5, 2]
  assert.equal(atOrBefore([], 1), -1)
  assert.equal(atOrBefore(times, .9), -1)
  assert.equal(atOrBefore(times, 1.25), 0)
  assert.equal(atOrBefore(times, 1.5), 2)
  assert.equal(atOrBefore(times, 3), 3)
})

test('aligned tooltips never read ahead and distinguish absent and missing observations', () => {
  const meta = { frequency: 'intraday', timeBasis: 'instant', timezone: 'UTC' }
  const series = [
    { key: 'a', label: 'A', unit: '', source: { meta, time: [1000, 2000], value: [5, null] } },
    { key: 'b', label: 'B', unit: '', source: { meta, time: [1500], value: [7] } },
  ]
  const aligned = alignSeries(series.map(({ key, source }) => ({ key, series: source })))
  const read = time => asOfReading(time, aligned, series, 'intraday', 'instant', 'UTC')
  assert.deepEqual(asOfLines(read(999.9)), [])
  assert.equal(read(1000).rows[1].text, 'No observation')
  assert.deepEqual(read(1499.9), read(1000))
  assert.equal(read(2000).rows[0].text, 'Missing')
  assert.deepEqual(read(3000), read(2000))
})
