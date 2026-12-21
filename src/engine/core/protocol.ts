// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Render geometry protocol v3 (ADR-003; v2 adds the overlay LEGEND section, ADR-004; v3 adds
// EVENT_MARKERS to main and EVENT_TIP to the overlay, ADR-005).
// Mirrors crates/chart-core/src/render/protocol.rs.
// Any change here requires a protocol version bump on both sides plus new golden files.

/** "BTRG" as a little-endian u32. */
export const MAGIC = 0x47525442
export const PROTOCOL_VERSION = 3
export const HEADER_WORDS = 8
export const DIR_ENTRY_WORDS = 4
/** Header word holding the layer's rebuild sequence number. */
export const HEADER_SEQ_WORD = 3

export const LAYER_MAIN = 0
export const LAYER_OVERLAY = 1
export type LayerId = typeof LAYER_MAIN | typeof LAYER_OVERLAY;

export const Kind = {
  FRAME: 1,
  GRID_H: 2,
  GRID_V: 3,
  PRICE_BARS: 4,
  VOLUME: 5,
  LAST_PRICE: 6,
  LABELS: 7,
  TEXT: 8,
  CROSSHAIR: 9,
  LEGEND: 10,
  EVENT_MARKERS: 11,
  EVENT_TIP: 12,
} as const

export const Stride = {
  [Kind.FRAME]: 16,
  [Kind.GRID_H]: 2,
  [Kind.GRID_V]: 2,
  [Kind.PRICE_BARS]: 6,
  [Kind.VOLUME]: 3,
  [Kind.LAST_PRICE]: 2,
  [Kind.LABELS]: 9,
  [Kind.TEXT]: 0,
  [Kind.CROSSHAIR]: 5,
  [Kind.LEGEND]: 9,
  [Kind.EVENT_MARKERS]: 6,
  [Kind.EVENT_TIP]: 10,
} as const

export const MAIN_SECTIONS = [
  Kind.FRAME,
  Kind.GRID_H,
  Kind.GRID_V,
  Kind.PRICE_BARS,
  Kind.VOLUME,
  Kind.LAST_PRICE,
  Kind.EVENT_MARKERS,
  Kind.LABELS,
  Kind.TEXT,
] as const
export const OVERLAY_SECTIONS = [
  Kind.FRAME,
  Kind.CROSSHAIR,
  Kind.LEGEND,
  Kind.EVENT_TIP,
  Kind.LABELS,
  Kind.TEXT,
] as const

/** FRAME record word indices. */
export const Frame = {
  CSS_W: 0,
  CSS_H: 1,
  DPR: 2,
  PLOT_X: 3,
  PLOT_Y: 4,
  PLOT_W: 5,
  PLOT_H: 6,
  PRICE_AXIS_X: 7,
  PRICE_AXIS_W: 8,
  TIME_AXIS_Y: 9,
  TIME_AXIS_H: 10,
  BAR_SPACING: 11,
  /** u32 */
  BODY_WIDTH_DEV: 12,
  /** u32 */
  PRICE_STYLE: 13,
  VOLUME_BASE_Y: 14,
  /** u32 */
  FLAGS: 15,
} as const

export const PriceStyle = { CANDLE: 0, OHLC_BAR: 1, RANGE: 2 } as const

export const FrameFlags = {
  HAS_DATA: 1,
  TZ_UNCOVERED: 1 << 1,
  FALLBACK: 1 << 2,
  RANGE_MANUAL: 1 << 3,
} as const

export const Dir = { FLAT: 0, UP: 1, DOWN: 2, MASK: 3 } as const
export const BAR_AGGREGATED = 1 << 2
export const VOLUME_PARTIAL = 1 << 2
export const Crosshair = { V_LINE: 1, H_LINE: 1 << 1, SNAPPED: 1 << 2 } as const

/** LEGEND record word indices (0 or 1 record; its text is in LABELS). */
export const Legend = {
  FIRST_LO: 0,
  FIRST_HI: 1,
  LAST_LO: 2,
  LAST_HI: 3,
  /** u32: direction (close vs open) in bits 0–1, then `LegendFlags`. */
  FLAGS: 4,
  BOX_X: 5,
  BOX_Y: 6,
  BOX_W: 7,
  BOX_H: 8,
} as const

export const LegendFlags = {
  HOVERED: 1 << 2,
  AGGREGATED: 1 << 3,
  VOLUME_PARTIAL: 1 << 4,
  VOLUME_MISSING: 1 << 5,
  SUSPECT: 1 << 6,
  NO_CHANGE: 1 << 7,
  NO_VOLUME_COLUMN: 1 << 8,
} as const

/**
 * EVENT_MARKERS record word indices: `[x, y, size, flags, first, count]` (circle of diameter
 * `size` at (x, y); events `first..first+count`, drawn at the latest member's bar).
 */
export const Marker = { X: 0, Y: 1, SIZE: 2, FLAGS: 3, FIRST: 4, COUNT: 5 } as const

export const MarkerFlags = {
  /** Some member is observed: filled; otherwise hollow (estimates only). */
  OBSERVED: 1,
  /** More than one event (overlapping markers merged). */
  GROUPED: 1 << 1,
  /** In the first empty slot right of the last bar (no time claim). */
  AFTER_LAST_BAR: 1 << 2,
} as const

/** EVENT_TIP record word indices (0 or 1 record; its text is in LABELS as TIP_*). */
export const Tip = {
  FIRST: 0,
  COUNT: 1,
  /** u32: MarkerFlags | TipFlags. */
  FLAGS: 2,
  MARKER_X: 3,
  MARKER_Y: 4,
  MARKER_SIZE: 5,
  BOX_X: 6,
  BOX_Y: 7,
  BOX_W: 8,
  BOX_H: 9,
} as const

/** The pointer is on the marker itself (not just the crosshair's bar). */
export const TipFlags = { POINTER: 1 << 8 } as const

/** LEGEND_BADGE extra values. */
export const Badge = { BARS: 1, PARTIAL_VOLUME: 2, SUSPECT: 3 } as const

export const Label = {
  PRICE_TICK: 1,
  TIME_TICK: 2,
  LAST_PRICE: 3,
  CROSSHAIR_PRICE: 4,
  CROSSHAIR_TIME: 5,
  LEGEND_TITLE: 6,
  LEGEND_KEY: 7,
  /** extra = Dir (color). */
  LEGEND_VALUE: 8,
  /** extra = Badge. */
  LEGEND_BADGE: 9,
  /** Marker glyph (main); extra = 1 when the marker is filled. */
  MARKER_GLYPH: 10,
  /** Tooltip title; extra = 1 observed, 2 estimate only. */
  TIP_TITLE: 11,
  TIP_KEY: 12,
  TIP_VALUE: 13,
  KIND_MASK: 0xff,
  ALIGN_SHIFT: 8,
  ALIGN_LEFT: 0,
  ALIGN_CENTER: 1,
  ALIGN_RIGHT: 2,
  EXTRA_SHIFT: 16,
} as const

/** OHLCV legend label kinds (LEGEND_TITLE..=LEGEND_BADGE). */
export function isLegendLabel(kind: number): boolean {
  return kind >= Label.LEGEND_TITLE && kind <= Label.LEGEND_BADGE
}
/** Event tooltip label kinds (TIP_TITLE..=TIP_VALUE). */
export function isTipLabel(kind: number): boolean {
  return kind >= Label.TIP_TITLE && kind <= Label.TIP_VALUE
}

export const NO_INDEX = 0xffffffff

/** `Changes` bits returned by every core input. */
export const Changes = {
  MAIN_DIRTY: 1,
  OVERLAY_DIRTY: 1 << 1,
  FOLLOW_CHANGED: 1 << 2,
  FALLBACK_CHANGED: 1 << 3,
  MODE_CHANGED: 1 << 4,
  CLAMPED: 1 << 5,
} as const

/** Hit regions (`hit_region`). */
export const Region = { NONE: 0, PLOT: 1, PRICE_AXIS: 2, TIME_AXIS: 3 } as const

export const PriceMode = { LINEAR: 0, LOG: 1, PERCENT: 2 } as const
export type PriceModeId = (typeof PriceMode)[keyof typeof PriceMode];

/** Characters covered by the advance table (0x20..=0x7E). */
export const FIRST_CHAR = 0x20
export const CHAR_COUNT = 0x7e - 0x20 + 1
