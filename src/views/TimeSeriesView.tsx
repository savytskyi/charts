// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// A resolved time-series configuration (core/resolve.ts) on the engine's elapsed-time comparison chart.
//
// Dashboard rules kept from the previous Recharts engine: lines break across missed periods (masked break rows from
// core/columns.ts), tooltips read as-of observations with their own dates (core/asof.ts), ticks are calendar-aligned
// (core/time.ts), and mixed units on one axis are drawn with a warning (the resolver adds it).

import { useMemo } from 'react'
import type { ComparisonSeries, ElapsedStyle, TimeAnnotations, TimeRegion } from '../engine/controller/line-chart.js'
import type { VisibleTimeRange } from '../engine/link.js'
import { asOfLines, asOfReading } from '../core/asof.js'
import { toLineColumns } from '../core/columns.js'
import type { ReferenceLineConfig } from '../core/config.js'
import { axisTick, formatValue } from '../core/format.js'
import type { ResolvedTimeseries } from '../core/resolve.js'
import { formatTimeLabel, formatTimeTick, timeTicks } from '../core/time.js'
import type { ChartEvent } from '../core/types.js'
import type { ChartSyncGroup } from '../sync.js'
import { ComparisonChart, type ComparisonSpec } from './ComparisonChart.js'
import { PRICE_DIRECTION } from '../core/theme.js'
import { withAlpha } from './datasets.js'

export interface TimeRegionSpec { start: number; end: number; label: string; color?: string }

export function TimeSeriesView({ resolved, references, zeroLine, events, regions, height = 320, sync, range, brush, priceDirection }: {
  resolved: ResolvedTimeseries
  references?: ReferenceLineConfig[]
  zeroLine?: boolean
  events?: ChartEvent[]
  regions?: TimeRegionSpec[]
  height?: number
  sync?: ChartSyncGroup | null
  range?: VisibleTimeRange | null
  brush?: boolean
  priceDirection?: boolean
}) {
  const spec = useMemo<ComparisonSpec>(() => {
    // One unit per axis side (the engine scales a side as one unit; mixed units already carry a warning).
    const sideUnit = new Map<string, string>()
    for (const s of resolved.series) if (!sideUnit.has(s.axis)) sideUnit.set(s.axis, s.unit)
    const series: ComparisonSeries[] = resolved.series.map(s => {
      const columns = toLineColumns(s.source)
      const base = {
        id: s.key, label: s.label, data: { time: columns.time, value: columns.value, present: columns.present },
        unit: sideUnit.get(s.axis) ?? s.unit, axis: s.axis, color: s.color, width: s.style === 'line' ? 1.75 : 1.25,
        dash: s.dashed ? [5, 4] : undefined, formatValue: (v: number) => formatValue(v, s.unit),
      }
      if (s.style === 'bar') return { ...base, kind: 'bar' as const, ...(s.stack ? { stack: s.stack } : {}) }
      if (s.style === 'area') return { ...base, kind: 'area' as const, baseline: 0, fill: withAlpha(s.color, 0.12) }
      return { ...base, kind: 'line' as const }
    })
    const annotations: TimeAnnotations = {
      horizontal: [
        ...(zeroLine ? [{ side: 'left' as const, value: 0, label: '0' }] : []),
        ...(references ?? []).map(r => ({ side: r.axis, value: r.value, label: r.label ?? formatValue(r.value, sideUnit.get(r.axis) ?? '') })),
      ],
      events: (events ?? []).map((e, i) => ({ id: `e${i}`, timeMs: BigInt(Math.round(e.time)), label: e.label, ...(e.detail ? { detail: e.detail } : {}) })),
    }
    const timeRegions: TimeRegion[] = (regions ?? []).map(r => ({
      startMs: BigInt(Math.round(r.start)), endMs: BigInt(Math.round(r.end)), label: r.label, fill: r.color ?? 'rgba(245, 185, 66, 0.10)',
    }))
    return {
      axis: 'time', series, regions: timeRegions, annotations,
      formatTime: (ms: number) => formatTimeLabel(ms, resolved.frequency, resolved.basis, resolved.timezone),
    }
  }, [resolved, references, zeroLine, events, regions])

  const style = useMemo<ElapsedStyle>(() => {
    const unitOf = (side: 'left' | 'right') => resolved.series.find(s => s.axis === side)?.unit ?? ''
    const series = resolved.series[0]
    const reference = references?.find(r => (r.axis ?? 'left') === series?.axis)?.value
    return {
      priceDirection: priceDirection ? { ...PRICE_DIRECTION, reference } : undefined,
      formatAxis: { left: v => axisTick(v, unitOf('left')), right: v => axisTick(v, unitOf('right')) },
      timeTicks: (start, end, width) => {
        const { ticks, unit } = timeTicks(start, end, resolved.basis, resolved.timezone, Math.max(2, Math.floor(width / 90)))
        return ticks.map(at => ({ at, label: formatTimeTick(at, unit, resolved.basis, resolved.timezone) }))
      },
      tooltip: (time: number) => asOfLines(asOfReading(time, resolved.aligned, resolved.series.map(s => ({
        key: s.key,
        label: s.label,
        unit: s.unit,
        source: s.source
      })),
        resolved.frequency, resolved.basis, resolved.timezone)),
    }
  }, [resolved, priceDirection, references])

  return <ComparisonChart spec={spec} style={style} height={height} sync={sync} range={range} brush={brush}
    ariaLabel={`Time series: ${resolved.series.map(s => s.label).join(', ')}`} />
}
