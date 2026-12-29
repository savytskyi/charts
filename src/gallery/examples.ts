// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Example registry. Each *.example.tsx file is a complete App component that uses public package imports. The gallery
// lazy-loads it, the Code tab shows the same file, and scripts/test-pack.sh compiles and runs it against the tarball.

import { lazy, type ComponentType } from 'react'
import type { ApiName } from './api.js'

const modules = import.meta.glob<{ default: ComponentType }>('./*.example.tsx')
const sources = import.meta.glob<string>(['./*.example.tsx', './depth-fixture.ts', './research-data.ts'], { query: '?raw', import: 'default' })

export const REPOSITORY = 'https://github.com/savytskyi/charts'

/** Latest npm release that every example has been run against. Update it after each release (docs/playground.md). */
export const PUBLISHED = '0.2.0'

export interface Example {
  id: string
  title: string
  /** The chart draws its own heading (ConfiguredDatasetChart). */
  framed?: boolean
  /** Text alternative: what the plot shows and how large the data is. */
  summary: string
  /** What to try. */
  hint: string
  colors?: readonly (readonly [color: string, label: string])[]
  api: readonly ApiName[]
  /** Gallery source file that the example imports. It is not part of the package. */
  helper?: 'depth-fixture.ts' | 'research-data.ts'
}

export const GROUPS: readonly { label: string; examples: readonly Example[] }[] = [
  { label: 'Financial charts', examples: [
    {
      id: 'linked', title: 'Linked price, volume and benchmark', api: ['OhlcvChart', 'ComparisonChart', 'ChartSyncGroup'],
      summary: 'Synthetic data. 100,000 one-minute candlesticks with volume above a 100,000-point benchmark line that shares the same time range and crosshair. The first view shows 176 bars around one event marker.',
      hint: 'Move across the price chart to compare the same moment below.',
    },
    {
      id: 'market-depth', title: 'Market Depth · Synthetic instrument', api: ['MarketDepthCanvas', 'useDepthViewport'], helper: 'depth-fixture.ts',
      summary: 'Synthetic data with no live feed. A 360 × 120 liquidity raster covers three days of a generated order book, with the last trade price, executed trades, one annotated gap and coverage bands. History extends over 30 days.',
      hint: 'Drag to pan, scroll to zoom time, and hover a cell to read its quantities.',
      colors: [
        ['#16b9da', 'Bid liquidity'], ['#fa8b42', 'Ask liquidity'], ['#37d39a', 'Buy trades'], ['#ff6b6b', 'Sell trades'],
      ],
    },
    {
      id: 'ohlc', title: 'OHLC bars and volume', api: ['OhlcvChart'],
      summary: 'Synthetic data. The same 100,000 one-minute bars at a wider zoom, where candlesticks become OHLC bars.',
      hint: 'Scroll to zoom. The renderer switches between candles, OHLC bars and range bars.',
    },
  ] },
  { label: 'Time series and ranges', examples: [
    {
      id: 'line', title: 'Line, forecast bands and overlapping intervals', api: ['ComparisonChart'],
      summary: 'Synthetic data. 180 weekdays of actual values, then an 80-day central forecast with nested 50% and 90% bands.',
      hint: 'Use the legend checkboxes to show or hide each band.',
    },
    {
      id: 'area', title: 'Dual axes · Line and area', api: ['RowsChart'], helper: 'research-data.ts',
      summary: 'Synthetic data. 72 monthly rows with a price line on the left axis, an index area on the right axis, a rebalance marker and a shaded interval.',
      hint: 'Hover to read both axes at the same date.',
    },
    {
      id: 'manual-axes', title: 'Manual axes · America/Chicago', api: ['RowsChart'],
      summary: 'Synthetic data. 49 five-minute rows labeled in Chicago time on the November 2026 daylight-saving date.',
      hint: 'Drag an axis to scale it. Double-click the axis to reset it.',
    },
    {
      id: 'stacked', title: 'Stacked time bars', api: ['ComparisonChart'],
      summary: 'Synthetic data. 36 months of supply from three regions stacked above zero, stock draws below zero, and a net line.',
      hint: 'Hover a month to compare its components.',
    },
  ] },
  { label: 'Category comparisons', examples: [
    {
      id: 'category', title: 'Grouped category bars', api: ['ComparisonChart'],
      summary: 'Synthetic data. Demand and supply bars for eight quarters with the implied balance on a second axis.',
      hint: 'Focus the plot and use the arrow keys to step through quarters.',
    },
    {
      id: 'horizontal', title: 'Horizontal category bars', api: ['RowsChart'],
      summary: 'Synthetic data. Changes for three regions: North +8.4, South −4.2 and West +2.7.',
      hint: 'Set horizontalBars to place categories on the vertical axis.',
    },
  ] },
  { label: 'Distributions and relationships', examples: [
    {
      id: 'histogram', title: 'Histogram and percentiles', framed: true, api: ['ConfiguredDatasetChart'], helper: 'research-data.ts',
      summary: 'Synthetic data. The distribution of monthly percentage changes over six years, with percentile markers.',
      hint: 'Hover a bin to read its interval and count.',
    },
    {
      id: 'scatter', title: 'Scatter and fit', framed: true, api: ['ConfiguredDatasetChart'], helper: 'research-data.ts',
      summary: 'Synthetic data. 72 paired monthly values with a fitted line and the five most recent observations highlighted.',
      hint: 'Hover or select a point to inspect it.',
    },
    {
      id: 'quadrant', title: 'Quadrant scatter', api: ['StatisticalChart'],
      summary: 'Synthetic data. 120 weekly inventory surprises against price responses, divided into four labeled quadrants.',
      hint: 'Hover or select a point to inspect it.',
    },
  ] },
  { label: 'Heatmaps', examples: [
    {
      id: 'matrix', title: 'Matrix heatmap', api: ['MatrixChart'],
      summary: 'Synthetic data. Open interest for 16 strikes over 20 sessions with a price overlay, one missing cell, a provisional session and a session without observations.',
      hint: 'Scroll to zoom, or focus the plot and move between cells with the arrow keys.',
    },
    {
      id: 'heatmap', title: 'Year × month heatmap', framed: true, api: ['ConfiguredDatasetChart'], helper: 'research-data.ts',
      summary: 'Synthetic data. Month-over-month changes for six years, arranged by year and calendar month.',
      hint: 'Focus the plot and move between cells with the arrow keys.',
    },
  ] },
  { label: 'Research views', examples: [
    {
      id: 'seasonality', title: 'Seasonality', framed: true, api: ['ConfiguredDatasetChart'], helper: 'research-data.ts',
      summary: 'Synthetic data. Monthly values from recent years overlaid on one January-to-December axis.',
      hint: 'Use the legend to compare individual years.',
    },
    {
      id: 'spreads', title: 'Adjacent calendar spreads', framed: true, api: ['ConfiguredDatasetChart'], helper: 'research-data.ts',
      summary: 'Synthetic data. Differences between adjacent delivery months at three snapshot dates.',
      hint: 'Set curve.measure to "spread" to derive this view from outright prices.',
    },
    {
      id: 'curve', title: 'Curve snapshots and changes', framed: true, api: ['ConfiguredDatasetChart'], helper: 'research-data.ts',
      summary: 'Synthetic data. January to April delivery prices at three snapshot dates, with changes between snapshots.',
      hint: 'Hover a delivery month to compare snapshots.',
    },
    {
      id: 'returns', title: 'Monthly returns', framed: true, api: ['ConfiguredDatasetChart'], helper: 'research-data.ts',
      summary: 'Synthetic data. A table of return statistics by calendar month over five years.',
      hint: 'This view renders an accessible HTML table instead of a canvas.',
    },
    {
      id: 'numeric', title: 'Numeric curves', api: ['ComparisonChart'],
      summary: 'Synthetic data. Implied-volatility smiles for two expiries over 25 strikes, with one missing observation.',
      hint: 'Hover a strike to compare both expiries.',
    },
  ] },
]

export const EXAMPLES = GROUPS.flatMap(group => group.examples)
export const DEFAULT_EXAMPLE = EXAMPLES[0]

/** One lazy component per example, so repeated visits reuse the loaded module and its data. */
export const COMPONENTS = Object.fromEntries(EXAMPLES.map(({ id }) => [id, lazy(modules[`./${id}.example.tsx`])]))

export const STARTER = 'starter.example.tsx'

export async function loadSource(file: string): Promise<string> {
  const source = await sources[`./${file}`]()
  return source.replace(/^(?:\/\/.*\n)+\n/, '').trimEnd() + '\n'
}
