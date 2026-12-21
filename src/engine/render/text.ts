// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Chart font + text metrics behind a small interface (ADR-003): the advance table is
// measured once from the *loaded* chart font with kerning off and handed to the core,
// which lays out every label. The renderer only draws strings at the given anchors.

import type { TextMetricsInput } from "../core/chart-core.js"
import { CHAR_COUNT, FIRST_CHAR } from "../core/protocol.js"

/** Self-hosted, subset Noto Sans Regular (web/public/fonts). Default digits are tabular. */
export const CHART_FONT_FAMILY = '"Noto Sans"'
export const CHART_FONT_PX = 11
/** Noto Sans default digit advance: 572 units / 1000 em (verified with fontTools). */
export const NOTO_DIGIT_EM = 0.572

export function chartFont(px: number): string {
  return `${px}px ${CHART_FONT_FAMILY}, system-ui, sans-serif`
}

export interface MeasuredText {
  width: number;
  actualBoundingBoxAscent: number;
  actualBoundingBoxDescent: number;
}

/** Measures `text` in `font` with kerning off. */
export type Measure = (font: string, text: string) => MeasuredText;

export function canvasMeasure(): Measure {
  let ctx: CanvasRenderingContext2D | null = null
  return (font, text) => {
    ctx ??= document.createElement("canvas").getContext("2d")
    if (!ctx) throw new Error("2D canvas unavailable")
    ctx.font = font
    ctx.fontKerning = "none"
    return ctx.measureText(text)
  }
}

export type FontStatus = "pending" | "loaded" | "fallback";

/** True when the measured digit advance matches Noto Sans (not a fallback font). */
export function isChartFontMetrics(m: TextMetricsInput, px = CHART_FONT_PX): boolean {
  const zero = m.advances["0".charCodeAt(0) - FIRST_CHAR]!
  return Math.abs(zero - NOTO_DIGIT_EM * px) < 0.02
}

/** Builds the advance table. Results for the real font are cached per font string. */
const cache = new Map<string, TextMetricsInput>()

export function measureMetrics(measure: Measure, px = CHART_FONT_PX): TextMetricsInput {
  const font = chartFont(px)
  const hit = cache.get(font)
  if (hit) return hit
  const advances = new Float32Array(CHAR_COUNT)
  for (let i = 0; i < CHAR_COUNT; i++) {
    advances[i] = measure(font, String.fromCharCode(FIRST_CHAR + i)).width
  }
  // Labels are digits, capitals and a few lowercase month names.
  const ascent = measure(font, "0123456789ABCDEFGHJKMNOPRSTUVWXYZ").actualBoundingBoxAscent
  const descent = measure(font, "gjpqy,").actualBoundingBoxDescent
  const m = { advances, ascent, descent }
  if (isChartFontMetrics(m, px)) cache.set(font, m)
  return m
}

export interface FontSetLike {
  load(font: string): Promise<unknown>;
  check(font: string): boolean;
  addEventListener(type: "loadingdone", l: () => void, opts?: { signal?: AbortSignal }): void;
}

/**
 * Waits for the chart font, then reports metrics. If the font hasn't loaded after
 * `timeoutMs`, reports metrics of whatever font resolves (status "fallback") so the
 * chart can draw, and re-measures + reports again once the real font arrives.
 */
export class FontGate {
  private readonly abort = new AbortController()
  private status: FontStatus = "pending"
  private timer: ReturnType<typeof setTimeout> | undefined

  private readonly fonts: FontSetLike
  private readonly measure: Measure
  private readonly onMetrics: (m: TextMetricsInput, status: FontStatus) => void
  private readonly timeoutMs: number
  private readonly px: number

  constructor(
    fonts: FontSetLike,
    measure: Measure,
    onMetrics: (m: TextMetricsInput, status: FontStatus) => void,
    timeoutMs = 3000,
    px = CHART_FONT_PX,
  ) {
    this.fonts = fonts
    this.measure = measure
    this.onMetrics = onMetrics
    this.timeoutMs = timeoutMs
    this.px = px
  }

  start(): void {
    const font = chartFont(this.px)
    this.fonts.addEventListener("loadingdone", () => this.tryReal(), {
      signal: this.abort.signal,
    })
    this.timer = setTimeout(() => {
      if (this.status === "pending") this.emit("fallback")
    }, this.timeoutMs)
    this.fonts.load(font).then(
      () => this.tryReal(),
      () => {
        if (this.status === "pending") this.emit("fallback")
      },
    )
  }

  get current(): FontStatus {
    return this.status
  }

  private tryReal(): void {
    if (this.abort.signal.aborted || this.status === "loaded") return
    if (!this.fonts.check(chartFont(this.px))) return
    const m = measureMetrics(this.measure, this.px)
    // `check` is also true when no @font-face matches; trust the measured digits.
    if (isChartFontMetrics(m, this.px)) this.report(m, "loaded")
  }

  private emit(status: FontStatus): void {
    if (this.abort.signal.aborted) return
    this.report(measureMetrics(this.measure, this.px), status)
  }

  private report(m: TextMetricsInput, status: FontStatus): void {
    this.status = status
    if (status === "loaded") clearTimeout(this.timer)
    this.onMetrics(m, status)
  }

  dispose(): void {
    this.abort.abort()
    clearTimeout(this.timer)
  }
}
