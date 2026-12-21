# Chart API

| Import | Use |
| --- | --- |
| `@savytskyi/charts` | `RowsChart`, `ScatterRowsChart`, `ComparisonChart`, `OhlcvChart`, `MatrixChart`, `StatisticalChart`, `ConfiguredDatasetChart` and `ChartFrame` |
| `@savytskyi/charts/sync` | `ChartSyncGroup`, `ChartSyncContext`, `useChartSyncGroup` and `useSyncField` |
| `@savytskyi/charts/core/config` and `…/core/types` | Versioned serializable chart definitions and dataset contracts |
| `@savytskyi/charts/engine/controller/*` | The explicitly exported low-level Canvas controllers in the package manifest |
| `@savytskyi/charts/market-depth` | Prepared-raster rendering, viewport navigation, inspection, themes, overlays and caching |
| `@savytskyi/charts/styles.css` | Engine DOM stylesheet and bundled Noto Sans font |
| `@savytskyi/charts/standalone.css` | Optional chart utility styles scoped to a `.savytskyi-charts` ancestor. Import this after the engine stylesheet. |

See the gallery source for time, numeric and category axes, grouped and
stacked bars, bands, dual axes, OHLCV with annotation events, seasonality,
distributions, term curves, return tables and matrix heatmaps. Multiple time
panes can share a `ChartSyncGroup`. Pass `sync={group}` to individual views
or supply the group through context for configured charts. Session spacing
aligns linked panes to a candlestick series. Calendar spacing preserves
elapsed-time positioning.

For comparison charts, pass concrete Canvas colors in `style.theme`. DOM
labels and Market Depth use inherited RGB channel tokens such as
`--color-foreground: 229 231 235`. The Market Depth canvas observes document
theme changes and updates when its `display` prop changes.

## Market Depth

A `DepthProvider` accepts time and price windows plus an abort signal and
returns a `PreparedDepthFrame`. The time window uses UTC epoch milliseconds.
The renderer data retains exact epoch nanosecond boundaries as decimal
strings where precision matters. Trade, price, quote, and candle times
are seconds relative to the frame start. Supply two row-major Float32
planes with the highest price row first in each plane. A tile service can
return a composed raster for the requested bounds, together with actual
coverage intervals and overlays. Transport encoding and aggregation policy
belong to the provider. `decodeQuantities` is available for base64 gzip
Float32 data.

```tsx
const provider = useMemo(() => createDepthProvider(readPreparedFrame), [readPreparedFrame])
const [view, setView] = useState<DepthView>({})
const { frame, stale, loading, error } = useDepthViewport(provider, view)

return frame && (
  <MarketDepthCanvas {...frame} view={stale ? view : undefined}
    onNavigate={next => setView(current => ({ ...current, ...Object.fromEntries(
      Object.entries(next).filter(([, value]) => value !== undefined)
    ) }))}
  />
)
```

Create a stable provider for each feed, instrument, or aggregation identity.
The cache shares requests, evicts old frames, and skips incomplete frames.
Pass the requested viewport while loading to project the retained raster
immediately. A changed provider identity drops the previous instrument's view.
Use `onPreview` and `onInspect` to present status and hover details. Optionally
pass `overlay` with a drawing callback that receives clipped Canvas coordinates
and time/price transforms. The callback stays in the application or plugin.

The original intensity-byte format remains supported through
`drawLegacyDepth` for older prepared data sources. The React canvas supports
prepared Float32 intensity data, last trade, best quotes, midpoint, candles,
trade bubbles and current book marks.
