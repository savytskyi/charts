// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

export { ConfiguredDatasetChart } from './components/ConfiguredChart.js'
export { ChartFrame, QualityNote } from './components/ChartFrame.js'
export { RowsChart, type RowAxis, type RowSeries, type RowsChartProps } from './views/RowsChart.js'
export { ScatterRowsChart, type ScatterRowsAxis, type ScatterRowsSeries } from './views/ScatterRowsChart.js'
export { ComparisonChart, type ComparisonSpec } from './views/ComparisonChart.js'
export { OhlcvChart } from './views/OhlcvChart.js'
export { MatrixChart } from './views/MatrixChart.js'
export { StatisticalChart, histogramDataset, scatterDataset } from './views/StatisticalChart.js'
export { ChartSyncContext, ChartSyncGroup, useChartSyncGroup, useSyncField } from './sync.js'
export type { ChartConfig, ChartKind, PriceScale } from './core/config.js'
export type { ChartDataset, DatasetMeta, OhlcvDataset, SeriesDataset } from './core/types.js'
export { CHART_COLORS, COMPARISON_THEME, OHLCV_THEME, SERIES_PALETTE, seriesColor } from './core/theme.js'
