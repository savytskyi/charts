// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

//! Pure Rust chart model: series, time axis, scales, viewport, LOD, geometry
//! and hit-testing. No browser, server, database or provider dependencies.
//!
//! See `crates/chart-core/AGENTS.md` for the module rules.

pub mod events;
pub mod line;
pub mod lod;
pub mod matrix;
pub mod numeric_axis;
pub mod price_scale;
pub mod render;
pub mod series;
pub mod time;
pub mod time_scale;
pub mod tz;
pub mod viewport;

#[cfg(test)]
mod lod_tests;
#[cfg(test)]
mod scale_tests;

pub use events::{
    BarClock, Event, EventColumns, EventRelease, EventStats, EventStatus, EventsError,
    PlacedEvents, Placement,
};
pub use lod::{BASE_SHIFT, Buckets, LodBucket, LodMemory, LodSeries};
pub use price_scale::{
    Fallback, PriceData, PriceMode, PriceScale, PriceScaleConfig, PriceScaleError, PriceUpdate,
    RangeMode,
};
pub use series::{ColumnsError, OhlcvColumns, PointColumns, PriceExtent, SessionColumns};
pub use time::{
    Interval, IntervalError, IntervalLabel, IntervalParseError, IntervalUnit, MAX_INTERVAL_COUNT,
    UtcMillis,
};
pub use time_scale::{
    BarPos, HorizontalMode, Moved, TimeScale, TimeScaleConfig, TimeScaleError, TimeSnap,
    VisibleBars, XTransform, index_at_or_after, index_at_or_before,
};
pub use tz::{Civil, UtcOffsets, UtcOffsetsError};
pub use viewport::{ViewChange, Viewport, ViewportData};

// Reserved payload of a vector, including spare capacity. Allocator metadata is external.
fn reserved<T>(values: &Vec<T>) -> usize {
    values.capacity() * size_of::<T>()
}

/// Crate version, exposed so the WASM boundary and UI can report which core is loaded.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(test)]
mod tests {
    use super::VERSION;

    #[test]
    fn version_is_semver_like() {
        let parts: Vec<&str> = VERSION.split('.').collect();
        assert_eq!(parts.len(), 3, "expected MAJOR.MINOR.PATCH, got {VERSION}");
        assert!(parts.iter().all(|p| p.parse::<u64>().is_ok()));
    }
}
