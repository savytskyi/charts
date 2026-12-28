// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict'
import test from 'node:test'
import { alignSeries, downsampleRows } from '@savytskyi/charts/core/align'

function aligned(key, value) {
  const time = value.map((_, i) => i)
  return alignSeries([{ key, series: { time, value, meta: { frequency: 'daily' } } }])
}

test('fractional bucket widths retain both ends of a half-open window', () => {
  const data = aligned('flat', Array(32).fill(1))
  for (const from of [0, 1, 2]) {
    const rows = downsampleRows(data, from, from + 30, 11)
    assert.equal(rows[0], from)
    assert.equal(rows.at(-1), from + 29)
    assert.deepEqual(rows, [...new Set(rows)].sort((a, b) => a - b))
  }
})

test('prototype-like series keys participate in extrema and gap preservation', () => {
  const data = aligned('__proto__', [0, 0, 9, 0, null, null, 0, -5, 0, 0])
  assert.deepEqual(Object.keys(data.asOf), ['__proto__'])
  assert.deepEqual(downsampleRows(data, 0, 10, 1), [0, 2, 4, 6, 7, 9])
})
