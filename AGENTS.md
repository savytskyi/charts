# Charting boundary

Charts is the authoritative implementation of generic charting. This repository
owns the Rust and WASM engine, Canvas controllers, React
charts, synchronization, chart styles, and prepared raster rendering through
`@savytskyi/charts/market-depth`.

Research and its plugins own data collection and availability, domain adapters,
book reconstruction, session replay, proprietary analytics, and product UI.
Use synthetic fixtures in this repository. Fix reusable rendering, interaction,
and viewport behavior here. Applications use the sibling checkout for HMR
and exact published npm versions with integrity-pinned lockfiles for production.
Keep local copies of the shared engine and generated WASM out of consumers.

See [local development](README.md#local-development) for the sibling
checkout workflow and [release](docs/release.md) for publication.
