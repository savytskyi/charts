// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Pure adapters from resolved, engine-neutral chart data (core/) to the engine's dataset shapes. No DOM, WASM or CSS
// imports, so they are unit-tested in Node.

import type { MatrixColorScale, MatrixDataset as EngineMatrix } from '../engine/controller/matrix-heatmap.js'
import type { StatisticalDataset } from '../engine/controller/statistical-chart.js'
import { axisTick, formatValue } from '../core/format.js'
import { matrixExtent } from '../core/matrix.js'
import type { ResolvedHistogram, ResolvedScatter } from '../core/resolve.js'
import { paddedDomain } from '../core/statistics.js'
import { CHART_COLORS, SERIES_PALETTE } from '../core/theme.js'
import type { MatrixDataset } from '../core/types.js'

/** Hex color with alpha (area fills). */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return hex
  const n = parseInt(m[1], 16)
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

/** Core matrix (rows × columns, null = missing) → engine dataset (x = columns, y = rows, explicit missing cells). */
export function toEngineMatrix(m: MatrixDataset): EngineMatrix {
  return {
    x: { kind: 'category', label: m.columnLabel, entries: m.columns.map(c => ({ key: c, label: c })) },
    y: { kind: 'category', label: m.rowLabel, entries: m.rows.map(r => ({ key: r, label: r })) },
    cells: m.rows.flatMap((r, i) => m.columns.map((c, j) => {
      const v = m.values[i]?.[j]
      return v == null || !Number.isFinite(v)
        ? { id: `${r}|${c}`, status: 'missing' as const, value: null }
        : { id: `${r}|${c}`, status: 'complete' as const, value: v }
    })),
  }
}

/** Diverging around zero when the data has both signs, else sequential. */
export function autoScale(m: MatrixDataset): MatrixColorScale {
  const extent = matrixExtent(m.values)
  return extent && extent[0] < 0 && extent[1] > 0 ? { kind: 'diverging', center: 0 } : { kind: 'sequential' }
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export function scatterDataset(r: ResolvedScatter): StatisticalDataset {
  const xs = r.pairs.map(p => p.x), ys = r.pairs.map(p => p.y)
  const x = { label: r.x.label, unit: r.x.unit, domain: paddedDomain(xs), format: (v: number) => axisTick(v, r.x.unit) }
  const y = { label: r.y.label, unit: r.y.unit, domain: paddedDomain(ys), format: (v: number) => axisTick(v, r.y.unit) }
  const cut = Math.max(0, r.pairs.length - r.recent)
  const point = (p: ResolvedScatter['pairs'][number], highlight: boolean) => ({
    id: String(p.time), label: day(p.time), x: p.x, y: p.y, highlight, observedAt: day(p.time),
    detail: `${formatValue(p.x, r.x.unit)} (as of ${day(p.xTime)}) · ${formatValue(p.y, r.y.unit)}`,
  })
  const fit = r.fit
  return {
    kind: 'scatter', x, y,
    series: [
      { label: 'Observations', color: 'rgba(76, 201, 240, 0.55)', points: r.pairs.slice(0, cut).map(p => point(p, false)) },
      ...(cut < r.pairs.length ? [{
        label: r.recent === 1 ? 'Latest' : `Latest ${r.recent}`,
        color: CHART_COLORS.amber,
        points: r.pairs.slice(cut).map(p => point(
          p,
          true
        ))
      }] : []),
    ],
    paths: fit ? [{
      label: `Least squares · R² ${fit.r2.toFixed(2)} · n ${fit.n}`, color: '#e2e8f0', dashed: true,
      vertices: [x.domain[0], x.domain[1]].map(v => ({ x: v, y: fit.intercept + fit.slope * v }))
        .map(v => ({ x: v.x, y: Math.min(y.domain[1], Math.max(y.domain[0], v.y)) })),
    }] : [],
  }
}

export function histogramDataset(r: ResolvedHistogram): StatisticalDataset {
  const top = Math.max(1, ...r.counts)
  return {
    kind: 'histogram',
    x: { label: r.label, unit: r.unit, domain: [r.edges[0] ?? 0, r.edges[r.edges.length - 1] ?? 1], format: (v: number) => axisTick(v, r.unit) },
    y: { label: 'Observations', unit: '', domain: [0, Math.ceil(top * 1.1)] },
    edges: r.edges,
    series: [{ label: r.label, color: 'rgba(76, 201, 240, 0.55)', sampleSize: r.n, heights: r.counts }],
    markers: [
      ...r.percentiles.map((p, i) => ({
        kind: 'percentile' as const,
        value: p.value,
        color: SERIES_PALETTE[(i + 2) % SERIES_PALETTE.length],
        label: `P${p.p}`
      })),
      ...(r.latest ? [{ kind: 'observation' as const, value: r.latest.value, color: CHART_COLORS.amber, label: `Latest (${day(r.latest.time)})`,
        observation: { id: String(r.latest.time), label: day(r.latest.time), observedAt: day(r.latest.time) } }] : []),
    ],
  }
}
