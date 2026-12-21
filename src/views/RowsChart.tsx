// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { useMemo, type ReactNode } from 'react'
import { NoData } from '../components/presentation.js'
import { axisTick, formatValue } from '../core/format.js'
import { intradayTimeTicks, timeTicks } from '../core/time.js'
import { prepareChartRows, readRowValue, type RowAccessor, type RowAxis, type RowValue } from '../core/rows.js'
export type { RowAxis } from '../core/rows.js'
import type { AnnotationStyle, BarAppearance, ComparisonSeries, ElapsedStyle, PointAppearance, TimeAnnotations, TimeRegion } from '../engine/controller/line-chart.js'
import { niceTicks } from '../engine/render/ticks.js'
import type { ChartSyncGroup } from '../sync.js'
import { ComparisonChart, type ComparisonSpec } from './ComparisonChart.js'

export type RowSeries<Row> = {
  id: string
  label: string
  value: RowAccessor<Row>
  axis?: 'left' | 'right'
  color?: string
  kind?: 'line' | 'area' | 'bar' | 'scatter'
  stack?: string
  baseline?: number
  dash?: readonly number[]
  width?: number
  fill?: string
  fillOpacity?: number
  opacity?: number
  maxBarWidth?: number
  interpolation?: ComparisonSeries['interpolation']
  dots?: boolean | PointAppearance | ((row: Row, index: number) => PointAppearance | undefined)
  bars?: (row: Row, index: number) => BarAppearance
  barRadius?: ComparisonSeries['barRadius']
  pointsOnly?: boolean
  splitMissing?: boolean
  visible?: boolean
  legend?: boolean
  endLabel?: string
}

type AxisBound = number | 'auto' | 'dataMin' | 'dataMax' | ((extent: number) => number)

export function parseChartDash(dash: string | undefined) {
  return dash?.trim().split(/[ ,]+/).filter(Boolean).map(Number)
}

function domainBounds<Row>(
  rows: ReturnType<typeof prepareChartRows<Row>>, series: readonly RowSeries<Row>[], domain: RowsChartProps<Row>['domain'],
) {
  const resolved: ElapsedStyle['fixedAxis'] = {}
  for (const side of ['left', 'right'] as const) {
    const bounds = domain?.[side]
    if (!bounds || bounds.every(bound => bound === 'auto' || bound === 'dataMin' || bound === 'dataMax')) continue
    let min = Infinity, max = -Infinity
    for (const item of series) {
      if ((item.axis ?? 'left') !== side) continue
      for (const { row } of rows) {
        const value = readRowValue(row, item.value)
        if (value === null) continue
        min = Math.min(min, Array.isArray(value) ? value[0] : value)
        max = Math.max(max, Array.isArray(value) ? value[1] : value)
      }
    }
    const [low, high] = bounds.map((bound, i) => {
      const edge = i === 0 ? min : max
      if (typeof bound === 'function') return bound(edge)
      if (typeof bound === 'number') return bound
      if (bound === 'auto') return edge
      return bound === 'dataMin' ? min : max
    }) as [number, number]
    if (Number.isFinite(low) && Number.isFinite(high) && low < high) resolved[side] = [low, high]
  }
  return resolved
}

interface RowTooltipValue<Row> { series: RowSeries<Row>; value: RowValue }

export function rowTooltipEntries<Row>(row: Row, entries: readonly RowTooltipValue<Row>[]) {
  return entries.flatMap(({ series, value }) => value === null ? [] : [{
    dataKey: series.id, name: series.label, value, color: series.color, payload: row,
  }])
}

export function ChartRowTooltip<Row>({ row, label, entries, format, formatLabel }: {
  row: Row
  label: string | number
  entries: readonly RowTooltipValue<Row>[]
  format?: (value: number | [number, number], name: string, entry: ReturnType<typeof rowTooltipEntries<Row>>[number]) => ReactNode | readonly [ReactNode, ReactNode]
  formatLabel?: (label: string | number, entries: ReturnType<typeof rowTooltipEntries<Row>>) => ReactNode
}) {
  const payload = rowTooltipEntries(row, entries)
  if (!payload.length) return null
  return <div className="rounded-lg border border-edge bg-panel p-2 text-[11px] text-foreground shadow-lg">
    <p className="mb-1 text-subtle">{formatLabel?.(label, payload) ?? label}</p>
    {payload.map(item => {
      const formatted = format?.(item.value, item.name, item)
      const [value, name] = Array.isArray(formatted) ? formatted : [formatted ?? String(item.value), item.name]
      return <div key={item.dataKey} className="flex items-center justify-between gap-4">
        <span style={{ color: item.color }}>{name}</span><span className="font-mono">{value}</span>
      </div>
    })}
  </div>
}

export interface RowsChartProps<Row> {
  rows: readonly Row[]
  x: RowAxis<Row>
  series: readonly RowSeries<Row>[]
  units?: { left?: string; right?: string }
  formatAxis?: ElapsedStyle['formatAxis']
  fixedAxis?: ElapsedStyle['fixedAxis']
  domain?: Partial<Record<'left' | 'right', readonly [AxisBound, AxisBound]>>
  axisLabels?: ElapsedStyle['axisLabels']
  yTicks?: Partial<Record<'left' | 'right', readonly number[]>>
  references?: TimeAnnotations['horizontal']
  annotations?: TimeAnnotations
  regions?: TimeRegion[]
  vertical?: readonly (AnnotationStyle & { at: string | number | undefined; label: string })[]
  points?: readonly (PointAppearance & { at: string | number | undefined; value: number; side?: 'left' | 'right'; label: string })[]
  shading?: readonly { from: string | number | undefined; to: string | number | undefined; label?: string; fill: string; opacity?: number }[]
  height?: number | string
  brush?: boolean
  legend?: boolean
  hideXTicks?: boolean
  axisControls?: boolean
  horizontalBars?: boolean
  mapLinkedCrosshair?: ElapsedStyle['mapLinkedCrosshair']
  ariaLabel?: string
  sync?: ChartSyncGroup
  onSelect?: (row: Row, index: number, series?: string) => void
  onDragRange?: (first: Row, last: Row) => void
  tooltip?: (row: Row, label: string | number, values: readonly RowTooltipValue<Row>[]) => ReactNode
}

export function RowsChart<Row>({
  rows, x, series, units, formatAxis, fixedAxis, domain, axisLabels, yTicks, references, annotations, regions, vertical, points, shading, height, brush, legend, hideXTicks, axisControls, horizontalBars, mapLinkedCrosshair, ariaLabel, sync, onSelect, onDragRange, tooltip,
}: RowsChartProps<Row>) {
  const prepared = useMemo(() => prepareChartRows(rows, x), [rows, x])
  const lookup = useMemo(() => new Map(prepared.map(row => [row.coordinate, row])), [prepared])
  const left = units?.left ?? ''
  const right = units?.right ?? left
  const spec = useMemo<ComparisonSpec | null>(() => {
    if (!prepared.length || !series.length) return null
    const slots = x.kind === 'category' ? new Map(prepared.map(item => [String(item.label), item.coordinate])) : undefined
    const toCoordinate = (value: string | number | undefined) => {
      if (value === undefined) return
      if (slots) return slots.get(String(value))
      const coordinate = x.kind === 'time' ? typeof value === 'number' ? value : Date.parse(value)
        : Math.round(Number(value) * 10 ** (x.kind === 'numeric' ? x.precision ?? 4 : 0))
      return Number.isSafeInteger(coordinate) ? coordinate : undefined
    }
    const marks: TimeAnnotations = {
      ...annotations,
      horizontal: [...(annotations?.horizontal ?? []), ...(references ?? [])],
      vertical: [...(annotations?.vertical ?? []), ...(vertical ?? []).flatMap(mark => {
        const coordinate = toCoordinate(mark.at)
        return coordinate === undefined ? [] : [{ ...mark, timeMs: BigInt(coordinate) }]
      })],
      points: [...(annotations?.points ?? []), ...(points ?? []).flatMap(mark => {
        const coordinate = toCoordinate(mark.at)
        return coordinate === undefined || !Number.isFinite(mark.value) ? [] : [{ ...mark, timeMs: BigInt(coordinate) }]
      })],
    }
    const chartRegions: TimeRegion[] = [...(regions ?? []), ...(shading ?? []).flatMap(region => {
      const start = toCoordinate(region.from), end = toCoordinate(region.to)
      return start === undefined || end === undefined || start >= end ? [] : [{
        ...region, label: region.label ?? '', startMs: BigInt(start), endMs: BigInt(end),
      }]
    })]
    const areaStacks = new Map<string, { positive: Float64Array; negative: Float64Array }>()
    const columns = series.map(s => {
      const values = prepared.map(item => readRowValue(item.row, s.value))
      const value = Float64Array.from(values, v => Array.isArray(v) ? v[1] : v ?? 0)
      const present = Uint8Array.from(values, v => Number(v !== null))
      const unit = s.axis === 'right' ? right : left
      const base = {
        ...s, unit, data: { value, present },
        formatValue: (v: number) => formatValue(v, unit),
        bars: s.bars && prepared.map(item => s.bars!(item.row, item.index)),
        observations: s.dots || s.kind === 'scatter' ? prepared.map(item => ({
          marker: typeof s.dots === 'function' ? s.dots(item.row, item.index) : typeof s.dots === 'object' ? s.dots : 'filled' as const,
        })) : undefined,
      }
      if (s.kind === 'bar') return { ...base, kind: 'bar' as const,
        lower: values.some(Array.isArray) ? Float64Array.from(values, v => Array.isArray(v) ? v[0] : 0) : undefined }

      if (s.kind === 'area') {
        const fill = s.fill ?? s.color ?? '#4cc9f0'
        base.fillOpacity = s.fillOpacity ?? 0.18
        if (s.stack) {
          const key = `${s.axis ?? 'left'}:${s.stack}`
          let stack = areaStacks.get(key)
          if (!stack) {
            stack = { positive: new Float64Array(prepared.length), negative: new Float64Array(prepared.length) }
            areaStacks.set(key, stack)
          }
          const lower = new Float64Array(prepared.length)
          for (let i = 0; i < value.length; i++) {
            if (!present[i]) continue
            const current = value[i]!
            const total = current < 0 ? stack.negative : stack.positive
            const base = total[i]!
            const end = base + current
            lower[i] = Math.min(base, end)
            value[i] = Math.max(base, end)
            total[i] = end
          }
          return { ...base, kind: 'band' as const, lower, fill }
        }
        if (values.some(Array.isArray)) {
          return { ...base, kind: 'band' as const, lower: Float64Array.from(values, v => Array.isArray(v) ? v[0] : 0), fill }
        }
        return { ...base, kind: 'area' as const, fill }
      }
      return { ...base, kind: 'line' as const, pointsOnly: s.pointsOnly || s.kind === 'scatter' }
    })
    if (x.kind === 'category') {
      const categories = prepared.map(({ coordinate }) => String(coordinate))
      const formatCategory = (key: string) => {
        const label = prepared[Number(key)]!.label
        return x.tick?.(String(label)) ?? String(label)
      }
      return { axis: 'category', categories, formatCategory, annotations: marks, regions: chartRegions,
        series: columns.map(s => ({ ...s, data: { ...s.data, category: categories } })) }
    }
    const coordinates = BigInt64Array.from(prepared, item => BigInt(item.coordinate))
    if (x.kind === 'numeric') {
      const formatX = (tick: number) => {
        const value = tick / 10 ** (x.precision ?? 4)
        return x.tick?.(value) ?? axisTick(value, '')
      }
      return { axis: 'numeric', formatX, annotations: marks, regions: chartRegions,
        series: columns.map(s => ({ ...s, data: { ...s.data, x: coordinates } })) }
    }
    return { axis: 'time', formatTime: tick => x.tick?.(tick) ?? new Date(tick).toISOString().slice(0, 10), annotations: marks, regions: chartRegions,
      series: columns.map(s => ({ ...s, data: { ...s.data, time: coordinates } })) }
  }, [annotations, left, points, prepared, references, regions, right, series, shading, vertical, x])

  const style = useMemo<ElapsedStyle>(() => ({
    fixedAxis: { ...domainBounds(prepared, series, domain), ...fixedAxis },
    axisLabels,
    axisTicks: yTicks,
    hideXTicks,
    horizontalBars,
    mapLinkedCrosshair: mapLinkedCrosshair && x.kind === 'numeric'
      ? value => {
        const scale = 10 ** (x.precision ?? 4)
        const mapped = mapLinkedCrosshair(value / scale)
        return mapped === null ? null : Math.round(mapped * scale)
      } : mapLinkedCrosshair,
    xDomain: x.kind === 'category' || !x.domain ? undefined
      : [x.domain[0] * (x.kind === 'numeric' ? 10 ** (x.precision ?? 4) : 1), x.domain[1] * (x.kind === 'numeric' ? 10 ** (x.precision ?? 4) : 1)],
    formatAxis: { left: v => axisTick(v, left), right: v => axisTick(v, right), ...formatAxis },
    xTicks: x.kind === 'category' && !x.ticks ? undefined : (start, end, width) => {
      if (x.kind === 'category') {
        const requested = new Set(x.ticks?.map(String))
        return prepared.filter(item => requested.has(String(item.label))).map(item => ({
          at: item.coordinate, label: x.tick?.(String(item.label)) ?? String(item.label),
        }))
      }
      if (x.kind === 'time' && x.timeZone && !x.ticks) return intradayTimeTicks(start, end, width, x.timeZone)
      const count = Math.max(2, Math.floor(width / 90))
      const scale = x.kind === 'numeric' ? 10 ** (x.precision ?? 4) : 1
      const ticks = x.ticks?.map(value => value * scale) ?? (x.kind === 'time'
        ? timeTicks(start, end, 'instant', 'UTC', count).ticks : niceTicks(start, end, count))
      return ticks.map(at => ({ at, label: spec?.axis === 'time' ? spec.formatTime!(at) : spec?.axis === 'numeric' ? spec.formatX(at) : String(at) }))
    },
    onDragRange: onDragRange ? ([start, end]) => {
      const first = lookup.get(start), last = lookup.get(end)
      if (first && last) onDragRange(first.row, last.row)
    } : undefined,
    onSelect: onSelect ? (coordinate, seriesId) => {
      const item = lookup.get(coordinate)
      if (item) onSelect(item.row, item.index, seriesId)
    } : undefined,
  }), [axisLabels, domain, fixedAxis, formatAxis, hideXTicks, horizontalBars, left, lookup, mapLinkedCrosshair, onDragRange, onSelect, prepared, right, series, spec, x, yTicks])

  if (!spec) return <NoData />
  return <ComparisonChart spec={spec} style={style} height={height} legendVisible={legend} axisControls={axisControls} brush={brush} ariaLabel={ariaLabel} sync={sync}
    tooltip={tooltip ? (coordinate, _, hidden) => {
      const item = coordinate === null ? undefined : lookup.get(coordinate)
      if (!item) return null
      return tooltip(item.row, item.label, series.filter(s => !hidden.has(s.id)).map(s => ({ series: s, value: readRowValue(item.row, s.value) })))
    } : undefined}
  />
}
