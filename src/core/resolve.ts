// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// ChartConfig + loaded datasets → what an engine draws. Pure (no React), so every rule here is unit-tested.

import { canonicalUnit } from './format.js'
import { alignSeries, applyTransform, rebase, transformUnit, type Aligned } from './align.js'
import type { Axis, ChartConfig, SeriesStyle } from './config.js'
import { yearMonthMatrix } from './matrix.js'
import { seriesColor } from './theme.js'
import { seasonalProfile } from './seasonality.js'
import { monthlyReturns, MONTHS, type MonthlyReturnResult } from './returns.js'
import { histogram, leastSquares, pairSeries, percentile, type Pair } from './statistics.js'
import { lowerBound, rangePresets, rangeStart } from './time.js'
import type { ChartDataset, CurveDataset, Frequency, MatrixDataset, OhlcvDataset, SeriesDataset, TimeBasis } from './types.js'

export interface EngineSeries {
  key: string
  label: string
  color: string
  style: SeriesStyle
  axis: Axis
  dashed?: boolean
  stack?: string
  unit: string
  /** The series as observed (after its transform): tooltips read values here, never the drawing grid. */
  source: SeriesDataset
}

export interface ResolvedTimeseries {
  kind: 'timeseries'
  series: EngineSeries[]
  aligned: Aligned
  domain: [number, number] | null
  frequency: Frequency
  basis: TimeBasis
  timezone?: string
  presets: string[]
  warnings: string[]
  notes: string[]
}

const FINENESS: Frequency[] = ['intraday', 'hourly', 'daily', 'weekly', 'monthly', 'quarterly', 'annual', 'irregular']

/** One field of a dataset as a series: a series as is, a bar dataset's close/open/high/low/volume. */
export function seriesFromDataset(dataset: ChartDataset, field: 'close' | 'open' | 'high' | 'low' | 'volume'): SeriesDataset {
  if (dataset.kind === 'series') return dataset
  if (dataset.kind === 'matrix' || dataset.kind === 'curve') throw new Error(`${dataset.meta.title} is a ${dataset.kind}, not a time series`)
  const value = field === 'volume' ? (dataset.volume ?? dataset.time.map(() => null)) : dataset[field]
  return {
    kind: 'series',
    meta: {
      ...dataset.meta,
      id: `${dataset.meta.id}#${field}`,
      title: `${dataset.meta.title} (${field})`,
      unit: field === 'volume' ? 'contracts' : dataset.meta.unit
    },
    time: dataset.time,
    value,
  }
}

/** Rebases a series to 100 at its first present observation at or after `from`; earlier rows become null. */
function rebaseFrom(series: SeriesDataset, from: number): SeriesDataset {
  const i0 = lowerBound(series.time, from)
  const window = series.value.slice(i0)
  const base = window.find(v => v != null)
  const notes = base != null && base <= 0
    ? [...(series.meta.notes ?? []), 'Rebasing requires a strictly positive starting value.']
    : series.meta.notes
  return {
    ...series,
    meta: { ...series.meta, notes, unit: transformUnit(series.meta.unit, 'rebase_100') },
    value: [...series.value.slice(0, i0).map(() => null), ...rebase(window)],
  }
}

/**
 * Builds the drawable series of a time-series config. `windowStart`: the visible window's start, used only by
 * 'rebase_100' (indexes restart at 100 where the window begins).
 */
export function resolveTimeseries(config: ChartConfig, datasets: ReadonlyMap<string, ChartDataset>, windowStart: number | null): ResolvedTimeseries {
  const warnings: string[] = []
  const notes = new Set<string>()
  const series: EngineSeries[] = config.series.map((s, i) => {
    const dataset = datasets.get(s.dataset)
    if (!dataset) throw new Error(`Dataset ${s.dataset} is not loaded`)
    let source = applyTransform(seriesFromDataset(dataset, s.field ?? 'close'), s.transform ?? 'level')
    if (s.transform === 'rebase_100') source = rebaseFrom(source, windowStart ?? source.time[0] ?? 0)
    source.meta.notes?.forEach(n => notes.add(n))
    const suffix = s.transform && s.transform !== 'level' ? ` · ${s.transform === 'rebase_100' ? 'rebased' : s.transform.replace('_', ' ')}` : ''
    return {
      key: `s${i}`, label: s.label || `${dataset.meta.title}${s.field && s.field !== 'close' ? ` (${s.field})` : ''}${suffix}`,
      color: s.color || seriesColor(i), style: s.style ?? 'line', axis: s.axis ?? 'left', dashed: s.dashed, stack: s.stack, unit: source.meta.unit, source,
    }
  })
  for (const axis of ['left', 'right'] as const) {
    const byCanonical = new Map<string, string>()
    for (const s of series) if (s.axis === axis && !byCanonical.has(canonicalUnit(s.unit))) byCanonical.set(canonicalUnit(s.unit), s.unit)
    const units = [...byCanonical.values()]
    if (units.length > 1) warnings.push(`The ${axis} axis mixes units (${units.join(', ')}). Move a series to the other axis or transform it.`)
  }
  const aligned = alignSeries(series.map(s => ({ key: s.key, series: s.source })))
  const frequency = series.map(s => s.source.meta.frequency).sort((a, b) => FINENESS.indexOf(a) - FINENESS.indexOf(b))[0] ?? 'irregular'
  const instant = series.find(s => s.source.meta.timeBasis === 'instant')
  return {
    kind: 'timeseries', series, aligned,
    domain: aligned.time.length ? [aligned.time[0], aligned.time[aligned.time.length - 1]] : null,
    frequency, basis: instant ? 'instant' : 'period', timezone: instant?.source.meta.timezone,
    presets: rangePresets(frequency), warnings, notes: [...notes],
  }
}

/** Visible window for a range preset over `domain` ('MAX' = all). */
export function presetWindow(domain: [number, number], range: string): [number, number] {
  const start = rangeStart(range, domain[1])
  return [start == null ? domain[0] : Math.max(domain[0], start), domain[1]]
}

/** `window` clipped to `domain`; null when they do not overlap. */
export function clampWindow(window: [number, number], domain: [number, number]): [number, number] | null {
  const lo = Math.max(window[0], domain[0])
  const hi = Math.min(window[1], domain[1])
  return lo < hi ? [lo, hi] : null
}

export function resolveOhlcv(config: ChartConfig, datasets: ReadonlyMap<string, ChartDataset>): OhlcvDataset {
  const dataset = datasets.get(config.series[0]?.dataset ?? '')
  if (!dataset || dataset.kind !== 'ohlcv') throw new Error('A candlestick chart needs a bar dataset (open/high/low/close)')
  return dataset
}

export function resolveHeatmap(config: ChartConfig, datasets: ReadonlyMap<string, ChartDataset>): MatrixDataset {
  const s = config.series[0]
  const dataset = datasets.get(s?.dataset ?? '')
  if (!dataset) throw new Error('Heatmap dataset is not loaded')
  if (dataset.kind === 'matrix') return dataset
  if (dataset.kind === 'curve') throw new Error('A heatmap needs a time series or a matrix')
  const series = applyTransform(seriesFromDataset(dataset, s.field ?? 'close'), s.transform === 'rebase_100' ? 'level' : s.transform ?? 'level')
  return yearMonthMatrix(series, config.matrix?.aggregate ?? 'mean')
}

// ── category charts (seasonality, curves), scatter and histogram ─────────────────────────────────────────────────────

/** One drawn series on a category axis (keys in domain order; null = missing for that key). */
export interface CategoryLine {
  id: string
  label: string
  color: string
  kind: 'line' | 'band' | 'bar'
  axis: Axis
  unit: string
  category: string[]
  value: Array<number | null>
  /** Band only: lower bound per key (value = upper). */
  lower?: Array<number | null>
  width?: number
  dashed?: boolean
  fill?: string
  visible?: boolean
  /** Extra tooltip text per key. */
  detail?: Array<string | undefined>
}

export interface ResolvedCategory {
  kind: 'category'
  axisLabel: string
  categories: Array<{ key: string; label: string }>
  lines: CategoryLine[]
  warnings: string[]
  notes: string[]
}

const MUTED_YEARS = ['#64748b', '#7c8a9c', '#94a3b8', '#56657a', '#6b7c93', '#8796aa', '#5d6b80', '#a3b1c2']

export function resolveSeasonality(config: ChartConfig, datasets: ReadonlyMap<string, ChartDataset>): ResolvedCategory {
  const s = config.series[0]
  const dataset = datasets.get(s?.dataset ?? '')
  if (!dataset) throw new Error('Seasonality dataset is not loaded')
  const source = applyTransform(seriesFromDataset(dataset, s.field ?? 'close'), s.transform === 'rebase_100' ? 'level' : s.transform ?? 'level')
  const options = config.seasonality ?? { alignment: 'month', years: 5, aggregate: 'mean' }
  const profile = seasonalProfile(source, options.alignment, options.years, options.aggregate)
  const keys = profile.slots.keys
  const unit = source.meta.unit
  const warnings: string[] = []
  if (profile.years.length < 3) warnings.push('Fewer than three years of observations: the historical range needs at least two prior years per slot.')
  const [current, ...prior] = profile.years
  const window = profile.range.years
  const lines: CategoryLine[] = []
  if (window.length >= 2) {
    lines.push({ id: 'range', label: `${window[window.length - 1]}–${window[0]} range`, color: '#4cc9f0', kind: 'band', axis: 'left', unit, category: keys,
      value: profile.range.max, lower: profile.range.min, fill: 'rgba(76, 201, 240, 0.16)',
      detail: profile.range.count.map(n => `${n} of ${window.length} prior years observed`) })
    lines.push({
      id: 'average',
      label: `${window.length}-year average`,
      color: '#e2e8f0',
      kind: 'line',
      axis: 'left',
      unit,
      category: keys,
      value: profile.range.mean,
      dashed: true,
      width: 1.5
    })
  }
  prior.slice(0, options.years).forEach((year, i) => lines.push({
    id: `y${year}`, label: String(year), color: MUTED_YEARS[i % MUTED_YEARS.length], kind: 'line', axis: 'left', unit, category: keys,
    value: profile.values.get(year)!, width: 1, visible: i < 2,
  }))
  if (current != null) lines.push({
    id: `y${current}`,
    label: `${current} (latest)`,
    color: s.color || seriesColor(1),
    kind: 'line',
    axis: 'left',
    unit,
    category: keys,
    value: profile.values.get(current)!,
    width: 2.5
  })
  const alignment = { month: 'calendar month', week: 'ISO week', day: 'calendar day' }[options.alignment]
  return {
    kind: 'category', axisLabel: alignment, warnings,
    categories: keys.map((key, i) => ({ key, label: profile.slots.labels[i] })),
    lines,
    notes: [
      ...(dataset.meta.notes ?? []),
      `Each year by ${alignment} (${options.aggregate === 'last' ? 'last observation' : 'average of observations'} per slot). Range and average over ${window.length ? `${window[window.length - 1]}–${window[0]}` : 'no prior years'}, excluding ${current ?? 'the latest year'}; a slot needs two prior years.`,
    ],
  }
}

export function resolveCurve(config: ChartConfig, datasets: ReadonlyMap<string, ChartDataset>): ResolvedCategory {
  const dataset = datasets.get(config.series[0]?.dataset ?? '')
  if (!dataset || dataset.kind !== 'curve') throw new Error('A curve chart needs a curve dataset (e.g. a futures curve)')
  if (dataset.axis.kind !== 'category') throw new Error('Numeric-axis curves are drawn by the curve view directly')
  const wanted = config.curve?.snapshots
  const snapshots = wanted?.length ? dataset.snapshots.filter(s => wanted.includes(s.id)) : dataset.snapshots
  const spread = config.curve?.measure === 'spread'
  const ranks = dataset.keys === 'rank'
  const unit = dataset.meta.unit
  const contracts = dataset.axis.categories
  // Spreads: each key and the next listed key (near minus far). Keys come in delivery (or rank) order; a pair spans a
  // gap in the listed months only when the curve itself skips them, and its label says which two months it uses.
  const categories = spread
    ? contracts.slice(0, -1).map((c, i) => ({ key: `${c.key}|${contracts[i + 1].key}`, label: `${c.label}–${contracts[i + 1].label}` }))
    : contracts
  const keys = categories.map(c => c.key)
  const valuesOf = (snapshot: CurveDataset['snapshots'][number]) => {
    const byKey = new Map(snapshot.points.map(p => [String(p.x), p]))
    if (!spread) return { value: keys.map(k => byKey.get(k)?.value ?? null), detail: keys.map(k => byKey.get(k)?.detail) }
    // A spread needs both legs observed in the same session; otherwise it is missing (never one leg vs another day).
    const value = keys.map(k => {
      const [near, far] = k.split('|').map(x => byKey.get(x)?.value ?? null)
      return near == null || far == null ? null : near - far
    })
    return { value, detail: keys.map(k => k.split('|').map(x => byKey.get(x)?.value == null ? `${x}: no bar` : '').filter(Boolean).join(' · ') || undefined) }
  }
  const lines: CategoryLine[] = snapshots.map((snapshot, i) => ({
    id: snapshot.id, label: snapshot.label, color: i === 0 ? seriesColor(0) : MUTED_YEARS[(i - 1) % MUTED_YEARS.length], kind: 'line', axis: 'left', unit,
    category: keys, ...valuesOf(snapshot), width: i === 0 ? 2.5 : 1.25, dashed: i > 0,
  }))
  const notes = [...(dataset.meta.notes ?? [])]
  if (spread) notes.push(ranks
    ? 'Adjacent rank spreads: M(n) minus M(n+1) of each session.'
    : 'Adjacent calendar spreads: near delivery month minus the next listed month, both legs from the same session.')
  if (config.curve?.changes && snapshots.length >= 2) {
    const a = valuesOf(snapshots[0]).value, b = valuesOf(snapshots[1]).value
    lines.unshift({
      id: 'change',
      label: `${spread ? 'Spread change' : 'Change'} vs ${snapshots[1].label}`,
      color: '#a78bfa',
      kind: 'bar',
      axis: 'right',
      unit,
      category: keys,
      value: a.map((v, i) => (v == null || b[i] == null ? null : v - (b[i] as number))),
    })
    notes.push(ranks
      ? 'Changes compare ranks, not dated contracts: when a contract rolled between the two sessions, M1 is a different contract in each.'
      : `Changes compare the same ${spread ? 'pair of dated contracts' : 'dated contract'} in both sessions.`)
  }
  return {
    kind: 'category', axisLabel: spread ? (ranks ? 'rank pair' : 'delivery-month pair') : dataset.axis.label,
    categories, lines, warnings: [], notes,
  }
}

export interface ResolvedReturns {
  kind: 'returns'
  result: MonthlyReturnResult
  chart: ResolvedCategory
  label: string
  warnings: string[]
  notes: string[]
}

/** Monthly return statistics of one series (core/returns.ts) and its chart: historical mean and median, current year. */
export function resolveReturns(config: ChartConfig, datasets: ReadonlyMap<string, ChartDataset>): ResolvedReturns {
  const s = config.series[0]
  const dataset = datasets.get(s?.dataset ?? '')
  if (!dataset) throw new Error('Return dataset is not loaded')
  // Returns are the transform: always computed from levels.
  const source = seriesFromDataset(dataset, s.field ?? 'close')
  const options = config.returns ?? { years: 10 }
  const result = monthlyReturns(source, options.years, options.exclude)
  if (!result) throw new Error('No observations')
  const keys = MONTHS.map((_, i) => `m${i + 1}`)
  const categories = keys.map((key, i) => ({ key, label: MONTHS[i] }))
  const statLine = (id: string, label: string, color: string, kind: 'bar' | 'line', value: Array<number | null>, extra: Partial<CategoryLine> = {}): CategoryLine =>
    ({ id, label, color, kind, axis: 'left', unit: '%', category: keys, value, ...extra })
  const window = `${result.windowYears[0]}–${result.windowYears[result.windowYears.length - 1]}`
  const lines: CategoryLine[] = [
    statLine('mean', `Mean ${window}`, '#64748b', 'bar', result.months.map(m => m.historical.mean),
      { detail: result.months.map(m => `n=${m.historical.sampleSize}${m.historical.positiveShare == null ? '' : ` · positive ${Math.round(m.historical.positiveShare)}%`}`) }),
    statLine('current', String(result.currentYear), seriesColor(0), 'bar', result.months.map(m => m.current.value),
      { detail: result.months.map(m => (m.current.status === 'provisional' ? 'Month to date (provisional)' : m.current.status === 'missing' ? 'Missing' : m.current.status === 'non-positive-price' ? 'Inapplicable: zero or negative prices' : undefined)) }),
    statLine('median', `Median ${window}`, '#e2e8f0', 'line', result.months.map(m => m.historical.median), { dashed: true, width: 1.5 }),
  ]
  const warnings: string[] = []
  const thin = result.months.filter(m => m.historical.sampleSize < Math.min(5, options.years))
  if (thin.length) warnings.push(`Fewer than ${Math.min(5, options.years)} observed years for ${thin.map(m => MONTHS[m.month - 1]).join(', ')}.`)
  return {
    kind: 'returns', result, label: s.label || source.meta.title, warnings,
    chart: { kind: 'category', axisLabel: 'calendar month', categories, lines, warnings: [], notes: [] },
    notes: [
      ...(dataset.meta.notes ?? []),
      `Monthly return: % change from the previous month's last observation to the month's last observation; a month without both is missing, never zero. Window ${window}${result.excludedYears.length ? `, excluding ${result.excludedYears.join(', ')}` : ''}.`,
    ],
  }
}

export interface ResolvedScatter {
  kind: 'scatter'
  pairs: Pair[]
  fit: ReturnType<typeof leastSquares>
  x: { label: string; unit: string }
  y: { label: string; unit: string }
  recent: number
  warnings: string[]
  notes: string[]
}

export function resolveScatter(config: ChartConfig, datasets: ReadonlyMap<string, ChartDataset>): ResolvedScatter {
  const [xs, ys] = config.series
  const xd = datasets.get(xs?.dataset ?? ''), yd = datasets.get(ys?.dataset ?? '')
  if (!xd || !yd) throw new Error('Scatter datasets are not loaded')
  const x = applyTransform(seriesFromDataset(xd, xs.field ?? 'close'), xs.transform === 'rebase_100' ? 'level' : xs.transform ?? 'level')
  const y = applyTransform(seriesFromDataset(yd, ys.field ?? 'close'), ys.transform === 'rebase_100' ? 'level' : ys.transform ?? 'level')
  const all = pairSeries(x, y)
  const start = rangeStart(config.range, all.length ? all[all.length - 1].time : 0)
  const pairs = start == null ? all : all.filter(p => p.time >= start)
  const options = config.scatter ?? { fit: true, recent: 1 }
  const warnings = pairs.length < 3 ? ['Fewer than three date-matched pairs in this range.'] : []
  return {
    kind: 'scatter',
    pairs,
    fit: options.fit ? leastSquares(pairs) : null,
    recent: options.recent,
    warnings,
    x: { label: xs.label || x.meta.title, unit: x.meta.unit },
    y: { label: ys.label || y.meta.title, unit: y.meta.unit },
    notes: [`Pairs: each ${y.meta.title} observation with the latest ${x.meta.title} observation at or before it (never older than one ${x.meta.frequency} period).`],
  }
}

export interface ResolvedHistogram {
  kind: 'histogram'
  edges: number[]
  counts: number[]
  n: number
  latest: { time: number; value: number } | null
  percentiles: Array<{ p: number; value: number }>
  label: string
  unit: string
  notes: string[]
}

export function resolveHistogram(config: ChartConfig, datasets: ReadonlyMap<string, ChartDataset>): ResolvedHistogram {
  const s = config.series[0]
  const dataset = datasets.get(s?.dataset ?? '')
  if (!dataset) throw new Error('Histogram dataset is not loaded')
  const source = applyTransform(seriesFromDataset(dataset, s.field ?? 'close'), s.transform === 'rebase_100' ? 'level' : s.transform ?? 'level')
  const last = source.time.length ? source.time[source.time.length - 1] : 0
  const start = rangeStart(config.range, last)
  const rows = source.time.flatMap((t, i) => {
    const v = source.value[i]
    return v != null && Number.isFinite(v) && (start == null || t >= start) ? [{ time: t, value: v }] : []
  })
  const values = rows.map(r => r.value)
  const { edges, counts } = histogram(values, config.histogram?.bins ?? 30)
  return {
    kind: 'histogram',
    edges,
    counts,
    n: values.length,
    latest: rows[rows.length - 1] ?? null,
    percentiles: [5, 50, 95].flatMap(p => {
      const v = percentile(values, p)
      return v == null ? [] : [{ p, value: v }]
    }),
    label: s.label || source.meta.title,
    unit: source.meta.unit,
    notes: [
      ...(dataset.meta.notes ?? []),
      `${values.length} observations${start == null ? '' : ` since ${new Date(start).toISOString().slice(
        0,
        10
      )}`}; equal-width bins.`
    ],
  }
}
