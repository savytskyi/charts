// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Canvas needs concrete colors. Use the same neutral palette as the dashboard and keep data colors independent.

const base = {
  "ink": "#111214",
  "navigation": "#151618",
  "panel": "#181A1D",
  "elevated": "#202226",
  "hover": "#282B30",
  "edge": "#2B2E32",
  "foreground": "#E5E7EB",
  "subtle": "#C9CDD3",
  "muted": "#9399A1",
  "line": "#626870"
}
import type { ComparisonTheme } from '../engine/controller/line-chart.js'
import type { MarkerColors } from '../engine/controller/time-markers.js'
import type { ChartTheme } from '../engine/render/theme.js'

export const CHART_COLORS = {
  ink: base.ink,
  panel: base.panel,
  edge: base.edge,
  grid: base.elevated,
  axis: base.line,
  tick: base.muted,
  text: base.subtle,
  tooltipBg: base.ink,
  cursor: base.muted,
  zero: base.line,
  positive: '#37d39a',
  negative: '#ff6b6b',
  amber: '#f5b942',
  cyan: '#4cc9f0',
} as const

/** Series colors in assignment order (first = primary series). */
export const SERIES_PALETTE = ['#4cc9f0', '#f59e0b', '#a78bfa', '#22c55e', '#f97316', '#e2e8f0', '#f472b6', '#64748b'] as const

export function seriesColor(index: number): string {
  return SERIES_PALETTE[index % SERIES_PALETTE.length]
}

/** Comparison (line/area/band/bar) engine colors. */
export const COMPARISON_THEME: ComparisonTheme = {
  text: CHART_COLORS.tick,
  grid: CHART_COLORS.grid,
  crosshair: CHART_COLORS.cursor,
  reference: base.muted,
  series: CHART_COLORS.cyan,
  warning: CHART_COLORS.amber,
  pointFill: CHART_COLORS.panel,
  tooltipBackground: `${base.ink}f2`,
  tooltipText: base.foreground,
  tooltipBorder: CHART_COLORS.edge,
}

/** Event marker buttons (rolls, releases). */
export const MARKER_COLORS: MarkerColors = { background: base.hover, text: base.foreground, border: base.line, active: 'rgb(var(--color-accent) / .2)' }

/** Candlestick engine colors in dashboard tones (background = panel, up/down = positive/negative). */
export const OHLCV_THEME: ChartTheme = {
  background: CHART_COLORS.panel,
  grid: CHART_COLORS.grid,
  axisBackground: CHART_COLORS.panel,
  axisBorder: CHART_COLORS.edge,
  axisText: CHART_COLORS.tick,
  up: '#26b38a',
  down: '#ef5b5b',
  volumeUp: 'rgba(38, 179, 138, 0.35)',
  volumeDown: 'rgba(239, 91, 91, 0.35)',
  volumePartial: base.muted + '59',
  crosshair: '#64748b',
  crosshairLabelBg: base.hover,
  crosshairLabelText: '#ffffff',
  lastPriceText: '#ffffff',
  legendTitle: base.foreground,
  legendKey: CHART_COLORS.tick,
  legendFlat: CHART_COLORS.text,
  legendBadge: CHART_COLORS.tick,
  warning: CHART_COLORS.amber,
  eventFill: CHART_COLORS.cyan,
  eventText: CHART_COLORS.ink,
  eventRing: '#e2e8f0',
  tipBackground: CHART_COLORS.tooltipBg,
  tipBorder: CHART_COLORS.edge,
  tipTitle: base.foreground,
}

/** Shared display colors for opt-in single-instrument price direction. */
export const PRICE_DIRECTION = { up: CHART_COLORS.positive, down: CHART_COLORS.negative }
