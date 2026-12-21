# Chart engine (Rust → WASM)

The Rust core of the chart engine (`src/engine/`): candlesticks with level of detail,
elapsed/numeric/category comparison charts (lines, areas, bands, bars, stacks), matrix heatmaps and statistical
charts. A standalone Cargo workspace of two crates; it depends on nothing outside this directory, and the library
never needs Rust: it loads the committed, prebuilt `src/engine/wasm/` artifacts.

```
crates/chart-core   pure Rust, no dependencies: scales, LOD, viewports, render buffers (protocol v3)
crates/chart-wasm   wasm-bindgen bindings (ChartHandle, LineComparisonHandle, MatrixAxisHandle, StatisticalAxisHandle)
fixtures/render     golden render buffers used by chart-core tests
build.sh            reproducible build + copy into the library, with a source-hash stamp
```

The Rust core, browser renderer and deterministic render fixtures are original
Savytskyi Research software by Kyrylo Savytskyi, licensed under
[AGPL-3.0-only](../LICENSE). The WASM and its JavaScript and TypeScript bindings
are generated from this workspace. The generated output includes Rust toolchain
and WASM support code. Preserve the [third-party notices](../THIRD_PARTY_NOTICES.md)
with the source and build output. License texts are in [licenses](../licenses).

The Rust ADR-005 release-event path uses a session calendar, a bar interval and
availability metadata to place earnings on the first bar ending after release.
It is exercised by the core tests and protocol fixtures. The dashboard supplies
generic annotations such as contract rolls, which have timestamps but no
release or bar-end metadata. Its OHLCV controller uses the first bar starting
at or after the annotation within the loaded series and groups markers at the
latest member.

## Build

Rust 1.100.0 and the `wasm32-unknown-unknown` target are pinned by `rust-toolchain.toml`. From `chart-engine/`,
install the CLI that matches the workspace's wasm-bindgen version with
`cargo install wasm-bindgen-cli --version 0.2.130 --locked`.

```sh
chart-engine/build.sh            # rebuild only if the sources changed (no-op otherwise)
chart-engine/build.sh --check    # exit 1 if the committed WASM is stale (CI / pre-commit)
chart-engine/build.sh --force    # rebuild unconditionally
```

`build.sh` hashes itself, `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml` and every `crates/**/*.rs|Cargo.toml`; when the
source hash and the combined hash of all four generated files match `BUILD_INFO.json`, it exits without compiling.
Otherwise it compiles the locked release with one codegen unit and incremental compilation disabled, then
generates the web bindings with wasm-bindgen. The build remaps local paths and omits the optional WASM name
and producer sections, whose symbol hashes and tool metadata can vary by host. It copies
`chart_wasm.js`, `chart_wasm_bg.wasm` and the two
`.d.ts` files into the library, and writes `BUILD_INFO.json` (source hash, WASM and combined artifact hashes, and tool versions). On the pinned
toolchain, verify a rebuild against the checked-in output with:

```sh
chart-engine/build.sh --force
git diff --exit-code -- src/engine/wasm/
```

Cargo writes only to `chart-engine/target/` (ignored by git).

## Test

```sh
cd chart-engine
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo fmt --all --check
```

The frontend tests (`cd frontend && npm test`) load the built `.wasm` headless and exercise the candlestick core,
including time ↔ x, visible-range fitting and the linked crosshair.
