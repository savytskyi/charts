// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict'
import test from 'node:test'
import { loadSaved, removeChart, saveChart, STORE_KEY } from '@savytskyi/charts/core/store'

const chart = {
  version: 1, id: 'a', title: 'Sample', kind: 'timeseries',
  series: [{ dataset: 'test:sample' }], range: 'MAX',
}

test('failed reads and malformed stores never trigger a replacement write', () => {
  for (const getItem of [() => { throw new Error('unavailable') }, () => '', () => '[', () => '{}', () => 'null']) {
    const writes = []
    const storage = { getItem, setItem: (...args) => writes.push(args) }
    assert.deepEqual(loadSaved(storage), { charts: [], invalid: [] })
    assert.throws(() => saveChart(storage, chart))
    assert.throws(() => removeChart(storage, chart.id))
    assert.deepEqual(writes, [])
  }
})

test('a missing store can be initialized and unrelated invalid entries survive updates', () => {
  const values = new Map()
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  assert.deepEqual(saveChart(storage, chart).charts, [chart])
  const future = { id: 'b', version: 2 }
  values.set(STORE_KEY, JSON.stringify([chart, future]))
  const updated = { ...chart, title: 'Updated' }
  assert.deepEqual(saveChart(storage, updated), { charts: [updated], invalid: [future] })
  assert.deepEqual(removeChart(storage, chart.id), { charts: [], invalid: [future] })
  assert.deepEqual(JSON.parse(values.get(STORE_KEY)), [future])
})
