// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Device-pixel snapping (ADR-003). Inputs are CSS px from the core; outputs are
// integer device px, so 1-px lines and candle bodies never straddle two pixels.

/** Device column/row containing CSS coordinate `v` (where a 1-px line is drawn). */
export function px(v: number, dpr: number): number {
  return Math.floor(v * dpr)
}

/** Integer device span [start, start + size) between CSS coords `a` and `b`, at least 1 px. */
export function span(a: number, b: number, dpr: number): [start: number, size: number] {
  const lo = Math.round(Math.min(a, b) * dpr)
  const hi = Math.round(Math.max(a, b) * dpr)
  return [lo, Math.max(1, hi - lo)]
}

/** Left device column of an odd-width body centered on the 1-px wick at CSS `x`. */
export function bodyLeft(x: number, bodyWidthDev: number, dpr: number): number {
  return px(x, dpr) - (bodyWidthDev - 1) / 2
}

/**
 * Backing-store size for a CSS box: integer device px, plus the CSS size that
 * maps exactly onto it (so CSS px × dpr lands on whole device pixels).
 */
export function backing(
  cssW: number,
  cssH: number,
  dpr: number,
): { devW: number; devH: number; cssW: number; cssH: number } {
  const devW = Math.max(0, Math.round(cssW * dpr))
  const devH = Math.max(0, Math.round(cssH * dpr))
  return { devW, devH, cssW: devW / dpr, cssH: devH / dpr }
}
