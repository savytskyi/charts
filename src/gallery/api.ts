// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Short API notes for the gallery. Prop names are checked against the component types.

import type { ComponentProps } from 'react'
import type { ComparisonChart, ConfiguredDatasetChart, MatrixChart, OhlcvChart, RowsChartProps, StatisticalChart } from '@savytskyi/charts'
import type { MarketDepthCanvasProps } from '@savytskyi/charts/market-depth'

type Notes<Props> = { [Name in keyof Props]?: string }

const DOCS = 'https://github.com/savytskyi/charts/blob/main'

const ohlcv: Notes<ComponentProps<typeof OhlcvChart>> = {
  data: 'Column-oriented time, open, high, low, close and volume, plus optional events.',
  range: 'Requested visible range in UTC milliseconds.',
  priceScale: '"linear", "log" or "percent".',
  sync: 'A stable ChartSyncGroup shared with other time charts.',
  brush: 'Adds history sliders below the chart.',
}
const comparison: Notes<ComponentProps<typeof ComparisonChart>> = {
  spec: 'A "time", "numeric" or "category" axis with line, area, band and bar series.',
  range: 'Initial visible range for a time axis.',
  sync: 'Links the range and crosshair of a time axis.',
  axisControls: 'Enables manual axis scaling and Reset View.',
  style: 'Canvas colors and formatting, including style.theme.',
}
const rows: Notes<RowsChartProps<unknown>> = {
  rows: 'An array of plain objects.',
  x: 'The axis kind and the row field that supplies it.',
  series: 'The fields to draw, with label, color, kind and axis side.',
  axisControls: 'Enables manual axis scaling and Reset View.',
  shading: 'Highlights intervals behind the series.',
}
const matrix: Notes<ComponentProps<typeof MatrixChart>> = {
  engineData: 'Axes and cells, with optional status and price overlay.',
  title: 'Accessible name of the plot.',
  labels: 'Shows values inside cells when they fit.',
  onSelect: 'Reports the selected cell.',
}
const statistical: Notes<ComponentProps<typeof StatisticalChart>> = {
  dataset: 'A scatter or histogram dataset.',
  title: 'Accessible name of the plot.',
  onSelect: 'Reports the selected point or bin.',
}
const configured: Notes<ComponentProps<typeof ConfiguredDatasetChart>> = {
  config: 'A serializable chart definition: kind, series, transforms and range.',
  datasets: 'The datasets that config.series refers to by meta.id.',
}
const depth: Notes<MarketDepthCanvasProps> = {
  data: 'Frame bounds, row and column sizes, coverage, trades and price data.',
  values: 'Bid and ask planes in one row-major Float32Array.',
  view: 'Requested time and price windows.',
  display: 'Overlay, trade bubbles, contrast and intensity.',
  onNavigate: 'Reports pan and zoom results. Omit it for a static view.',
  onInspect: 'Reports price, coverage, quantities and trades under the pointer.',
}

const ROOT = '@savytskyi/charts'
const DEPTH = '@savytskyi/charts/market-depth'

export const API = {
  OhlcvChart: { from: ROOT, about: 'Candlesticks, OHLC bars and volume.', notes: ohlcv, docs: `${DOCS}/README.md#financial-charts` },
  ComparisonChart: { from: ROOT, about: 'Lines, areas, bands and bars on a shared axis.', notes: comparison, docs: `${DOCS}/docs/api.md#manual-axes` },
  ChartSyncGroup: {
    from: ROOT, about: 'Shares a visible range and crosshair between time charts. Create one per linked view.', docs: `${DOCS}/docs/api.md#chart-api`,
    notes: { retainRange: 'Constructor option that keeps the range while charts remount.', setRange: 'Method that applies a range to every member.' },
  },
  RowsChart: { from: ROOT, about: 'Charts for arrays of row objects.', notes: rows, docs: `${DOCS}/docs/api.md#manual-axes` },
  MatrixChart: { from: ROOT, about: 'Heatmaps with category or numeric axes.', notes: matrix, docs: `${DOCS}/docs/api.md#chart-api` },
  StatisticalChart: { from: ROOT, about: 'Scatter plots and histograms.', notes: statistical, docs: `${DOCS}/docs/api.md#chart-api` },
  ConfiguredDatasetChart: { from: ROOT, about: 'Builds a framed chart from a saved definition and datasets.', notes: configured, docs: `${DOCS}/docs/api.md#chart-api` },
  MarketDepthCanvas: { from: DEPTH, about: 'Paints a prepared liquidity raster with trades and price overlays.', notes: depth, docs: `${DOCS}/docs/api.md#market-depth` },
  useDepthViewport: {
    from: DEPTH, about: 'Loads frames from a DepthProvider for the requested view.', docs: `${DOCS}/docs/api.md#market-depth`,
    notes: { provider: 'A stable provider, usually wrapped with createDepthProvider for caching.', view: 'The requested time and price windows.' },
  },
} satisfies Record<string, { from: string; about: string; notes: Record<string, string | undefined>; docs: string }>

export type ApiName = keyof typeof API
