// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Renders a ChartConfig with caller-supplied datasets, applies transforms and range, and picks
// the view. Time charts (time series, candlesticks) always belong to a link group: the surrounding
// <ChartSyncContext.Provider> group when there is one (shared range and crosshair across the page), otherwise a
// private group, so range presets, "Reset zoom" and the navigated state work the same either way.

import { useEffect, useMemo, useState } from 'react'
import type { ChartConfig, PriceScale } from '../core/config.js'
import {
  clampWindow, presetWindow, resolveCurve, resolveHeatmap, resolveHistogram, resolveOhlcv, resolveReturns, resolveScatter,
  resolveSeasonality, resolveTimeseries, type ResolvedTimeseries,
} from '../core/resolve.js'
import { rangePresets } from '../core/time.js'
import type { ChartDataset, DataQuality } from '../core/types.js'
import { ChartSyncGroup, useChartSyncGroup, useSyncField } from '../sync.js'
import { CategoryView } from '../views/CategoryView.js'
import { MatrixChart } from '../views/MatrixChart.js'
import { OhlcvChart } from '../views/OhlcvChart.js'
import { ReturnsTable } from '../views/ReturnsTable.js'
import { histogramDataset, scatterDataset } from '../views/datasets.js'
import { StatisticalChart } from '../views/StatisticalChart.js'
import { TimeSeriesView } from '../views/TimeSeriesView.js'
import { ChartRangeControl as SegmentedControl } from './presentation.js'
import { ChartFrame } from './ChartFrame.js'

const SUBTITLES: Partial<Record<ChartConfig['kind'], string>> = {
  ohlcv: 'Candlesticks · volume', heatmap: 'Year × month heatmap', seasonality: 'Seasonality', scatter: 'Scatter',
  histogram: 'Distribution', curve: 'Curve', returns: 'Monthly return statistics',
}

export function ConfiguredDatasetChart({ config, datasets, height = 360 }: { config: ChartConfig; datasets: ChartDataset[]; height?: number }) {
  const indexed = useMemo(() => new Map(datasets.map(dataset => [dataset.meta.id, dataset])), [datasets])
  return <DatasetChart config={config} datasets={indexed} height={height} />
}

function DatasetChart(props: PanelProps) {
  const { config } = props
  switch (config.kind) {
    case 'ohlcv': return <OhlcvPanel {...props} />
    case 'heatmap': return <HeatmapPanel {...props} />
    case 'seasonality': case 'curve': return <CategoryPanel {...props} />
    case 'scatter': case 'histogram': return <StatisticalPanel {...props} />
    case 'returns': return <ReturnsPanel {...props} />
    default: return <TimeseriesPanel {...props} />
  }
}

type PanelProps = { config: ChartConfig; datasets: ReadonlyMap<string, ChartDataset>; height: number }

function describe(datasets: ReadonlyMap<string, ChartDataset>): string {
  return [...datasets.values()].map(d => `${d.meta.source} · ${d.meta.frequency} · ${d.meta.unit}`).filter((v, i, all) => all.indexOf(v) === i).join(' | ')
}

/** The first dataset's quality statement (bar datasets carry one; series datasets may not). */
function qualityOf(datasets: ReadonlyMap<string, ChartDataset>): DataQuality | undefined {
  for (const d of datasets.values()) if (d.meta.quality) return d.meta.quality
  return undefined
}

function failure(config: ChartConfig, e: unknown, height: number) {
  return <ChartFrame title={config.title} status="error" error={e instanceof Error ? e.message : String(e)} height={height} />
}

/**
 * The page's link group, or a private one for a chart outside any group. Only an explicit group aligns its members
 * on a candlestick chart's session axis; a private group keeps calendar spacing (standalone charts unchanged).
 */
function useLinkGroup(): ChartSyncGroup {
  const shared = useChartSyncGroup()
  const [own] = useState(() => new ChartSyncGroup({ spacing: 'calendar' }))
  return shared ?? own
}

/** `value` once it has been stable for `ms` (rebasing follows navigation without remounting on every frame). */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return settled
}

/** Range presets and "Reset zoom" driving a link group. */
function RangeToolbar({ group, domain, presets, preset, onPreset }: {
  group: ChartSyncGroup; domain: [number, number] | null; presets: string[]; preset: string; onPreset: (value: string) => void
}) {
  const navigated = useSyncField(group, 'navigated', false)
  const choose = (value: string) => {
    onPreset(value)
    if (domain) group.applyPreset(presetWindow(domain, value))
  }
  return <>
    {navigated ? <button
      type="button"
      onClick={() => choose(preset)}
      className="rounded-md border border-edge px-2 py-1 text-xs text-muted hover:text-white"
    >Reset zoom</button> : null}
    <SegmentedControl label="Chart time range" value={navigated ? '' : preset} onChange={choose}
      options={presets.map(value => ({ value, label: value === 'MAX' ? 'All' : value }))} />
  </>
}

function TimeseriesPanel({ config, datasets, height }: PanelProps) {
  const group = useLinkGroup()
  const [range, setRange] = useState(config.range)
  // Window-independent resolution first (domain, presets); rebasing needs the window start, resolved below.
  const base = useMemo(() => {
    try {
      return { ok: resolveTimeseries(config, datasets, null) }
    } catch (e) {
      return { error: e }
    }
  }, [config, datasets])
  const resolvedBase: ResolvedTimeseries | null = 'ok' in base ? base.ok ?? null : null
  const domain = resolvedBase?.domain ?? null
  const preset = resolvedBase && !resolvedBase.presets.includes(range) ? 'MAX' : range
  const shared = useSyncField(group, 'window', null)
  const settled = useSettled(shared, 250)
  const presetRange = domain ? presetWindow(domain, preset) : null
  const [p0, p1] = presetRange ?? [NaN, NaN]
  const initial = useMemo<[number, number] | null>(() => (Number.isFinite(p0) ? [p0, p1] : null), [p0, p1])
  const rebased = config.series.some(s => s.transform === 'rebase_100')
  // Rebased series restart at 100 where the visible window begins: the window once navigation settles, else the preset.
  const window = domain ? (settled ? clampWindow([settled[0], settled[1]], domain) : null) ?? initial : null
  const rebaseStart = rebased && window ? window[0] : null
  const resolved = useMemo(() => (rebaseStart != null && resolvedBase ? resolveTimeseries(config, datasets, rebaseStart) : resolvedBase),
    [config, datasets, rebaseStart, resolvedBase])

  if ('error' in base || !resolved) return failure(config, 'error' in base ? base.error : 'Nothing to draw', height)
  const empty = !resolved.series.some(s => s.source.value.some(v => v != null))
  return <ChartFrame title={config.title} subtitle={describe(datasets)} status="ready" empty={empty} emptyLabel="No observations." height={height}
    notes={[...resolved.warnings, ...resolved.notes, ...(rebased ? ['Rebased series restart at 100 where the visible window begins.'] : [])]}
    quality={qualityOf(datasets)}
    toolbar={<RangeToolbar group={group} domain={domain} presets={resolved.presets} preset={preset} onPreset={setRange} />}>
    <TimeSeriesView resolved={resolved} references={config.references} zeroLine={config.zeroLine} height={height} sync={group}
      range={initial} brush={config.brush} />
  </ChartFrame>
}

function OhlcvPanel({ config, datasets, height }: PanelProps) {
  const group = useLinkGroup()
  const [scale, setScale] = useState<PriceScale>(config.priceScale ?? 'linear')
  const [range, setRange] = useState(config.range)
  const data = useMemo(() => {
    try {
      return { ok: resolveOhlcv(config, datasets) }
    } catch (e) {
      return { error: e }
    }
  }, [config, datasets])
  if ('error' in data) return failure(config, data.error, height)
  const bars = data.ok
  const domain: [number, number] | null = bars.time.length ? [bars.time[0], bars.time[bars.time.length - 1]] : null
  const presets = rangePresets(bars.meta.frequency)
  const preset = presets.includes(range) ? range : 'MAX'
  const initial = domain ? presetWindow(domain, preset) : null
  return <ChartFrame
    title={config.title}
    subtitle={describe(datasets)}
    status="ready"
    empty={!bars.time.length}
    height={height}
    notes={[
      ...(bars.meta.notes ?? []),
      ...(bars.events?.length ? [`${bars.events.length} contract rolls, marked on the time axis (select a marker for details).`] : [])
    ]}
    quality={bars.meta.quality}
    toolbar={<>
      <RangeToolbar group={group} domain={domain} presets={presets} preset={preset} onPreset={setRange} />
      <SegmentedControl<PriceScale> label="Price scale" value={scale} onChange={setScale}
        options={[{ value: 'linear', label: 'Linear' }, { value: 'log', label: 'Log' }, { value: 'percent', label: '%' }]} />
    </>}
  >
    <OhlcvChart data={bars} priceScale={scale} height={height} sync={group} range={initial} brush={config.brush} />
  </ChartFrame>
}

function HeatmapPanel({ config, datasets, height }: PanelProps) {
  const matrix = useMemo(() => {
    try {
      return { ok: resolveHeatmap(config, datasets) }
    } catch (e) {
      return { error: e }
    }
  }, [config, datasets])
  if ('error' in matrix) return failure(config, matrix.error, height)
  const m = matrix.ok
  const scale = config.matrix?.scale === 'diverging' ? {
    kind: 'diverging' as const,
    center: 0
  } : config.matrix?.scale === 'sequential' ? { kind: 'sequential' as const } : undefined
  return <ChartFrame
    title={config.title}
    subtitle={`${describe(datasets)} · ${config.matrix?.aggregate === 'last' ? 'last observation' : 'average'} per month`}
    status="ready"
    empty={!m.rows.length}
    notes={m.meta.notes}
    quality={qualityOf(datasets)}
  >
    <MatrixChart data={m} scale={scale} title={config.title} height={Math.max(220, Math.min(height, 28 * m.rows.length + 60))} />
  </ChartFrame>
}

function CategoryPanel({ config, datasets, height }: PanelProps) {
  const resolved = useMemo(() => {
    try {
      return { ok: config.kind === 'curve' ? resolveCurve(config, datasets) : resolveSeasonality(config, datasets) }
    } catch (e) {
      return { error: e }
    }
  }, [config, datasets])
  if ('error' in resolved) return failure(config, resolved.error, height)
  const r = resolved.ok
  return <ChartFrame
    title={config.title}
    subtitle={`${describe(datasets)} · by ${r.axisLabel}`}
    status="ready"
    empty={!r.lines.some(line => line.value.some(value => value != null))}
    height={height}
    notes={[...r.warnings, ...r.notes]}
    quality={qualityOf(datasets)}
  >
    <CategoryView resolved={r} height={height} />
  </ChartFrame>
}

function StatisticalPanel({ config, datasets, height }: PanelProps) {
  const resolved = useMemo(() => {
    try {
      if (config.kind === 'scatter') {
        const r = resolveScatter(config, datasets)
        return { ok: { dataset: scatterDataset(r), notes: [...r.warnings, ...r.notes], empty: !r.pairs.length } }
      }
      const r = resolveHistogram(config, datasets)
      return { ok: { dataset: histogramDataset(r), notes: r.notes, empty: !r.n } }
    } catch (e) { return { error: e } }
  }, [config, datasets])
  if ('error' in resolved) return failure(config, resolved.error, height)
  const { dataset, notes, empty } = resolved.ok
  return <ChartFrame
    title={config.title}
    subtitle={describe(datasets)}
    status="ready"
    empty={empty}
    height={height}
    notes={notes}
    quality={qualityOf(datasets)}
  >
    <StatisticalChart dataset={dataset} title={config.title} height={height} />
  </ChartFrame>
}

function ReturnsPanel({ config, datasets, height }: PanelProps) {
  const resolved = useMemo(() => {
    try {
      return { ok: resolveReturns(config, datasets) }
    } catch (e) {
      return { error: e }
    }
  }, [config, datasets])
  if ('error' in resolved) return failure(config, resolved.error, height)
  const r = resolved.ok
  return <ChartFrame
    title={config.title}
    subtitle={`${describe(datasets)} · monthly % returns`}
    status="ready"
    empty={!r.result.months.some(m => m.historical.sampleSize)}
    height={height}
    notes={[...r.warnings, ...r.notes]}
    quality={qualityOf(datasets)}
  >
    <CategoryView resolved={r.chart} height={height} />
    <ReturnsTable result={r.result} />
  </ChartFrame>
}
