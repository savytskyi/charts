// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// React host for the engine's candlestick chart (engine/controller/chart-controller.ts). React mounts the canvases and
// owns discrete settings; the controller owns input, frames and the core (React is never in the per-frame path).
//
// Engine capabilities: candles / OHLC bars / range bars chosen by zoom level, level-of-detail aggregation for very
// long histories, volume histogram, linear/log/percent price scale, crosshair with OHLCV legend, wheel/drag/pinch zoom
// and pan, axis drag, double-click reset, event markers (contract rolls) at their bars, and link-group membership: the
// chart publishes its range and crosshair and follows its peers' (bars, not elapsed time, fill the plot).

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { MARKER_COLORS, OHLCV_THEME } from '../core/theme.js'
import type { OhlcvDataset } from '../core/types.js'
import type { PriceScale } from '../core/config.js'
import { formatTimeLabel } from '../core/time.js'
import { toOhlcvColumns } from '../engine/core/columns.js'
import { browserEnv, ChartController, type ChartSnapshot } from '../engine/controller/chart-controller.js'
import { mountHistoryBrush } from '../engine/controller/history-brush.js'
import { PriceMode } from '../engine/core/protocol.js'
import { CanvasRenderer } from '../engine/render/canvas-renderer.js'
import { canvasMeasure, FontGate } from '../engine/render/text.js'
import type { VisibleTimeRange } from '../engine/link.js'
import { createChartCore } from '../engine/wasm.js'
import { useSyncField, type ChartSyncGroup } from '../sync.js'

const MODE: Record<PriceScale, number> = { linear: PriceMode.LINEAR, log: PriceMode.LOG, percent: PriceMode.PERCENT }

const IDLE: ChartSnapshot = { ready: false, followLatest: true, fallback: 0, priceMode: 0, rangeAuto: true, fontStatus: 'pending', legendSummary: '' }
const noSubscribe = () => () => {}

/** Printable ASCII only (the canvas legend's font table); longer or non-ASCII names stay in the DOM heading. */
function asciiTitle(text: string): string {
  return text.replace(/[^\x20-\x7e]/g, '').slice(0, 32)
}

export function OhlcvChart({ data, priceScale = 'linear', height = 420, sync, legend, range, brush, onHover }: {
  data: OhlcvDataset
  priceScale?: PriceScale
  height?: number
  sync?: ChartSyncGroup | null
  /** Short ASCII legend title (e.g. 'CL1'); defaults to the dataset ID's product. */
  legend?: string
  /** Requested visible range (UTC ms), applied whenever its bounds change. */
  range?: VisibleTimeRange | null
  /** History navigator (start/end sliders) under the chart. */
  brush?: boolean
  /** Dataset row under the crosshair (local or following a linked chart), or null. */
  onHover?: (row: number | null) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const main = useRef<HTMLCanvasElement>(null)
  const overlay = useRef<HTMLCanvasElement>(null)
  const [controller, setController] = useState<ChartController | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [excluded, setExcluded] = useState(0)
  const [loaded, setLoaded] = useState(0)
  /** Bar times as loaded into the engine (bars without complete OHLC are not drawn and take no slot). */
  const barTimes = useRef<Float64Array>(new Float64Array())
  const sourceRows = useRef<ArrayLike<number>>([])
  const snapshot = useSyncExternalStore(controller ? controller.subscribe : noSubscribe, controller ? controller.getSnapshot : () => IDLE, () => IDLE)

  useEffect(() => {
    const el = host.current, m = main.current, o = overlay.current
    if (!el || !m || !o) return
    let disposed = false
    let ctl: ChartController | null = null
    let gate: FontGate | null = null
    createChartCore().then(core => {
      if (disposed) {
        core.free()
        return
      }
      try {
        ctl = new ChartController(el, core, new CanvasRenderer(m, o, OHLCV_THEME), browserEnv())
      } catch (e) {
        core.free()
        throw e
      }
      const c = ctl
      gate = new FontGate(document.fonts, canvasMeasure(), (metrics, status) => c.setTextMetrics(metrics, status))
      gate.start()
      setController(c)
    }).catch((e: unknown) => { if (!disposed) setError(e instanceof Error ? e.message : String(e)) })
    return () => {
      disposed = true
      gate?.dispose()
      ctl?.dispose()
      setController(null)
    }
  }, [])

  // Data, legend and roll markers; reloads replace the series in one batch.
  useEffect(() => {
    if (!controller) return
    try {
      const { columns, rows, excluded } = toOhlcvColumns(data)
      setExcluded(excluded)
      barTimes.current = Float64Array.from(columns.time, Number)
      controller.loadSeries(core => ({ changes: core.loadOhlcv(columns) }))
      const product = legend ?? asciiTitle(data.meta.id.split(':')[1] ?? data.meta.title)
      // Interval token: the ID's last segment (futures:CL:15m), else the frequency.
      const interval = data.meta.id.split(':')[2] ?? ({ daily: '1D', weekly: '1W', monthly: '1M' } as Record<string, string>)[data.meta.frequency] ?? ''
      controller.setLegendTitle(asciiTitle(product), asciiTitle(interval))
      const format = (ms: number) => formatTimeLabel(ms, data.meta.frequency, data.meta.timeBasis, data.meta.timezone)
      controller.setEvents(
        (data.events ?? []).map((e, i) => ({
          id: `e${i}`,
          timeMs: BigInt(Math.round(e.time)),
          label: e.label,
          ...(e.detail ? { detail: e.detail } : {})
        })),
        format,
        MARKER_COLORS
      )
      sourceRows.current = rows
      setError(null)
      setLoaded(n => n + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [controller, data, legend])

  useEffect(() => {
    if (!controller) return
    controller.onHover = onHover ? (index) => onHover(index == null ? null : sourceRows.current[index] ?? null) : null
  }, [controller, onHover])

  useEffect(() => {
    controller?.setPriceMode(MODE[priceScale] as 0 | 1 | 2)
  }, [controller, priceScale])

  const [r0, r1] = range ?? [NaN, NaN]
  useEffect(() => {
    // The initial (preset) range is not navigation: a group the chart joins later keeps or adopts ranges on its own.
    if (controller && loaded && Number.isFinite(r0) && Number.isFinite(r1) && r1 > r0) controller.setVisibleTimeRange([r0, r1], false)
  }, [controller, loaded, r0, r1])

  // Join after the data loads (membership needs the data's domain); rejoin when the data changes. In a 'sessions'
  // group the first candlestick chart provides the shared session axis; others follow the dates with their own spacing.
  const owner = useRef(`ohlcv-${Math.random().toString(36).slice(2)}`).current
  const axis = useSyncField(sync ?? null, 'axis', null)
  useEffect(() => {
    if (!controller || !loaded || !sync) return
    const times = barTimes.current
    const claimed = sync.claimAxis(owner, times)
    const own = claimed && claimed.owner === owner && claimed.matches(times) ? claimed : undefined
    if (claimed && claimed !== axis) return // the store update re-runs this effect with the new axis
    const fullDomain: VisibleTimeRange | undefined = times.length ? [times[0], times[times.length - 1]] : undefined
    controller.setTimeLink(sync, own, fullDomain)
    controller.onPlotLayout = own ? ({ plotW, width }) => sync.setInset(owner, width - plotW) : null
    const plotW = controller.view()?.plotW
    if (own && plotW) sync.setInset(owner, (host.current?.clientWidth ?? plotW) - plotW)
    return () => {
      controller.onPlotLayout = null
      controller.setTimeLink(undefined)
    }
  }, [controller, loaded, sync, axis, owner])
  useEffect(() => () => sync?.releaseAxis(owner), [sync, owner, data])

  const brushHost = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = host.current
    if (!controller || !loaded || !brush || !el || !brushHost.current) return
    const abort = new AbortController()
    // The first viewport can still be unsized. Reset to the loaded bars, excluding
    // incomplete rows that have no slot in the engine.
    const dates = Array.from(barTimes.current)
    if (dates.length < 2) return
    const fullRange = [dates[0], dates[dates.length - 1]] as const
    const viewport = {
      fullRange,
      view: () => ({ visibleTimeMs: controller.visibleTimeRange() ?? fullRange }),
      setVisibleTimeRange: (r: VisibleTimeRange) => controller.setVisibleTimeRange(r),
    }
    const sync = mountHistoryBrush(el, dates, viewport, abort.signal, brushHost.current)
    controller.onRangeChange = () => sync()
    return () => {
      abort.abort()
      controller.onRangeChange = null
    }
  }, [controller, loaded, brush, data])

  return <div className="oil-chart-engine space-y-1">
    <div ref={host} tabIndex={0} className="relative w-full overflow-hidden rounded-md outline-none focus-visible:ring-1 focus-visible:ring-accent"
      style={{ height, touchAction: 'none', userSelect: 'none', background: OHLCV_THEME.background, ['--marker-bg' as string]: MARKER_COLORS.background }}
      role="img" aria-label={`Candlestick chart: ${data.meta.title}. ${snapshot.legendSummary}`}>
      <canvas ref={main} className="pointer-events-none absolute left-0 top-0" />
      <canvas ref={overlay} className="pointer-events-none absolute left-0 top-0" />
      {error ? <p role="alert" className="absolute inset-x-0 top-1/3 text-center text-sm text-red-200">Chart engine error: {error}</p> : null}
    </div>
    <div ref={brushHost} />
    <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
      <button type="button" onClick={() => controller?.fitAll()}>Fit all</button>
      <button type="button" disabled={snapshot.followLatest} onClick={() => controller?.scrollToLatest()} className="disabled:opacity-40">Latest</button>
      <button type="button" disabled={snapshot.rangeAuto} onClick={() => controller?.setAuto()} className="disabled:opacity-40">Auto scale</button>
      <span>Scroll to zoom · drag to pan · drag the price axis to scale · double-click to reset</span>
      {snapshot.fallback === 1 ? <span className="text-amber">Log scale needs positive prices; showing linear.</span> : null}
      {snapshot.fallback === 2 ? <span className="text-amber">Percent scale has no valid reference bar; showing linear.</span> : null}
      {snapshot.fontStatus === 'fallback' ? <span>Chart font unavailable; labels use a fallback font.</span> : null}
      {excluded ? <span className="text-amber">{excluded} bars without a complete open/high/low/close are not drawn.</span> : null}
    </div>
  </div>
}
