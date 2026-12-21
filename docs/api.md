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

## Manual axes

Set `axisControls` on `ComparisonChart` or `RowsChart` to enable manual
scaling. Drag or use the wheel over the time or value axis to scale about the pointer. Double-click
an axis to restore its default domain, or use **Reset View** for all axes.
Time ranges continue to synchronize through the chart's existing link group.
Set `retainRange: true` on a `ChartSyncGroup` to keep its shared time range
even when all its charts remount during a data refresh.
Manual bounds persist when data or styles rebuild the controller. Use a React
`key` that identifies the dataset when changing instruments should reset the
view. `RowsChart` accepts the display zone through its time axis
(`x={{ kind: 'time', value: 'time', timeZone: 'America/Chicago' }}`).
Ticks adapt to the visible span and disambiguate repeated local hours across
daylight-saving transitions. Data and linked ranges keep their UTC timestamps.

For imperative charts, pass a persistent `manualViewport` object in the
style and use the returned `resetView()` method. The chart writes manual
bounds into that object and reapplies them when it mounts.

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

The [React example](../README.md#market-depth) shows how to connect
`useDepthViewport` to `MarketDepthCanvas`. See the [synthetic gallery
provider](../src/gallery/depth-fixture.ts) for a complete frame fixture.

Create a stable provider for each feed, instrument, or aggregation identity.
The cache shares requests, evicts old frames, and skips incomplete frames.
Pass the requested viewport while loading to project the retained raster
immediately. A changed provider identity clears the retained frame.
Use `onPreview` for gestures and the hook's `loading` flag for provider requests. Drag
the plot to pan, drag either axis to scale, or use the wheel over an axis.
Pass `onResetAxis` to restore the requested time window or fit prices when
the user double-clicks an axis. Use `navigationKey` to cancel an active
gesture when applying an external preset. `timeZone` affects labels only,
including daylight-saving transitions.

Pass a fixed `reference` to retain the same intensity scale across frames.
Set `precolored` when the supplied planes already hold normalized
intensities, and supply original quantities through `inspectValues` if
available. `liquidityRaster`, `liquidityReference`, and `inspectLiquidity`
can prepare and inspect clusters from price-sorted levels and an explicit
mapping from input channels to the two output planes.

Supply `depth` for observed liquidity, `gaps` for annotated intervals, and
`coverage` for ready, preparing, and unavailable intervals. Use
`partial_columns` and `book_coverage` to mark partial, verified, or unchanged
coverage. All interval endpoints use decimal epoch nanosecond strings.

Use `display.overlay` to choose last trade, best quotes, midpoint, or
candles. `display.bubbles` shows size-scaled trade bubbles independently.
`onInspect` reports the cell timestamp, price, coverage and gap, bid and ask
quantities when supplied, and the trades in that cell.

Pass `overlay` with a drawing callback that receives clipped Canvas coordinates
and time/price transforms. The callback stays in the application or plugin.

Use `prepareLegacyDepth` to convert a legacy intensity-byte frame for
`MarketDepthCanvas`. `drawLegacyDepth` remains available for imperative
callers and uses the shared renderer, including support for current book marks.
