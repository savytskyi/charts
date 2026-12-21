// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// A resolved category chart (seasonality slots, futures delivery months; core/resolve.ts) on the engine's
// category-axis comparison chart. Every key has equal width, including keys without observations.

import { useMemo } from 'react'
import type { CategoryComparisonSeries, ElapsedStyle } from '../engine/controller/line-chart.js'
import { toCategoryColumns } from '../core/columns.js'
import { axisTick, formatValue } from '../core/format.js'
import type { ResolvedCategory } from '../core/resolve.js'
import { ComparisonChart, type ComparisonSpec } from './ComparisonChart.js'

export function CategoryView({ resolved, height = 320 }: { resolved: ResolvedCategory; height?: number }) {
  const spec = useMemo<ComparisonSpec>(() => {
    const labels = new Map(resolved.categories.map(c => [c.key, c.label]))
    const series: CategoryComparisonSeries[] = resolved.lines.map(l => {
      const columns = toCategoryColumns(l.category, l.value)
      const base = {
        id: l.id, label: l.label, data: columns, unit: l.unit, axis: l.axis, color: l.color, width: l.width ?? 1.75,
        dash: l.dashed ? [5, 4] : undefined, visible: l.visible ?? true, formatValue: (v: number) => formatValue(v, l.unit),
        observations: l.detail?.map(d => (d ? { detail: d } : undefined)),
      }
      if (l.kind === 'band') {
        // A band row needs both finite bounds; a missing or non-finite bound masks the row.
        const lower = Float64Array.from(l.lower ?? [], v => (v != null && Number.isFinite(v) ? v : 0))
        const present = Uint8Array.from(l.value, (v, i) => {
          const lo = l.lower?.[i]
          return v != null && Number.isFinite(v) && lo != null && Number.isFinite(lo) ? 1 : 0
        })
        return { ...base, kind: 'band' as const, lower, fill: l.fill, data: { ...columns, present } }
      }
      return l.kind === 'bar' ? { ...base, kind: 'bar' as const } : { ...base, kind: 'line' as const }
    })
    return { axis: 'category', series, categories: resolved.categories.map(c => c.key), formatCategory: key => labels.get(key) ?? key }
  }, [resolved])
  const style = useMemo<ElapsedStyle>(() => {
    const unitOf = (side: 'left' | 'right') => resolved.lines.find(l => l.axis === side)?.unit ?? ''
    return { formatAxis: { left: v => axisTick(v, unitOf('left')), right: v => axisTick(v, unitOf('right')) } }
  }, [resolved])
  return <ComparisonChart spec={spec} style={style} height={height} ariaLabel={`${resolved.axisLabel} chart`} />
}
