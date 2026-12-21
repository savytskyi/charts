// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// React host for the engine's statistical chart (engine/controller/statistical-chart.ts): scatter plots with fitted
// paths and quadrants, and histograms with percentile and observation markers. Adapters turn the resolvers' pairs and
// bins (core/resolve.ts) into engine datasets.

import { useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { mountStatisticalChart, type StatisticalDataset, type StatisticalOptions, type StatisticalSelection } from '../engine/controller/statistical-chart.js'
import { OHLCV_THEME } from '../core/theme.js'
import { useEngine } from './useEngine.js'
export { histogramDataset, scatterDataset } from './datasets.js'

export function StatisticalChart({ dataset, title, height = 320, legend, onSelect, tooltip }: {
  dataset: StatisticalDataset
  title: string
  height?: number
  legend?: boolean
  onSelect?: StatisticalOptions['onSelect']
  tooltip?: (selection: StatisticalSelection | null) => ReactNode
}) {
  const host = useRef<HTMLDivElement>(null)
  const select = useRef(onSelect)
  select.current = onSelect
  const [tip, setTip] = useState<{ element: HTMLElement; selection: StatisticalSelection | null } | null>(null)
  const hasTooltip = Boolean(tooltip)
  const options = useMemo<StatisticalOptions>(() => ({ title, theme: OHLCV_THEME, legend,
    onSelect: selection => select.current?.(selection),
    renderTooltip: hasTooltip ? (element, selection) => setTip({ element, selection }) : undefined,
  }), [title, legend, hasTooltip])
  const { error } = useEngine(host, el => mountStatisticalChart(el, dataset, options), [dataset, options])
  return <div className="oil-chart-engine" style={{ ['--statistical-plot-height' as string]: `${height}px` }}>
    <div ref={host} />
    {tooltip && tip?.element.isConnected ? createPortal(tooltip(tip.selection), tip.element) : null}
    {error ? <p role="alert" className="text-xs text-red-200">Chart engine error: {error}</p> : null}
  </div>
}
