// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { useMemo, type ReactNode } from 'react'
import { NoData } from '../components/presentation.js'
import { readRow, type RowAccessor } from '../core/rows.js'
import type { ScatterDataset, ScatterPoint, StatisticalPath } from '../engine/controller/statistical-chart.js'
import { StatisticalChart } from './StatisticalChart.js'

export interface ScatterRowsAxis<Row> {
  value: RowAccessor<Row>
  label: string
  format?: (value: number) => string
  ticks?: readonly number[]
  min?: number
  max?: number
}

export interface ScatterRowsSeries<Row> {
  label: string
  color: string
  rows: readonly Row[]
  opacity?: number
  appearance?: (row: Row) => ScatterPoint['appearance']
  annotation?: (row: Row) => ScatterPoint['annotation']
  inspect?: boolean
  path?: Omit<StatisticalPath, 'label' | 'color' | 'vertices'>
  pathOnly?: boolean
}

export function ScatterRowsChart<Row>({
  x, y, series, title, references, height, legend, onSelect, tooltip,
}: {
  x: ScatterRowsAxis<Row>
  y: ScatterRowsAxis<Row>
  series: readonly ScatterRowsSeries<Row>[]
  title: string
  references?: ScatterDataset['references']
  height?: number
  legend?: boolean
  onSelect?: (row: Row) => void
  tooltip?: (row: Row) => ReactNode
}) {
  const { dataset, rowsById } = useMemo(() => {
    const rowsById = new Map<string, Row>()
    const paths: StatisticalPath[] = []
    const xDomain = [Infinity, -Infinity], yDomain = [Infinity, -Infinity]
    const include = (domain: number[], value: number) => {
      domain[0] = Math.min(domain[0]!, value)
      domain[1] = Math.max(domain[1]!, value)
    }
    const plotted = series.flatMap(({ rows, label, color, opacity, appearance, annotation, path, pathOnly, inspect }, index) => {
      const points = rows.flatMap((row, i) => {
        const xValue = readRow(row, x.value), yValue = readRow(row, y.value)
        if (typeof xValue !== 'number' || typeof yValue !== 'number' || !Number.isFinite(xValue) || !Number.isFinite(yValue)) return []
        const id = `${index}:${i}`
        rowsById.set(id, row)
        include(xDomain, xValue)
        include(yDomain, yValue)
        return [{ id, label: '', x: xValue, y: yValue, appearance: appearance?.(row), annotation: annotation?.(row), inspect }]
      })
      if (path && points.length > 1) paths.push({ label, color, vertices: points, ...path })
      return pathOnly ? [] : [{ label, color, opacity, points }]
    })
    for (const reference of references ?? []) if (Number.isFinite(reference.value)) include(reference.axis === 'x' ? xDomain : yDomain, reference.value)
    const axis = (values: number[], { label, min, max, format, ticks }: ScatterRowsAxis<Row>) => {
      const first = min ?? values[0]!, last = max ?? values[1]!
      const padding = first === last ? Math.max(Math.abs(first) * 0.02, 0.01) : 0
      return { label, unit: '', format, ticks, domain: [first - padding, last + padding] as const }
    }
    const dataset: ScatterDataset | null = rowsById.size ? {
      kind: 'scatter', x: axis(xDomain, x), y: axis(yDomain, y), series: plotted, paths, references,
    } : null
    return { dataset, rowsById }
  }, [references, series, x, y])

  if (!dataset) return <NoData />
  return <StatisticalChart dataset={dataset} title={title} height={height} legend={legend}
    onSelect={onSelect ? selection => {
      if (selection?.kind !== 'point') return
      const row = rowsById.get(selection.point.id)
      if (row !== undefined) onSelect(row)
    } : undefined}
    tooltip={tooltip ? selection => {
      if (selection?.kind !== 'point') return null
      const row = rowsById.get(selection.point.id)
      return row === undefined ? null : tooltip(row)
    } : undefined}
  />
}
