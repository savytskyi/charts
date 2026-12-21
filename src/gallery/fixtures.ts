// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Deterministic SYNTHETIC fixtures for the chart gallery: engine features the dashboard's real data does not exercise
// yet (bands, stacks, numeric axes, quadrants, provisional cells, very large histories). Every chart built from these
// is labelled "Synthetic" in the gallery. Never used outside the gallery and tests.

import type { CategoryComparisonSeries, ComparisonSeries, NumericComparisonSeries } from '../engine/controller/line-chart.js'
import type { MatrixDataset as EngineMatrix } from '../engine/controller/matrix-heatmap.js'
import type { StatisticalDataset } from '../engine/controller/statistical-chart.js'
import type { OhlcvDataset } from '../core/types.js'

const DAY = 86_400_000

/** Mulberry32: small seeded PRNG so fixtures are identical on every load. */
export function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function gauss(rand: () => number): number {
  return Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-12))) * Math.cos(2 * Math.PI * rand())
}

const weekdays = (start: number, n: number): number[] => {
  const out: number[] = []
  for (let t = start; out.length < n; t += DAY) {
    const d = new Date(t).getUTCDay()
    if (d !== 0 && d !== 6) out.push(t)
  }
  return out
}

const present = (n: number) => new Uint8Array(n).fill(1)

/** A forecast with 50% and 90% bands around a central path (area under the actuals). */
export function fanSeries(): ComparisonSeries[] {
  const rand = prng(7)
  const time = weekdays(Date.UTC(2025, 0, 6), 260)
  const actual: number[] = []
  let v = 70
  for (const _ of time) {
    v += gauss(rand) * 0.9
    actual.push(v)
  }
  const split = 180
  const mid = time.map((_, i) => (i < split ? actual[i] : actual[split - 1] + (i - split + 1) * 0.02))
  const spread = (i: number, z: number) => (i < split ? 0 : z * 0.9 * Math.sqrt(i - split + 1))
  const t = BigInt64Array.from(time, x => BigInt(x))
  const mask = Uint8Array.from(time, (_, i) => (i >= split - 1 ? 1 : 0))
  return [
    {
      id: 'p90',
      label: '90% band',
      kind: 'band',
      unit: 'USD/barrel',
      color: '#4cc9f0',
      fill: 'rgba(76, 201, 240, 0.12)',
      data: {
        time: t,
        value: Float64Array.from(
          mid,
          (m, i) => m + spread(
            i,
            1.645
          )
        ),
        present: mask
      },
      lower: Float64Array.from(
        mid,
        (m, i) => m - spread(
          i,
          1.645
        )
      )
    },
    {
      id: 'p50',
      label: '50% band',
      kind: 'band',
      unit: 'USD/barrel',
      color: '#4cc9f0',
      fill: 'rgba(76, 201, 240, 0.24)',
      data: {
        time: t,
        value: Float64Array.from(
          mid,
          (m, i) => m + spread(
            i,
            0.674
          )
        ),
        present: mask
      },
      lower: Float64Array.from(
        mid,
        (m, i) => m - spread(
          i,
          0.674
        )
      )
    },
    {
      id: 'path',
      label: 'Central path',
      kind: 'line',
      unit: 'USD/barrel',
      color: '#e2e8f0',
      dash: [
        5,
        4
      ],
      data: {
        time: t,
        value: Float64Array.from(mid),
        present: mask
      }
    },
    { id: 'actual', label: 'Actual', kind: 'area', unit: 'USD/barrel', color: '#f5b942', fill: 'rgba(245, 185, 66, 0.20)', baseline: 60,
      data: { time: t, value: Float64Array.from(actual), present: Uint8Array.from(time, (_, i) => (i < split ? 1 : 0)) } },
  ]
}

/** Monthly supply by region as stacked bars (positive) with a draw component below zero, plus a total line. */
export function stackedSeries(): ComparisonSeries[] {
  const rand = prng(11)
  const months = Array.from({ length: 36 }, (_, i) => Date.UTC(2023, i, 1))
  const t = BigInt64Array.from(months, x => BigInt(x))
  const region = (base: number) => Float64Array.from(months, () => base + gauss(rand) * base * 0.06)
  const a = region(12), b = region(8), c = region(5)
  const draw = Float64Array.from(months, () => -Math.abs(gauss(rand)) * 2)
  const p = present(months.length)
  return [
    { id: 'na', label: 'Region A', kind: 'bar', stack: 'supply', unit: 'mb/d', color: '#4cc9f0', data: { time: t, value: a, present: p } },
    { id: 'eu', label: 'Region B', kind: 'bar', stack: 'supply', unit: 'mb/d', color: '#a78bfa', data: { time: t, value: b, present: p } },
    { id: 'as', label: 'Region C', kind: 'bar', stack: 'supply', unit: 'mb/d', color: '#34d399', data: { time: t, value: c, present: p } },
    { id: 'draw', label: 'Stock draw', kind: 'bar', stack: 'supply', unit: 'mb/d', color: '#f87171', data: { time: t, value: draw, present: p } },
    {
      id: 'total',
      label: 'Net',
      kind: 'line',
      unit: 'mb/d',
      color: '#e2e8f0',
      width: 2,
      data: {
        time: t,
        value: Float64Array.from(
          months,
          (_, i) => a[i] + b[i] + c[i] + draw[i]
        ),
        present: p
      }
    },
  ]
}

/** An implied-volatility smile on a numeric strike axis (two expiries; one strike missing). */
export function smileSeries(): NumericComparisonSeries[] {
  const strikes = Array.from({ length: 25 }, (_, i) => 50 + i * 2.5)
  const smile = (atm: number, skew: number, curve: number) => strikes.map(k => atm + skew * (70 - k) / 10 + curve * ((k - 70) / 10) ** 2)
  const x = BigInt64Array.from(strikes, k => BigInt(Math.round(k * 100)))
  const p = Uint8Array.from(strikes, (_, i) => (i === 17 ? 0 : 1))
  return [
    {
      id: 'm1',
      label: 'Front expiry',
      kind: 'line',
      unit: '%',
      color: '#4cc9f0',
      width: 2,
      data: {
        x,
        value: Float64Array.from(smile(
          38,
          1.4,
          1.2
        )),
        present: p
      }
    },
    {
      id: 'm3',
      label: 'Third expiry',
      kind: 'line',
      unit: '%',
      color: '#a78bfa',
      dash: [
        5,
        4
      ],
      data: {
        x,
        value: Float64Array.from(smile(
          34,
          0.9,
          0.6
        )),
        present: present(strikes.length)
      }
    },
  ]
}

/** Quarterly balance by category (category axis with grouped bars and a line). */
export function categorySeries(): CategoryComparisonSeries[] {
  const category = ['Q1 25', 'Q2 25', 'Q3 25', 'Q4 25', 'Q1 26', 'Q2 26', 'Q3 26', 'Q4 26']
  const p = present(category.length)
  return [
    {
      id: 'demand',
      label: 'Demand',
      kind: 'bar',
      unit: 'mb/d',
      color: '#4cc9f0',
      data: {
        category,
        value: Float64Array.from([
          103.1,
          103.9,
          104.8,
          104.6,
          104.2,
          105.0,
          105.9,
          105.6
        ]),
        present: p
      }
    },
    {
      id: 'supply',
      label: 'Supply',
      kind: 'bar',
      unit: 'mb/d',
      color: '#a78bfa',
      data: {
        category,
        value: Float64Array.from([
          103.4,
          104.0,
          104.5,
          105.2,
          105.1,
          105.4,
          105.7,
          106.3
        ]),
        present: p
      }
    },
    {
      id: 'balance',
      label: 'Implied balance',
      kind: 'line',
      unit: 'mb/d',
      axis: 'right',
      color: '#f5b942',
      width: 2,
      data: {
        category,
        value: Float64Array.from([
          0.3,
          0.1,
          -0.3,
          0.6,
          0.9,
          0.4,
          -0.2,
          0.7
        ]),
        present: p
      }
    },
  ]
}

/** Scatter with quadrants (inventory surprise vs price response). */
export function quadrantScatter(): StatisticalDataset {
  const rand = prng(23)
  const points = Array.from({ length: 120 }, (_, i) => {
    const x = gauss(rand) * 3
    return { id: String(i), label: `Week ${i + 1}`, x, y: -0.35 * x + gauss(rand) * 0.8, highlight: i === 119 }
  })
  return {
    kind: 'scatter',
    x: { label: 'Inventory surprise', unit: 'mb', domain: [-10, 10] },
    y: { label: 'Price response', unit: '%', domain: [-4, 4] },
    series: [{ label: 'Weeks', color: 'rgba(76, 201, 240, 0.6)', points }],
    quadrants: { x: 0, y: 0, labels: { upperLeft: 'Draw · rally', upperRight: 'Build · rally', lowerLeft: 'Draw · selloff', lowerRight: 'Build · selloff' } },
  }
}

/** Open-interest matrix on numeric strike rows with provisional/missing cells and a price overlay. */
export function strikeMatrix(): EngineMatrix {
  const rand = prng(31)
  const days = Array.from({ length: 20 }, (_, i) => Date.UTC(2026, 10, 3 + i))
  const strikes = Array.from({ length: 16 }, (_, i) => 60 + i * 2)
  const price = days.map((_, i) => 72 + Math.sin(i / 3) * 4)
  return {
    x: { kind: 'category', label: 'Session', entries: days.map(d => ({ key: String(d), label: new Date(d).toISOString().slice(5, 10) })) },
    y: { kind: 'numeric', label: 'Strike', entries: strikes.map(k => ({ key: k, label: `$${k}` })) },
    cells: strikes.flatMap(k => days.map((d, j) => {
      const id = `${k}|${d}`
      if (j === 7 && k === 70) return { id, status: 'missing' as const, value: null }
      if (j === days.length - 1) return { id, status: 'not-yet-observed' as const, value: null }
      const value = Math.round(Math.exp(-(((k - price[j]) / 6) ** 2)) * 40_000 * (0.7 + rand() * 0.6))
      return { id, status: j === days.length - 2 ? 'provisional' as const : 'complete' as const, value }
    })),
    price: { label: 'Front month', unit: 'USD/barrel', values: price },
  }
}

/** Many 1-minute bars (random walk) for the level-of-detail demonstration. */
export function largeOhlcv(n: number): OhlcvDataset {
  const rand = prng(97)
  const time: number[] = new Array(n), open: number[] = new Array(n), high: number[] = new Array(n), low: number[] = new Array(n), close: number[] = new Array(n), volume: number[] = new Array(n)
  let t = Date.UTC(2024, 0, 1), c = 70
  for (let i = 0; i < n; i++) {
    const o = c
    c = Math.max(1, o + gauss(rand) * 0.04)
    time[i] = t
    open[i] = o
    high[i] = Math.max(o, c) + rand() * 0.03
    low[i] = Math.min(o, c) - rand() * 0.03
    close[i] = c
    volume[i] = Math.round(50 + rand() * 400)
    t += 60_000
  }
  return {
    kind: 'ohlcv',
    meta: { id: 'synthetic:LARGE:1m', title: `Synthetic random walk · ${n.toLocaleString('en-US')} one-minute bars`, source: 'Synthetic', unit: 'USD/barrel',
      frequency: 'intraday', timeBasis: 'instant', timezone: 'UTC', decimals: 2, notes: ['Synthetic data for performance testing; not a market.'] },
    time, open, high, low, close, volume,
  }
}

/** A long line (one point per minute) for the line engine's level-of-detail path. */
export function largeLine(n: number): ComparisonSeries[] {
  const rand = prng(101)
  const time = new BigInt64Array(n), value = new Float64Array(n)
  let v = 0
  const t0 = Date.UTC(2024, 0, 1)
  for (let i = 0; i < n; i++) {
    v += gauss(rand) * 0.05
    time[i] = BigInt(t0 + i * 60_000)
    value[i] = v
  }
  return [{
    id: 'walk',
    label: `Synthetic walk (${n.toLocaleString('en-US')} points)`,
    kind: 'line',
    unit: 'index',
    color: '#4cc9f0',
    data: {
      time,
      value,
      present: present(n)
    }
  }]
}
