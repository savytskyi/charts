// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// React host for the engine's comparison chart (engine/controller/line-chart.ts): lines, areas, range bands and
// grouped or stacked bars on an elapsed-time, numeric or category axis, with left/right axes, shaded regions,
// annotations, event markers, LOD for long histories, linked range and crosshair, and an optional history navigator.
// React owns the legend and settings; the engine owns input and drawing.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  mountCategoryComparison, mountLineComparison, mountNumericComparison,
  type CategoryComparisonSeries, type ComparisonSeries, type ElapsedStyle, type NumericComparisonSeries,
  type ManualComparisonViewport, type ReferenceBaselines, type TimeAnnotations, type TimeRegion,
} from '../engine/controller/line-chart.js'
import { mountHistoryBrush } from '../engine/controller/history-brush.js'
import type { VisibleTimeRange } from '../engine/link.js'
import { axisTick } from '../core/format.js'
import { COMPARISON_THEME, MARKER_COLORS } from '../core/theme.js'
import { useSyncField, type ChartSyncGroup } from '../sync.js'
import { useEngine } from './useEngine.js'

export type ComparisonSpec = { regions?: TimeRegion[]; annotations?: TimeAnnotations } & (
  | { axis: 'time'; series: ComparisonSeries[]; formatTime?: (ms: number) => string }
  | { axis: 'numeric'; series: NumericComparisonSeries[]; formatX: (x: number) => string }
  | { axis: 'category'; series: CategoryComparisonSeries[]; categories: string[]; formatCategory?: (key: string) => string }
)

export interface LegendEntry { id: string; label: string; color: string; kind?: string; dashed?: boolean; visible?: boolean }

type Handle = {
  resetView(): void
  dispose(): void
  setVisible(id: string, visible: boolean): void
  setVisibleTimeRange?(range: VisibleTimeRange): void
  setTimeLink?(group?: ChartSyncGroup): void
  visibleRange(): VisibleTimeRange
  setVisibleRange(range: VisibleTimeRange): void
}

export function ComparisonChart({ spec, style, references, height = 320, sync, range, brush, ariaLabel, legendVisible = true, axisControls = false, tooltip }: {
  spec: ComparisonSpec
  style?: ElapsedStyle
  references?: ReferenceBaselines
  height?: number | string
  /** Time axis only: link group (shared range and crosshair). */
  sync?: ChartSyncGroup | null
  /** Time axis only: initial visible range of each mount (later changes go through the link group). */
  range?: VisibleTimeRange | null
  /** History navigator under the plot. */
  brush?: boolean
  ariaLabel?: string
  legendVisible?: boolean
  axisControls?: boolean
  tooltip?: (row: number | null, coordinate: number, hidden: ReadonlySet<string>) => ReactNode
}) {
  const manualViewport = useRef<ManualComparisonViewport>({})
  const host = useRef<HTMLDivElement>(null)
  const brushSync = useRef<(() => void) | null>(null)
  // A 'sessions' group with a candlestick chart: draw on its session axis and end where its plot ends.
  const groupAxis = useSyncField(sync ?? null, 'axis', null)
  const groupInset = useSyncField(sync ?? null, 'inset', 0)
  const sessionAxis = spec.axis === 'time' ? groupAxis : null
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(spec.series.filter(s => s.visible === false).map(s => s.id)))
  const hasTooltip = Boolean(tooltip)
  const [tip, setTip] = useState<{ element: HTMLElement; row: number | null; coordinate: number } | null>(null)
  const { chart, error } = useEngine<Handle>(host, async (el, signal) => {
    // Compact axis numbers by default; units are in the legend and tooltip.
    const full: ElapsedStyle = { theme: COMPARISON_THEME, markerColors: MARKER_COLORS, yTicks: true,
      formatAxis: { left: v => axisTick(v, ''), right: v => axisTick(v, '') }, ...style,
      ...(sessionAxis ? { sessionAxis } : {}),
      ...(axisControls ? { manualViewport: manualViewport.current } : {}),
      renderTooltip: hasTooltip ? (element, coordinate, row) => {
        if (coordinate === null) return
        setTip(previous => previous?.element === element && previous.row === row && previous.coordinate === coordinate
          ? previous : { element, row, coordinate })
      } : undefined,
      // The navigator follows every range change (local input, presets, linked charts).
      onRange: r => {
        style?.onRange?.(r)
        brushSync.current?.()
      } }
    const series = spec.series.map(s => ({ ...s, visible: !hidden.has(s.id) }))
    const mounted: Handle = spec.axis === 'time'
      ? await mountLineComparison(el, series as ComparisonSeries[], spec.formatTime, references, spec.regions, spec.annotations, full)
      : spec.axis === 'numeric'
        ? await mountNumericComparison(el, series as NumericComparisonSeries[], spec.formatX, references, full, spec.annotations, spec.regions)
        : await mountCategoryComparison(
          el,
          series as CategoryComparisonSeries[],
          {
            categories: spec.categories,
            formatCategory: spec.formatCategory
          },
          references,
          full,
          spec.annotations,
          spec.regions
        )
    if (brush && !signal.aborted) {
      const plot = el.firstElementChild as HTMLElement | null
      const dates = spec.axis === 'category' ? spec.categories.map((_, slot) => slot)
        : [...new Set(spec.series.flatMap(s => Array.from('time' in s.data ? s.data.time : s.data.x, Number)))].sort((a, b) => a - b)
      const format = spec.axis === 'category' ? (slot: number) => {
        const key = spec.categories[slot]!
        return spec.formatCategory?.(key) ?? key
      } : spec.axis === 'numeric' ? spec.formatX : spec.formatTime
      if (plot) {
        brushSync.current = mountHistoryBrush(plot, dates, {
          view: () => ({ visibleTimeMs: mounted.visibleRange() }),
          setVisibleTimeRange: mounted.setVisibleRange,
        }, signal, el, format)
        signal.addEventListener('abort', () => {
          brushSync.current = null
        }, { once: true })
      }
    }
    return mounted
    // Remount only when the data or presentation changes (visibility is applied in place below).
  }, [spec, style, references, brush, sessionAxis, hasTooltip, axisControls])

  useEffect(() => {
    if (!chart) return
    for (const s of spec.series) chart.setVisible(s.id, !hidden.has(s.id))
  }, [chart, hidden, spec])

  // The requested range sets the initial view of each mount; afterwards the link group (presets, navigation, peers)
  // owns the range. A remount (new data) rejoins the group, which re-applies the shared range over this one.
  const initial = useRef(range)
  initial.current = range
  useEffect(() => {
    const r = initial.current
    if (chart?.setVisibleTimeRange && r && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[1] > r[0]) chart.setVisibleTimeRange(r)
  }, [chart])
  useEffect(() => {
    if (!chart?.setTimeLink || !sync) return
    chart.setTimeLink(sync)
    return () => chart.setTimeLink?.(undefined)
  }, [chart, sync])

  const legend: LegendEntry[] = spec.series.filter(s => s.legend !== false).map(s => ({
    id: s.id, label: s.label, color: s.kind === 'area' || s.kind === 'band' ? (s.fill ?? s.color ?? '#4cc9f0') : (s.color ?? '#4cc9f0'),
    kind: s.kind, dashed: Boolean(s.dash?.length),
  }))
  return <div className="oil-chart-engine space-y-1"
    style={typeof height === 'string' ? { height, display: 'flex', flexDirection: 'column' } : undefined}>
    {legendVisible && (legend.length > 1 || legend[0]?.label) ? <Legend entries={legend} hidden={hidden} directional={Boolean(spec.axis === 'time' && spec.series.length === 1 && style?.priceDirection)} onToggle={id => setHidden(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })} /> : null}
    {axisControls && <button type="button" className="rounded border border-edge px-2 py-1 text-xs"
      disabled={!chart} onClick={() => chart?.resetView()}>Reset View</button>}
    <div ref={host} aria-label={ariaLabel} style={{ height: typeof height === 'number' ? height : undefined, flex: typeof height === 'string' ? '1 1 0%' : undefined, paddingRight: sessionAxis ? groupInset : undefined }} className="relative w-full"
      data-spacing={sessionAxis ? 'sessions' : 'calendar'} />
    {chart && tip?.element.isConnected && tooltip ? createPortal(tooltip(tip.row, tip.coordinate, hidden), tip.element) : null}
    {error ? <p role="alert" className="text-xs text-red-200">Chart engine error: {error}</p> : null}
  </div>
}

export function Legend({ entries, hidden, directional, onToggle }: { entries: LegendEntry[]; hidden: Set<string>; directional?: boolean; onToggle: (id: string) => void }) {
  return <div role="group" aria-label="Visible series" className="flex flex-wrap gap-x-2 gap-y-1 text-[11px]">
    {entries.map(e => <label key={e.id} className="inline-flex cursor-pointer items-center gap-1.5 rounded-panel px-1 py-0.5 text-subtle hover:bg-hover">
      <input type="checkbox" className="h-3 w-3" checked={!hidden.has(e.id)} onChange={() => onToggle(e.id)} />
      {!directional && <span aria-hidden="true" className="inline-block" style={e.kind === 'area' || e.kind === 'band' || e.kind === 'bar'
        ? { width: 10, height: 6, background: e.color, borderRadius: 1 }
        : { width: 14, borderTop: `2px ${e.dashed ? 'dashed' : 'solid'} ${e.color}` }} />}
      {e.label}
    </label>)}
  </div>
}
