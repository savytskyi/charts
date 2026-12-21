// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// React host for the engine's matrix heatmap (engine/controller/matrix-heatmap.ts): category or numeric axes,
// sequential or diverging color scales with a neutral band, provisional and missing cells, an optional price
// overlay, wheel zoom, drag pan, keyboard inspection and selection.

import { useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { mountMatrixHeatmap, type MatrixColorScale, type MatrixDataset as EngineMatrix, type MatrixOptions, type MatrixSelection } from '../engine/controller/matrix-heatmap.js'
import { axisTick } from '../core/format.js'
import { autoScale, toEngineMatrix } from './datasets.js'
import { OHLCV_THEME } from '../core/theme.js'
import type { MatrixDataset } from '../core/types.js'
import { useEngine } from './useEngine.js'

export function MatrixChart({ data, engineData, scale, unit, title, labels = true, height = 340, formatLegend, onSelect, tooltip }: {
  /** Core matrix (converted), or… */
  data?: MatrixDataset
  /** …an engine dataset directly (numeric axes, provisional cells, price overlay). */
  engineData?: EngineMatrix
  scale?: MatrixColorScale
  unit?: string
  title: string
  labels?: boolean
  height?: number
  formatLegend?: (v: number) => string
  onSelect?: (selection: MatrixSelection) => void
  tooltip?: (selection: MatrixSelection) => ReactNode
}) {
  const host = useRef<HTMLDivElement>(null)
  const dataset = useMemo(() => engineData ?? (data ? toEngineMatrix(data) : null), [data, engineData])
  const u = unit ?? data?.meta.unit ?? ''
  const select = useRef(onSelect)
  select.current = onSelect
  const hasTooltip = Boolean(tooltip)
  const [tip, setTip] = useState<{ element: HTMLElement; selection: MatrixSelection } | null>(null)
  const options = useMemo<MatrixOptions>(() => ({
    onSelect: selection => {
      if (selection) select.current?.(selection)
    },
    renderTooltip: hasTooltip ? (element, selection) => {
      if (selection) setTip(previous => previous?.element === element && previous.selection.cell === selection.cell ? previous : { element, selection })
    } : undefined,
    title, unit: u, scale: scale ?? (data ? autoScale(data) : { kind: 'sequential' }), labels, theme: OHLCV_THEME,
    // Compact cell numbers; the unit is stated once, in the legend.
    formatValue: v => axisTick(v, u), formatLegend: formatLegend ?? (v => axisTick(v, u)),
  }), [title, u, scale, data, labels, formatLegend, hasTooltip])
  const { error } = useEngine(host, async el => {
    if (!dataset) throw new Error('No matrix data')
    return mountMatrixHeatmap(el, dataset, options)
  }, [dataset, options])
  return <div className="oil-chart-engine" style={{ ['--matrix-plot-height' as string]: `${height}px` }}>
    <div ref={host} />
    {tooltip && tip?.element.isConnected ? createPortal(tooltip(tip.selection), tip.element) : null}
    {error ? <p role="alert" className="text-xs text-red-200">Chart engine error: {error}</p> : null}
  </div>
}
