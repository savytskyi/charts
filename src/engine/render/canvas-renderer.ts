// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Canvas 2D renderer for protocol v3 (ADR-003/004/005). Two stacked canvases: main (grid,
// volume, price bars, earnings markers, last price, axes) and overlay (crosshair, its labels,
// the OHLCV legend, the event tooltip). Draws
// in device px with an identity transform; rects are grouped by style (one fillStyle per
// group) and drawn with fillRect, never as one big path: filling one path of 2,400 rects
// took ~560 ms in WebKit vs ~2 ms as fillRects (commit C micro-benchmark, M3 Max).
// Translucent groups (volume) never overlap, so the pixels are the same either way.
// Z-order is fixed here, independent of buffer order.

import type { LayerView } from "../core/buffers.js"
import {
  Badge,
  Crosshair,
  Dir,
  Frame,
  isLegendLabel,
  isTipLabel,
  Kind,
  Label,
  MarkerFlags,
  PriceStyle,
  VOLUME_PARTIAL,
} from "../core/protocol.js"
import { backing, bodyLeft, px, span } from "./snap.js"
import { CHART_FONT_FAMILY, CHART_FONT_PX } from "./text.js"
import type { ChartTheme } from "./theme.js"

export interface Renderer {
  /** Sizes both backing stores (clears them). Returns the exact CSS size used. */
  setBacking(cssW: number, cssH: number, dpr: number): { cssW: number; cssH: number };
  drawMain(v: LayerView): void;
  drawOverlay(v: LayerView): void;
  setTheme(t: ChartTheme): void;
}

export class CanvasRenderer implements Renderer {
  private readonly main: CanvasRenderingContext2D
  private readonly overlay: CanvasRenderingContext2D
  private dpr = 1

  private readonly mainCanvas: HTMLCanvasElement
  private readonly overlayCanvas: HTMLCanvasElement
  private theme: ChartTheme

  constructor(mainCanvas: HTMLCanvasElement, overlayCanvas: HTMLCanvasElement, theme: ChartTheme) {
    this.mainCanvas = mainCanvas
    this.overlayCanvas = overlayCanvas
    this.theme = theme

    const m = mainCanvas.getContext("2d", { alpha: false })
    const o = overlayCanvas.getContext("2d")
    if (!m || !o) throw new Error("2D canvas unavailable")
    this.main = m
    this.overlay = o
  }

  setTheme(t: ChartTheme): void {
    this.theme = t
  }

  setBacking(cssW: number, cssH: number, dpr: number): { cssW: number; cssH: number } {
    const b = backing(cssW, cssH, dpr)
    this.dpr = dpr
    for (const c of [this.mainCanvas, this.overlayCanvas]) {
      // One reset suffices for a one-axis resize. The public method also clears
      // an already correctly sized canvas, so reset width once in that case.
      if (c.width !== b.devW || c.height === b.devH) c.width = b.devW
      if (c.height !== b.devH) c.height = b.devH
      c.style.width = `${b.cssW}px`
      c.style.height = `${b.cssH}px`
    }
    return { cssW: b.cssW, cssH: b.cssH }
  }

  private textSetup(ctx: CanvasRenderingContext2D): void {
    ctx.font = `${CHART_FONT_PX * this.dpr}px ${CHART_FONT_FAMILY}`
    ctx.fontKerning = "none"
    ctx.textBaseline = "alphabetic"
  }

  drawMain(v: LayerView): void {
    const ctx = this.main
    const t = this.theme
    const d = v.frameF(Frame.DPR)
    this.dpr = d
    const f = v.f32
    const u = v.u32
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = t.background
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)

    const plotW = px(v.frameF(Frame.PLOT_W), d)
    const plotH = px(v.frameF(Frame.PLOT_H), d)
    const body = v.frameU(Frame.BODY_WIDTH_DEV)
    const style = v.frameU(Frame.PRICE_STYLE)
    const half = (body - 1) / 2

    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, plotW, plotH)
    ctx.clip()

    // Grid.
    ctx.fillStyle = t.grid
    for (let i = 0, n = v.count(Kind.GRID_H); i < n; i++) {
      ctx.fillRect(0, px(f[v.rec(Kind.GRID_H, i)]!, d), plotW, 1)
    }
    for (let i = 0, n = v.count(Kind.GRID_V); i < n; i++) {
      ctx.fillRect(px(f[v.rec(Kind.GRID_V, i)]!, d), 0, 1, plotH)
    }

    // Volume: one group per style (up, down, partial).
    const base = v.frameF(Frame.VOLUME_BASE_Y)
    const nVol = v.count(Kind.VOLUME)
    for (const [want, color] of [
      [Dir.UP, t.volumeUp],
      [Dir.DOWN, t.volumeDown],
      [-1, t.volumePartial],
    ] as const) {
      ctx.fillStyle = color
      for (let i = 0; i < nVol; i++) {
        const w = v.rec(Kind.VOLUME, i)
        const flags = u[w + 2]!
        const partial = (flags & VOLUME_PARTIAL) !== 0
        const dir = (flags & Dir.MASK) === Dir.DOWN ? Dir.DOWN : Dir.UP
        if (want === -1 ? !partial : partial || dir !== want) continue
        const [top, h] = span(f[w + 1]!, base, d)
        ctx.fillRect(bodyLeft(f[w]!, body, d), top, body, h)
      }
    }

    // Price bars: per direction, wicks/lines then bodies/ticks.
    const nBars = v.count(Kind.PRICE_BARS)
    for (const want of [Dir.UP, Dir.DOWN] as const) {
      ctx.fillStyle = want === Dir.UP ? t.up : t.down
      for (let i = 0; i < nBars; i++) {
        const w = v.rec(Kind.PRICE_BARS, i)
        const dir = (u[w + 5]! & Dir.MASK) === Dir.DOWN ? Dir.DOWN : Dir.UP
        if (dir !== want) continue
        const x = f[w]!
        const c = px(x, d)
        const [wt, wh] = span(f[w + 2]!, f[w + 3]!, d) // high .. low
        ctx.fillRect(c, wt, 1, wh)
        if (style === PriceStyle.CANDLE) {
          const [bt, bh] = span(f[w + 1]!, f[w + 4]!, d) // open .. close
          ctx.fillRect(c - half, bt, body, bh)
        } else if (style === PriceStyle.OHLC_BAR && half > 0) {
          ctx.fillRect(c - half, px(f[w + 1]!, d), half, 1) // open tick (left)
          ctx.fillRect(c + 1, px(f[w + 4]!, d), half, 1) // close tick (right)
        }
      }
    }

    // Earnings markers (few): circles, filled when observed, hollow for estimates only.
    const nMarkers = v.count(Kind.EVENT_MARKERS)
    for (let i = 0; i < nMarkers; i++) {
      const m = v.marker(i)
      this.markerPath(ctx, m.x, m.y, m.size, d)
      if (m.flags & MarkerFlags.OBSERVED) {
        ctx.fillStyle = t.eventFill
        ctx.fill()
      } else {
        ctx.fillStyle = t.background
        ctx.fill()
        ctx.lineWidth = Math.max(1, Math.round(d))
        ctx.strokeStyle = t.eventFill
        ctx.stroke()
      }
    }
    if (nMarkers > 0) this.drawLabels(ctx, v, (k) => k === Label.MARKER_GLYPH)

    // Last-price line.
    if (v.count(Kind.LAST_PRICE) > 0) {
      const w = v.rec(Kind.LAST_PRICE, 0)
      ctx.fillStyle = (u[w + 1]! & Dir.MASK) === Dir.DOWN ? t.down : t.up
      const y = px(f[w]!, d)
      for (let x = 0; x < plotW; x += 6) ctx.fillRect(x, y, Math.min(3, plotW - x), 1)
    }
    ctx.restore()

    // Axes.
    const ax = px(v.frameF(Frame.PRICE_AXIS_X), d)
    const ty = px(v.frameF(Frame.TIME_AXIS_Y), d)
    ctx.fillStyle = t.axisBackground
    ctx.fillRect(ax, 0, ctx.canvas.width - ax, ctx.canvas.height)
    ctx.fillRect(0, ty, ctx.canvas.width, ctx.canvas.height - ty)
    ctx.fillStyle = t.axisBorder
    ctx.fillRect(ax, 0, 1, ty)
    ctx.fillRect(0, ty, ax + 1, 1)

    this.drawLabels(ctx, v, (k) => k !== Label.MARKER_GLYPH)
  }

  /** Circle path of diameter `size` CSS px centered on (x, y), snapped to device px. */
  private markerPath(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    d: number,
  ): void {
    ctx.beginPath()
    ctx.arc(Math.round(x * d), Math.round(y * d), (size * d) / 2, 0, 2 * Math.PI)
  }

  drawOverlay(v: LayerView): void {
    const ctx = this.overlay
    const t = this.theme
    const d = v.frameF(Frame.DPR)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    if (v.count(Kind.CROSSHAIR) > 0) {
      const w = v.rec(Kind.CROSSHAIR, 0)
      const flags = v.u32[w + 2]!
      const plotW = px(v.frameF(Frame.PLOT_W), d)
      const plotH = px(v.frameF(Frame.PLOT_H), d)
      ctx.fillStyle = t.crosshair
      if (flags & Crosshair.V_LINE) {
        const x = px(v.f32[w]!, d)
        for (let y = 0; y < plotH; y += 6) ctx.fillRect(x, y, 1, Math.min(3, plotH - y))
      }
      if (flags & Crosshair.H_LINE) {
        const y = px(v.f32[w + 1]!, d)
        for (let x = 0; x < plotW; x += 6) ctx.fillRect(x, y, Math.min(3, plotW - x), 1)
      }
    }
    // Legend and tooltip are clipped to the plot; crosshair labels sit on the axes.
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, px(v.frameF(Frame.PLOT_W), d), px(v.frameF(Frame.PLOT_H), d))
    ctx.clip()
    this.drawLabels(ctx, v, isLegendLabel)
    const tip = v.tip()
    if (tip) {
      // Ring around the hovered marker, then the backdrop, then its text.
      this.markerPath(ctx, tip.markerX, tip.markerY, tip.markerSize + 4, d)
      ctx.lineWidth = Math.max(1, Math.round(d))
      ctx.strokeStyle = t.eventRing
      ctx.stroke()
      const [x0, w] = span(tip.boxX, tip.boxX + tip.boxW, d)
      const [y0, h] = span(tip.boxY, tip.boxY + tip.boxH, d)
      ctx.fillStyle = t.tipBorder
      ctx.fillRect(x0, y0, w, h)
      ctx.fillStyle = t.tipBackground
      ctx.fillRect(x0 + 1, y0 + 1, w - 2, h - 2)
      this.drawLabels(ctx, v, isTipLabel)
    }
    ctx.restore()
    this.drawLabels(ctx, v, (k) => !isLegendLabel(k) && !isTipLabel(k))
  }

  /** Draws the labels whose kind `pick` accepts. */
  private drawLabels(
    ctx: CanvasRenderingContext2D,
    v: LayerView,
    pick: (kind: number) => boolean,
  ): void {
    const t = this.theme
    const d = this.dpr
    const n = v.count(Kind.LABELS)
    if (n === 0) return
    this.textSetup(ctx)
    for (let i = 0; i < n; i++) {
      const style = v.u32[v.rec(Kind.LABELS, i) + 8]!
      const kind = style & Label.KIND_MASK
      if (!pick(kind)) continue
      const l = v.label(i)
      const align = (l.style >> Label.ALIGN_SHIFT) & 3
      const extra = l.style >> Label.EXTRA_SHIFT
      let bg: string | null = null
      let fg = t.axisText
      if (kind === Label.LEGEND_TITLE) {
        fg = t.legendTitle
      } else if (kind === Label.LEGEND_KEY) {
        fg = t.legendKey
      } else if (kind === Label.LEGEND_VALUE) {
        const dir = extra & Dir.MASK
        fg = dir === Dir.UP ? t.up : dir === Dir.DOWN ? t.down : t.legendFlat
      } else if (kind === Label.LEGEND_BADGE) {
        fg = extra === Badge.SUSPECT ? t.warning : t.legendBadge
      } else if (kind === Label.LAST_PRICE) {
        const dir = (l.style >> Label.EXTRA_SHIFT) & Dir.MASK
        bg = dir === Dir.DOWN ? t.down : t.up
        fg = t.lastPriceText
      } else if (kind === Label.MARKER_GLYPH) {
        fg = extra === 1 ? t.eventText : t.eventFill
      } else if (kind === Label.TIP_TITLE) {
        fg = extra === 2 ? t.eventFill : t.tipTitle
      } else if (kind === Label.TIP_KEY) {
        fg = t.legendKey
      } else if (kind === Label.TIP_VALUE) {
        fg = t.tipTitle
      } else if (kind === Label.CROSSHAIR_PRICE || kind === Label.CROSSHAIR_TIME) {
        bg = t.crosshairLabelBg
        fg = t.crosshairLabelText
      }
      if (bg) {
        const [x0, w] = span(l.boxX, l.boxX + l.boxW, d)
        const [y0, h] = span(l.boxY, l.boxY + l.boxH, d)
        ctx.fillStyle = bg
        ctx.fillRect(x0, y0, w, h)
      }
      ctx.fillStyle = fg
      ctx.textAlign =
        align === Label.ALIGN_CENTER ? "center" : align === Label.ALIGN_RIGHT ? "right" : "left"
      ctx.fillText(l.text, Math.round(l.x * d), Math.round(l.y * d))
    }
  }
}
