# Changelog

## 0.2.0

- Scale time and value axes manually in comparison and row charts. Reset
  axes independently, retain manual bounds during controller rebuilds, and
  opt into retaining a sync group's time range across pane remounts.
- Display adaptive intraday ticks in an IANA time zone, including repeated
  local hours during daylight-saving transitions.
- Navigate Market Depth history with independent time and price ranges and
  immediate previews while the provider prepares a new raster.
- Use a fixed liquidity reference across viewports and visualize missing,
  partial, verified, and unchanged coverage.
- Inspect covered cells, original quantities, and executed trades. Render
  trade bubbles over last trade, quotes, midpoint, or candles.
- Convert legacy intensity frames with `prepareLegacyDepth` and draw custom
  overlays with the shared time and price projection.

## 0.1.0

Initial MIT release of the React charts, WebAssembly engine, and prepared
Market Depth renderer. [GitHub release](https://github.com/savytskyi/charts/releases/tag/v0.1.0)
