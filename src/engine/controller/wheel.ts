// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Wheel/trackpad normalization (approved: vertical zooms, horizontal or shift+wheel pans,
// ctrl+wheel = trackpad pinch). Avoids fragile mouse-vs-trackpad detection: both devices
// zoom with vertical deltas; trackpads pan with horizontal swipes.

export const DOM_DELTA_PIXEL = 0
export const DOM_DELTA_LINE = 1
export const DOM_DELTA_PAGE = 2

/** px per line for deltaMode = LINE (Firefox mouse wheels). */
export const LINE_PX = 16
/** Zoom sensitivity: a 100 px mouse notch ≈ ×0.82 (zoom out) / ×1.22 (zoom in). */
export const WHEEL_ZOOM_K = 0.002
/** Pinch (ctrl+wheel) sensitivity. */
export const PINCH_ZOOM_K = 0.01
/** Per-event zoom factor clamp. */
export const MAX_STEP = 2

export interface WheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  shiftKey: boolean;
}

export type WheelIntent = { kind: "zoom"; factor: number } | { kind: "pan"; dx: number } | null;

export function normalizeWheel(e: WheelLike, pagePx: number): WheelIntent {
  const scale =
    e.deltaMode === DOM_DELTA_LINE ? LINE_PX : e.deltaMode === DOM_DELTA_PAGE ? pagePx : 1
  let dx = e.deltaX * scale
  let dy = e.deltaY * scale
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null
  if (e.shiftKey && !e.ctrlKey && dx === 0) {
    // Shift+wheel: browsers report a vertical wheel; treat it as horizontal.
    dx = dy
    dy = 0
  }
  if (e.ctrlKey) {
    if (dy === 0) return null
    return { kind: "zoom", factor: clampFactor(Math.exp(-dy * PINCH_ZOOM_K)) }
  }
  if (Math.abs(dx) > Math.abs(dy)) {
    // Wheel right/swipe left (dx > 0) shows later bars: content moves left.
    return dx === 0 ? null : { kind: "pan", dx: -dx }
  }
  if (dy === 0) return null
  return { kind: "zoom", factor: clampFactor(Math.exp(-dy * WHEEL_ZOOM_K)) }
}

function clampFactor(f: number): number {
  return Math.min(MAX_STEP, Math.max(1 / MAX_STEP, f))
}

/** Scale around the gesture's initial axis coordinate; limit jumps outside pointer capture. */
export function axisDragFactor(distance: number) {
  return Math.exp(Math.max(-4, Math.min(4, distance * 3)))
}

export function axisFraction(fraction: number) {
  return Math.max(0, Math.min(1, fraction))
}
