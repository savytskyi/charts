# Engine benchmarks

Release-mode Rust measurements from the 0.1.0 engine on an Apple M3 Max
(arm64, macOS 27.0, Rust 1.100.0). Run the benchmarks on your own hardware
from the repository root.

```sh
cd chart-engine
cargo test --release --locked -p chart-core profile_ -- --ignored --nocapture --test-threads=1
```

| Operation | p50 | p95 | p99 |
| --- | ---: | ---: | ---: |
| Compare series · visible extent | 8.50 µs | 13.25 µs | 24.25 µs |
| Compare series · pixel partition and level of detail | 2.90 ms | 4.66 ms | 6.02 ms |
| Compare series · vertex emission | 179.38 µs | 300.79 µs | 329.96 µs |
| OHLCV · dense legend overlay | 1.08 µs | 1.21 µs | 1.38 µs |
| OHLCV · event marker hover overlay | 2.21 µs | 2.50 µs | 5.33 µs |
| OHLCV · main render after a pan with markers | 7.42 µs | 7.54 µs | 9.13 µs |

The [comparison profile](../chart-engine/crates/chart-core/src/line_profile.rs)
alternates zoom on a 1,200-pixel plot. The three synthetic series hold
1,000,000, 500,000 and 142,858 input rows, with gaps. Each result sums one
stage over all three series and uses 100 samples after one warm-up.

The [interaction profile](../chart-engine/crates/chart-core/src/render/event_tests.rs)
uses a 1,300 × 500 CSS pixel viewport at device scale 1, with 150,000
synthetic minute bars for dense legend rendering and 50,000 bars with
one event per bar for marker hover and pan. Each result uses 1,000 samples
after 100 warm-ups. It times the Rust render call after updating input state.

These are CPU microbenchmarks of the native Rust core. Browser input, WASM
marshalling, Canvas painting, Market Depth, and end-to-end frame latency
are outside these measurements.
