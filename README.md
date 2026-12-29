# Savytskyi Charts
![Animated phosphor chart with scrolling synthetic candlesticks, volume, moving averages, and market depth](docs/images/retro-charts.gif)

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?logo=react&logoColor=61DAFB)
![Rust](https://img.shields.io/badge/Rust-000000?logo=rust&logoColor=white)
![WebAssembly](https://img.shields.io/badge/WebAssembly-654FF0?logo=webassembly&logoColor=white)
[![npm version](https://img.shields.io/npm/v/%40savytskyi%2Fcharts)](https://www.npmjs.com/package/@savytskyi/charts)
[![MIT license](https://img.shields.io/badge/license-MIT-3b8260)](LICENSE)
[![Check Charts](https://github.com/savytskyi/charts/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/savytskyi/charts/actions/workflows/check.yml)

Interactive Canvas charts for React, with a Rust/WebAssembly engine for time-series, financial, statistical, and matrix views. 

[Website](https://charts.savytskyi.com) · [Demo](https://charts.savytskyi.com) · [API guide](docs/api.md) · [Run the interactive gallery](#interactive-gallery) · [Changelog](CHANGELOG.md) · [Benchmarks](docs/benchmarks.md)

## Gallery

| | |
| --- | --- |
| ![Linked candlestick and volume pane with a synchronized line chart and crosshair](docs/images/linked.webp) | ![OHLC bars with a volume histogram and an event marker](docs/images/ohlc.webp) |
| ![Two series on independent axes with a price line, an area, a reference marker and a shaded region](docs/images/area.webp) | ![Time series with a central forecast and nested uncertainty bands](docs/images/line.webp) |
| ![Grouped category bars with a balance line](docs/images/category.webp) | ![Stacked bars above and below zero with a net line](docs/images/stacked.webp) |
| ![Matrix heatmap with a price overlay and missing and provisional cells](docs/images/matrix.webp) | ![Scatter plot with a fitted line and highlighted recent observations](docs/images/scatter.webp) |
| ![Histogram with percentile markers](docs/images/histogram.webp) | ![Historical Market Depth with executed trades in a light color palette](docs/images/market-depth-light.webp) |

[Manual axes and local time](docs/images/manual-axes.webp) · [Horizontal bars](docs/images/horizontal.webp) · [Numeric curves](docs/images/numeric.webp) · [Quadrant scatter](docs/images/quadrant.webp) · [Seasonality](docs/images/seasonality.webp) · [Calendar heatmap](docs/images/heatmap.webp) · [Term curves](docs/images/curve.webp) · [Calendar spreads](docs/images/spreads.webp) · [Monthly returns](docs/images/returns.webp)

- Use time, numeric, or category axes for lines, areas, bands, grouped bars, and stacks. Combine series and add dual axes, annotations, and shaded regions.
- Explore OHLCV history with linear, logarithmic, or percent price scales. Candle, OHLC, and range-bar rendering adapt to zoom level.
- Drag or scroll time and price axes to set manual bounds. Keep those bounds through data refreshes and retain the linked time window across pane remounts.
- Choose a display time zone for intraday labels. Navigate historical Market Depth with an immediate preview of the retained raster, stable liquidity intensity, coverage indicators, and trade inspection.

## Install

Requires React and React DOM 19.2 or newer in the 19.x series, and a bundler that handles `new URL(asset, import.meta.url)`. The package ships ESM and TypeScript declarations.

```sh
npm install --save-exact @savytskyi/charts@0.2.0
```

```tsx
import { RowsChart } from '@savytskyi/charts'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const rows = [
  { day: '2026-01-05', price: 101.2 },
  { day: '2026-01-06', price: 100.6 },
  { day: '2026-01-07', price: 102.4 },
]

export default function App() {
  return (
    <main className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <RowsChart
        rows={rows}
        x={{ kind: 'time', value: 'day' }}
        series={[{ id: 'price', label: 'Price', value: 'price', color: '#f5b942' }]}
        axisControls
        height={280}
      />
    </main>
  )
}
```

### Financial charts

Pass column-oriented OHLCV data and a stable sync group to link price, volume, and a second time pane. The fixture exports below provide synthetic data for trying the API.

```tsx
import { useState } from 'react'
import { ChartSyncGroup, ComparisonChart, OhlcvChart } from '@savytskyi/charts'
import { largeLine, largeOhlcv } from '@savytskyi/charts/examples'

const bars = largeOhlcv(240)
const benchmark = { axis: 'time', series: largeLine(240) } as const

export function FinancialCharts() {
  const [sync] = useState(() => new ChartSyncGroup({ retainRange: true }))
  return (
    <div className="savytskyi-charts" style={{ background: '#181a1d' }}>
      <OhlcvChart data={bars} sync={sync} priceScale="log" brush />
      <ComparisonChart spec={benchmark} sync={sync} height={200} axisControls />
    </div>
  )
}
```

### Market Depth

Render historical order-book liquidity alongside price and executed trades with the separate Market Depth entry point.

![Historical Market Depth for a synthetic instrument with cyan bid liquidity, amber ask liquidity, a last-trade trace and size-scaled trade bubbles](docs/images/market-depth.webp)

Supply a `DepthProvider` that returns a prepared frame for the requested time and price windows. Each frame has two row-major `Float32Array` planes in one buffer for bid and ask quantities, plus coverage and optional trade or price data. Keep the provider stable for an instrument so viewport requests can share cached frames.

```tsx
import { useMemo, useState } from 'react'
import {
  createDepthProvider, DEFAULT_DEPTH_DISPLAY, MarketDepthCanvas, useDepthViewport,
  type DepthProvider, type DepthView,
} from '@savytskyi/charts/market-depth'

export function LiquidityHeatmap({ loadFrame, reference }: { loadFrame: DepthProvider; reference: number }) {
  const provider = useMemo(() => createDepthProvider(loadFrame), [loadFrame])
  const [view, setView] = useState<DepthView>({})
  const [preview, setPreview] = useState(false)
  const { frame, loading, error } = useDepthViewport(provider, view)

  if (!frame) return <p>{error ?? (loading ? 'Loading liquidity…' : 'No liquidity data')}</p>
  return (
    <div className="savytskyi-charts">
      <MarketDepthCanvas
        {...frame}
        display={DEFAULT_DEPTH_DISPLAY}
        view={view}
        timeZone="America/Chicago"
        reference={reference}
        onPreview={setPreview}
        onResetAxis={axis => setView(current => axis === 'time' ? { prices: current.prices } : { time: current.time })}
        onNavigate={({ time, prices }) => setView(current => ({
          time: time ?? current.time,
          prices: prices ?? current.prices,
        }))}
      />
      <p role="status">{error ?? (loading || preview ? 'Updating liquidity…' : '')}</p>
    </div>
  )
}
```

See the [prepared frame contract](docs/api.md#market-depth) and [synthetic provider](src/gallery/depth-fixture.ts).

### Themes

Pass concrete Canvas colors to `ComparisonChart` through `style.theme`. DOM controls and the Market Depth canvas use inherited RGB channel tokens such as `--color-panel` and `--color-foreground`.

```tsx
import { COMPARISON_THEME, ComparisonChart, type ComparisonSpec } from '@savytskyi/charts'

const lightTheme = {
  ...COMPARISON_THEME,
  grid: '#e3e8eb',
  text: '#34414a',
  pointFill: '#ffffff',
  tooltipBackground: '#ffffff',
  tooltipText: '#172823',
  tooltipBorder: '#c1ccd7',
}

export function LightChart({ spec }: { spec: ComparisonSpec }) {
  return (
    <div className="savytskyi-charts" style={{ background: '#fff' }}>
      <ComparisonChart spec={spec} style={{ theme: lightTheme }} axisControls />
    </div>
  )
}
```

## Rendering and benchmarks

React hosts chart instances and handles component state. TypeScript controllers handle input and paint with Canvas 2D. The [Rust core](chart-engine/README.md) compiles to WebAssembly and produces render buffers for chart layout, projection, and level of detail. Market Depth draws prepared rasters and overlays in its TypeScript Canvas renderer.

On an Apple M3 Max, the native Rust benchmark measured **2.90 ms p50 / 4.66 ms p95** for pixel partitioning and level of detail across three synthetic series with 1.64 million rows total. These are native core timings. See [methodology and additional results](docs/benchmarks.md).

## Local development

### Interactive gallery

With Node.js 22.12 or newer, run the following from the Charts checkout and open the URL printed by Vite.

```sh
npm ci
npm run dev
```

The home page shows one example at a time and keeps it in the URL, such as `#linked` or `#market-depth`. Open `/?all` to mount every example on one page. Each `src/gallery/*.example.tsx` file supplies both a live example and its Code tab, so use public package imports there. See [playground hosting](docs/playground.md) for the static build.

Regenerate the gallery images with Chromium and the bundled synthetic fixtures.

```sh
npx playwright install chromium
npm run screenshots
```

Set `CHARTS_GALLERY_URL` to capture an already running standalone gallery. The script writes 2× WebP images to `docs/images/` and the link preview to `public/social-preview.png`. Pass names such as `linked` or `social-preview` to limit the output.

### Develop alongside Research

Place `charts/` beside the Research repository. From Research's `frontend/`, install its locked dependencies and run Vite with the local override.

```sh
npm ci
LOCAL_CHARTS_PATH=../../charts npm run dev
```

The override supports HMR with the same package imports as production. The path is relative to `frontend/` and can also be set in `frontend/.env.local`. Type checking uses installed package declarations. Production builds use the locked npm artifact. [Charting ownership and agent guidance](AGENTS.md)

## 📜 Project History

Charts originated as part of the Savytskyi Research platform, where financial data visualization required specialized components for market data, time series, and market depth.

These components were subsequently extracted and developed into an independent React charting library that can be used outside the original research platform.

| Period | Milestone |
| :--- | :--- |
| Internal development | Charting components developed within Savytskyi Research |
| 2026 | Extraction into an independent reusable library |
| December 2026 | Public open-source release |

The repository creation date reflects the release of Charts as a standalone library rather than the beginning of its underlying development.

### Contributing

Open an issue or pull request with a minimal synthetic example. For rendering changes, include a screenshot or reproduction in the gallery.

After `npm ci`, run the same frontend checks as CI on Windows (Node.js 22.12.0) and Linux (Node.js 24).

```sh
npm run typecheck
npm test
npm run build:gallery
```

For browser coverage, run these additional commands in Bash on macOS or Linux. The script installs the npm tarball in a temporary React app and tests it in Chromium, including every playground example. It also checks the gallery when `dist-gallery/index.html` exists, so rebuild the gallery after edits.

```sh
npx playwright install chromium
bash scripts/test-pack.sh
```

See the [engine build guide](chart-engine/README.md) for Rust changes and the [release guide](docs/release.md) for package verification.

## License

MIT. Copyright (c) 2026 Kyrylo Savytskyi. The bundle preserves notices for Rust and wasm-bindgen components, Noto Sans, and Tailwind CSS. [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
