// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Deterministic synthetic monthly series and delivery curves for the research examples.
import type { ChartDataset, SeriesDataset } from '@savytskyi/charts'

const monthly = (id: string, value: SeriesDataset['value']): SeriesDataset => ({
  kind: 'series', time: value.map((_, i) => Date.UTC(2020, i, 1)), value,
  meta: { id, title: id, source: 'Synthetic', unit: 'USD', frequency: 'monthly', timeBasis: 'period' },
})

/** Six years of monthly values with an annual cycle. */
export const price = monthly('fixture:price',
  Array.from({ length: 72 }, (_, i) => 80 + i * .4 + 8 * Math.cos(i * Math.PI / 6)))

export const index = monthly('fixture:comparison',
  price.value.map((value, i) => value == null ? null : value * 1.24 + 6 * Math.sin(i)))

const deliveries = ['January', 'February', 'March', 'April']

/** Four delivery months at three snapshot dates. */
export const curve: ChartDataset = {
  kind: 'curve', meta: { ...price.meta, id: 'fixture:curve' },
  axis: { kind: 'category', label: 'Delivery', categories: deliveries.map(key => ({ key, label: key })) },
  snapshots: ['latest', 'week', 'month'].map((id, i) => ({
    id, label: id, asOf: price.time.at(-1)! - i * 7 * 86_400_000,
    points: deliveries.map((x, j) => ({ x, value: 95 + j * 2 + i * (j - 2) })),
  })),
}
