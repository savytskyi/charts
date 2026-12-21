// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Serializable chart configuration: what to draw, never the data. A configuration names datasets by their
// namespaced IDs and is resolved through the dataset adapters at render time, so the same saved chart can be placed
// on any page and always shows current data. Versioned: parse() upgrades older shapes and rejects unknown versions.
// Kinds added after version 1 shipped (seasonality, scatter, histogram, curve, returns, stacks, brush) are additive: every
// version-1 configuration keeps its meaning, so the version stays 1.

import { TRANSFORMS, type Transform } from './align.js'
import type { SeasonalAlignment } from './seasonality.js'

export const CHART_CONFIG_VERSION = 1

export type ChartKind = 'timeseries' | 'ohlcv' | 'heatmap' | 'seasonality' | 'scatter' | 'histogram' | 'curve' | 'returns'
export type SeriesStyle = 'line' | 'area' | 'bar'
export type Axis = 'left' | 'right'
export type PriceScale = 'linear' | 'log' | 'percent'
/** Heatmap layout derived from one time series. */
export type MatrixLayout = 'year-month'

export interface SeriesConfig {
  /** Namespaced dataset ID (`energy:…`, `futures:…`). */
  dataset: string
  /** OHLCV field when a bar dataset feeds a time series. */
  field?: 'close' | 'open' | 'high' | 'low' | 'volume'
  label?: string
  color?: string
  style?: SeriesStyle
  axis?: Axis
  transform?: Transform
  dashed?: boolean
  /** Bars sharing a stack name (and axis) stack; positive and negative parts accumulate separately. */
  stack?: string
}

export interface ReferenceLineConfig {
  axis: Axis
  value: number
  label?: string
}

export interface ChartConfig {
  version: typeof CHART_CONFIG_VERSION
  /** Stable ID for saved charts; any string unique within the store. */
  id: string
  title: string
  kind: ChartKind
  series: SeriesConfig[]
  /** Range preset (rangePresets) or 'MAX'. */
  range: string
  zeroLine?: boolean
  references?: ReferenceLineConfig[]
  /** OHLCV only. */
  priceScale?: PriceScale
  /** Heatmap only. `scale`: 'auto' picks diverging for signed data. */
  matrix?: { layout: MatrixLayout; aggregate: 'mean' | 'last'; scale?: 'auto' | 'sequential' | 'diverging' }
  /** Time series and candlesticks: history navigator (start/end sliders) under the chart. */
  brush?: boolean
  /** Seasonality only: slot alignment, prior years in the range/average, value per slot. */
  seasonality?: { alignment: SeasonalAlignment; years: number; aggregate: 'mean' | 'last' }
  /** Scatter only (series[0] = x, series[1] = y): least-squares fit line; highlight the latest `recent` pairs. */
  scatter?: { fit: boolean; recent: number }
  /** Histogram only: bin count; marks the latest observation and the 5th/50th/95th percentiles. */
  histogram?: { bins: number }
  /**
   * Curve only: snapshot IDs to draw (default all), change bars of the first snapshot vs the second, and the measure:
   * 'price' (default, one point per contract) or 'spread' (adjacent calendar spreads, near minus far).
   */
  curve?: { snapshots?: string[]; changes?: boolean; measure?: 'price' | 'spread' }
  /** Monthly return statistics only: completed years in the window and years excluded from the statistics. */
  returns?: { years: number; exclude?: number[] }
}

export type ParseResult = { ok: true; config: ChartConfig } | { ok: false; errors: string[] }

const KINDS: ChartKind[] = ['timeseries', 'ohlcv', 'heatmap', 'seasonality', 'scatter', 'histogram', 'curve', 'returns']
/** Kinds drawn from exactly one dataset. */
export const SINGLE_DATASET_KINDS: ChartKind[] = ['ohlcv', 'heatmap', 'seasonality', 'histogram', 'curve', 'returns']
const STYLES: SeriesStyle[] = ['line', 'area', 'bar']
const FIELDS = ['close', 'open', 'high', 'low', 'volume']
const ID = /^[a-z][a-z0-9_-]*:.+$/

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Validates untrusted input (localStorage, URL) into a ChartConfig. Unknown properties are dropped. */
export function parseChartConfig(input: unknown): ParseResult {
  const errors: string[] = []
  if (!isRecord(input)) return { ok: false, errors: ['Configuration is not an object'] }
  if (input.version !== CHART_CONFIG_VERSION) return { ok: false, errors: [`Unsupported configuration version ${String(input.version)}`] }
  const kind = input.kind as ChartKind
  if (!KINDS.includes(kind)) errors.push(`Unknown chart kind ${String(input.kind)}`)
  if (typeof input.id !== 'string' || !input.id) errors.push('Missing id')
  if (typeof input.title !== 'string') errors.push('Missing title')
  if (typeof input.range !== 'string' || !input.range) errors.push('Missing range')
  const rawSeries = Array.isArray(input.series) ? input.series : []
  if (!rawSeries.length) errors.push('At least one series is required')
  const series: SeriesConfig[] = []
  rawSeries.forEach((raw, i) => {
    if (!isRecord(raw) || typeof raw.dataset !== 'string' || !ID.test(raw.dataset)) {
      errors.push(`Series ${i + 1}: dataset must be a namespaced ID`)
      return
    }
    const s: SeriesConfig = { dataset: raw.dataset }
    if (raw.field !== undefined) {
      if (!FIELDS.includes(String(raw.field))) errors.push(`Series ${i + 1}: unknown field ${String(raw.field)}`)
      else s.field = raw.field as SeriesConfig['field']
    }
    if (typeof raw.label === 'string') s.label = raw.label
    if (typeof raw.color === 'string' && /^#[0-9a-f]{6}$/i.test(raw.color)) s.color = raw.color
    if (raw.style !== undefined) {
      if (!STYLES.includes(raw.style as SeriesStyle)) errors.push(`Series ${i + 1}: unknown style ${String(raw.style)}`)
      else s.style = raw.style as SeriesStyle
    }
    if (raw.axis !== undefined) {
      if (raw.axis !== 'left' && raw.axis !== 'right') errors.push(`Series ${i + 1}: axis must be left or right`)
      else s.axis = raw.axis
    }
    if (raw.transform !== undefined) {
      if (!TRANSFORMS.some(t => t.value === raw.transform)) errors.push(`Series ${i + 1}: unknown transform ${String(raw.transform)}`)
      else s.transform = raw.transform as Transform
    }
    if (raw.dashed === true) s.dashed = true
    if (typeof raw.stack === 'string' && raw.stack) s.stack = raw.stack.slice(0, 40)
    series.push(s)
  })
  if (kind === 'ohlcv' && series.length !== 1) errors.push('A candlestick chart takes exactly one bar dataset')
  if (kind === 'heatmap' && series.length !== 1) errors.push('A heatmap takes exactly one series')
  if (kind === 'seasonality' && series.length !== 1) errors.push('A seasonality chart takes exactly one series')
  if (kind === 'histogram' && series.length !== 1) errors.push('A histogram takes exactly one series')
  if (kind === 'curve' && series.length !== 1) errors.push('A curve chart takes exactly one curve dataset')
  if (kind === 'returns' && series.length !== 1) errors.push('A monthly return chart takes exactly one series')
  if (kind === 'scatter' && series.length !== 2) errors.push('A scatter chart takes two series: X first, then Y')
  const config: ChartConfig = {
    version: CHART_CONFIG_VERSION, id: String(input.id ?? ''), title: String(input.title ?? ''), kind, series, range: String(input.range ?? 'MAX'),
  }
  if (input.zeroLine === true) config.zeroLine = true
  if (Array.isArray(input.references)) {
    config.references = input.references.filter(isRecord).flatMap(r => {
      if ((r.axis !== 'left' && r.axis !== 'right') || typeof r.value !== 'number' || !Number.isFinite(r.value)) {
        errors.push('Reference lines need an axis and a finite value')
        return []
      }
      return [{ axis: r.axis, value: r.value, ...(typeof r.label === 'string' ? { label: r.label } : {}) }]
    })
  }
  if (kind === 'ohlcv') {
    const scale = input.priceScale ?? 'linear'
    if (!['linear', 'log', 'percent'].includes(String(scale))) errors.push(`Unknown price scale ${String(scale)}`)
    else config.priceScale = scale as PriceScale
  }
  if (kind === 'heatmap') {
    const m = isRecord(input.matrix) ? input.matrix : {}
    const aggregate = m.aggregate ?? 'mean'
    if (aggregate !== 'mean' && aggregate !== 'last') errors.push(`Unknown heatmap aggregate ${String(aggregate)}`)
    const scale = m.scale ?? 'auto'
    if (!['auto', 'sequential', 'diverging'].includes(String(scale))) errors.push(`Unknown heatmap scale ${String(scale)}`)
    config.matrix = {
      layout: 'year-month',
      aggregate: aggregate === 'last' ? 'last' : 'mean',
      ...(scale !== 'auto' ? { scale: scale as 'sequential' | 'diverging' } : {})
    }
  }
  if ((kind === 'timeseries' || kind === 'ohlcv') && input.brush === true) config.brush = true
  if (kind === 'seasonality') {
    const o = isRecord(input.seasonality) ? input.seasonality : {}
    const alignment = o.alignment ?? 'month'
    if (!['month', 'week', 'day'].includes(String(alignment))) errors.push(`Unknown seasonal alignment ${String(alignment)}`)
    const years = o.years ?? 5
    if (typeof years !== 'number' || !Number.isInteger(years) || years < 1 || years > 30) errors.push('Seasonal range years must be an integer from 1 to 30')
    const aggregate = o.aggregate === 'last' ? 'last' : 'mean'
    config.seasonality = { alignment: alignment as SeasonalAlignment, years: Number(years), aggregate }
  }
  if (kind === 'scatter') {
    const o = isRecord(input.scatter) ? input.scatter : {}
    const recent = o.recent ?? 1
    if (typeof recent !== 'number' || !Number.isInteger(recent) || recent < 0 || recent > 1000) errors.push('Scatter highlight count must be an integer from 0 to 1000')
    config.scatter = { fit: o.fit !== false, recent: Number(recent) }
  }
  if (kind === 'histogram') {
    const o = isRecord(input.histogram) ? input.histogram : {}
    const bins = o.bins ?? 30
    if (typeof bins !== 'number' || !Number.isInteger(bins) || bins < 3 || bins > 200) errors.push('Histogram bins must be an integer from 3 to 200')
    config.histogram = { bins: Number(bins) }
  }
  if (kind === 'curve') {
    const o = isRecord(input.curve) ? input.curve : {}
    const snapshots = Array.isArray(o.snapshots) ? o.snapshots.filter((v): v is string => typeof v === 'string') : undefined
    const measure = o.measure ?? 'price'
    if (measure !== 'price' && measure !== 'spread') errors.push(`Unknown curve measure ${String(measure)}`)
    config.curve = {
      ...(snapshots?.length ? { snapshots } : {}),
      ...(o.changes === true ? { changes: true } : {}),
      ...(measure === 'spread' ? { measure: 'spread' as const } : {})
    }
  }
  if (kind === 'returns') {
    const o = isRecord(input.returns) ? input.returns : {}
    const years = o.years ?? 10
    if (typeof years !== 'number' || !Number.isInteger(years) || years < 1 || years > 40) errors.push('Return window years must be an integer from 1 to 40')
    const exclude = Array.isArray(o.exclude) ? o.exclude.filter((y): y is number => Number.isInteger(y) && y >= 1900 && y <= 2200) : []
    config.returns = { years: Number(years), ...(exclude.length ? { exclude: [...new Set(exclude)].sort((a, b) => a - b) } : {}) }
  }
  return errors.length ? { ok: false, errors } : { ok: true, config }
}

/** URL-safe encoding (base64url of the JSON) for links that reopen a configuration on another page. */
export function encodeChartConfig(config: ChartConfig): string {
  const bytes = new TextEncoder().encode(JSON.stringify(config))
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decodeChartConfig(encoded: string): ParseResult {
  try {
    const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'))
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0))
    return parseChartConfig(JSON.parse(new TextDecoder().decode(bytes)))
  } catch {
    return { ok: false, errors: ['Configuration link is damaged'] }
  }
}
