// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { CHART_COLORS } from '../core/theme.js'
import { sizeLayer } from '../engine/render/canvas-layer.js'
import { bubbleRadius, intensity, milliseconds, number, plot, priceRange, type Heatmap, type LiveDepth, type Range, type Trade, type WallMarker } from './viewport.js'

import { intradayTimeTicks } from '../core/time.js'
import { drawTimeTickLabels, niceTicks } from '../engine/render/ticks.js'
export type Display = { logarithmic: boolean; intensity: number; contrast: number; minimum: number; overlay: 'last' | 'midpoint' | 'quotes' | 'candles' | 'none'; bubbles: boolean }

export type DepthView = { time?: Range; prices?: Range }
export type DepthOverlay = (context: CanvasRenderingContext2D, axes: {
  x: (utcMilliseconds: number) => number
  y: (price: number) => number
  time: Range
  prices: Range
  area: ReturnType<typeof plot>
  color: (token: string, alpha?: number) => string
}) => void
export interface DepthRasterOptions {
  timeZone?: string
  reference?: number
  /** Planar normalized intensities in [0, 1] instead of quantities. */
  precolored?: boolean
  opacity?: number
}

const rasters = new WeakMap<Float32Array, { key: string; canvas: HTMLCanvasElement }>()

function heatmapRaster(values: Float32Array, columns: number, rows: number, display: Display, bid: boolean, reference: number | undefined, precolored: boolean) {
  const key = [display.intensity, display.logarithmic, display.contrast, columns, rows, bid, reference, precolored].join(':')
  const cached = rasters.get(values)
  if (cached?.key === key) return cached.canvas
  const cells = rows * columns
  const ceiling = (precolored ? 1 : reference ?? depthReference(values, .99)) / display.intensity
  const raster = document.createElement('canvas')
  raster.width = columns
  raster.height = rows
  const layer = raster.getContext('2d')
  if (!layer) return raster
  const image = layer.createImageData(columns, rows)
  const channels = [[22, 185, 218], bid ? [250, 139, 66] : [250, 168, 60]]
  for (let i = 0; i < cells; i++) {
    const a = precolored ? values[i] : intensity(values[i], ceiling, display.logarithmic, display.contrast)
    const b = precolored ? values[cells + i] : intensity(values[cells + i], ceiling, display.logarithmic, display.contrast)
    const alpha = Math.max(a, b)
    if (!alpha) continue
    for (let c = 0; c < 3; c++) image.data[4 * i + c] = (channels[0][c] * a + channels[1][c] * b) / (a + b)
    image.data[4 * i + 3] = 255 * alpha
  }
  layer.putImageData(image, 0, 0)
  rasters.set(values, { key, canvas: raster })
  return raster
}

export function depthReference(values: Float32Array, percentile = .98) {
  const positive = values.filter(value => Number.isFinite(value) && value > 0).sort()
  return positive[Math.min(positive.length - 1, Math.max(0, Math.floor((positive.length - 1) * percentile)))] || 1
}

export function drawDepth(canvas: HTMLCanvasElement, data: Heatmap, values: Float32Array | undefined, display: Display, live?: LiveDepth, wall?: WallMarker, view?: DepthView, overlay?: DepthOverlay,
  { timeZone = 'UTC', reference, precolored = false, opacity = 1 }: DepthRasterOptions = {}) {
  const box = canvas.getBoundingClientRect()
  const ctx = canvas.getContext('2d')
  if (!ctx || box.width < 120) return
  sizeLayer(ctx, box.width, box.height, window.devicePixelRatio || 1)
  const area = plot(box.width, box.height)
  const { left, top, width, height } = area
  const css = getComputedStyle(canvas)
  const semantic = { positive: CHART_COLORS.positive, negative: CHART_COLORS.negative, amber: CHART_COLORS.amber }
  const defaults: Record<string, string> = {
    ink: '17 18 20', panel: '24 26 29', edge: '43 46 50', subtle: '201 205 211', foreground: '229 231 235', accent: '56 189 248', muted: '156 163 175',
  }
  const color = (token: string, alpha = 1) => {
    const fixed = semantic[token as keyof typeof semantic]
    return fixed ? fixed + Math.round(255 * alpha).toString(16).padStart(2, '0')
      : `rgb(${css.getPropertyValue('--color-' + token).trim() || defaults[token]} / ${alpha})`
  }
  const dataStart = milliseconds(data.start_ns)
  const dataEnd = milliseconds(data.end_ns)
  const [start, end] = view?.time ?? [dataStart, dataEnd]
  const span = end - start
  const timeX = (stamp: number) => left + (stamp - start) / span * width
  const timeAt = (seconds: number) => dataStart + seconds * 1000
  const dataPrices = priceRange(data) ?? [0, 1]
  const [low, high] = view?.prices ?? dataPrices
  const y = (price: number) => top + (high - price) / (high - low) * height

  ctx.fillStyle = color('ink')
  ctx.fillRect(left, top, width, height)
  ctx.save()
  ctx.beginPath()
  ctx.rect(left, top, width, height)
  ctx.clip()
  for (const kind of ['preparing', 'unavailable'] as const) {
    ctx.fillStyle = color(kind === 'preparing' ? 'amber' : 'negative', .17)
    for (const [a, b] of data.coverage[kind]) ctx.fillRect(timeX(milliseconds(a)), top, timeX(milliseconds(b)) - timeX(milliseconds(a)), height)
  }
  for (const [a, b] of data.depth ?? []) {
    ctx.fillStyle = color('panel')
    ctx.fillRect(timeX(milliseconds(a)), top, timeX(milliseconds(b)) - timeX(milliseconds(a)), height)
  }
  if (values && data.rows) {
    const raster = heatmapRaster(values, data.columns, data.rows, display, data.channels?.[0] === 'bid', reference, precolored)
    ctx.save()
    ctx.beginPath()
    for (const [a, b] of data.depth ?? []) ctx.rect(timeX(milliseconds(a)), top, timeX(milliseconds(b)) - timeX(milliseconds(a)), height)
    ctx.clip()
    ctx.imageSmoothingEnabled = false
    const x = timeX(dataStart)
    const rasterTop = y(dataPrices[1])
    ctx.globalAlpha = opacity
    ctx.drawImage(raster, x, rasterTop, timeX(dataEnd) - x, y(dataPrices[0]) - rasterTop)
    ctx.restore()
  }
  ctx.fillStyle = color('negative', .2)
  for (const [a, b] of data.gaps ?? []) {
    ctx.fillRect(timeX(milliseconds(a)), top, timeX(milliseconds(b)) - timeX(milliseconds(a)), height)
  }
  ctx.fillStyle = color('amber', .75)
  for (const [a, b] of data.partial_columns ?? []) {
    ctx.fillRect(timeX(milliseconds(a)), top, timeX(milliseconds(b)) - timeX(milliseconds(a)), 3)
  }
  for (const [intervals, token] of [
    [data.book_coverage?.verified, 'positive'],
    [data.book_coverage?.unchanged, 'accent'],
  ] as const) {
    ctx.fillStyle = color(token, .8)
    for (const [a, b] of intervals ?? []) {
      ctx.fillRect(timeX(milliseconds(a)), top + height - 3, timeX(milliseconds(b)) - timeX(milliseconds(a)), 3)
    }
  }

  function trace(points: ([number, number] | null)[], stroke: string, maxGap = data.bin_seconds * 1.5) {
    if (!ctx) return
    ctx.strokeStyle = stroke
    ctx.fillStyle = stroke
    ctx.lineWidth = 1.2
    ctx.beginPath()
    let last = -Infinity
    for (const point of points) {
      if (!point) {
        last = -Infinity
        continue
      }
      const [seconds, price] = point
      const x = timeX(timeAt(seconds))
      if (seconds - last <= maxGap && !data.gaps?.some(([a, b]) =>
        milliseconds(a) < timeAt(seconds) && milliseconds(b) > timeAt(last))) ctx.lineTo(x, y(price))
      else {
        ctx.moveTo(x, y(price))
        ctx.fillRect(x - 1, y(price) - 1, 2, 2)
      }
      last = seconds
    }
    ctx.stroke()
  }
  if (display.overlay === 'last') trace(data.last ?? [], color('foreground'))
  if (display.overlay === 'midpoint' || display.overlay === 'quotes') {
    const quotes = data.quotes ?? []
    const maxGap = (data.quote_seconds ?? data.bin_seconds) * 1.5
    if (display.overlay === 'midpoint') trace(quotes.map(([t, b, a]) => b == null || a == null || Number(a) < Number(b) ? null : [t, (Number(b) + Number(a)) / 2]), color('foreground'), maxGap)
    else {
      trace(quotes.map(([t, b]) => b == null ? null : [t, Number(b)]), color('positive'), maxGap)
      trace(quotes.map(([t, , a]) => a == null ? null : [t, Number(a)]), color('negative'), maxGap)
    }
  }
  if (display.overlay === 'candles') {
    const halfWidth = Math.max(1, Math.min(7, width * data.bin_seconds * 400 / span))
    for (const [seconds, open, high, low, close] of data.candles ?? []) {
      const x = timeX(timeAt(seconds))
      const [top, bottom] = [y(Math.max(open, close)), y(Math.min(open, close))]
      ctx.fillStyle = color(close >= open ? 'positive' : 'negative')
      ctx.fillRect(x - .5, y(Math.max(high, open, close)), 1, y(Math.min(low, open, close)) - y(Math.max(high, open, close)))
      ctx.fillRect(x - halfWidth, top, 2 * halfWidth, Math.max(1, bottom - top))
    }
  }
  if (display.bubbles) {
    const historical = data.trade_points ?? []
    let lastPrint: [number, number] | null = null
    if (live?.trades?.length && data.last) {
      for (let i = data.last.length - 1; i >= 0 && !lastPrint; i--) lastPrint = data.last[i]
    }
    const trades: Trade[] = live?.trades?.length ? [...historical, ...live.trades.flatMap((trade): Trade[] => {
      const seconds = (trade.time_us / 1000 - dataStart) / 1000
      return seconds > (lastPrint?.[0] ?? 0)
        ? [[seconds, trade.price, trade.side === 'buy' ? 1 : trade.side === 'sell' ? 0 : 2, trade.quantity]] : []
    })] : historical
    let reference = 1e-12
    for (const trade of trades) reference = Math.max(reference, trade[3])
    const colors = [color('negative', .7), color('positive', .7), '#b59bedd0']
    for (const [seconds, price, side, quantity] of trades) {
      const stamp = timeAt(seconds)
      if (stamp < start || stamp >= end || price < low || price > high || quantity < display.minimum) continue
      ctx.fillStyle = colors[side]
      ctx.beginPath()
      ctx.arc(timeX(stamp), y(price), bubbleRadius(quantity, reference), 0, Math.PI * 2)
      ctx.fill()
    }
  }

  const book = live?.book
  if (book && Date.now() - book.time_ms < 15_000 && book.time_ms > start) {
    const x = timeX(book.time_ms)
    for (const [levels, token] of [[book.bids, 'positive'], [book.asks, 'negative']] as const) {
      ctx.fillStyle = color(token, .8)
      for (const [price] of levels) ctx.fillRect(x - 1, y(price) - 1, 3, 2)
    }
  }
  if (wall) {
    const at = (stamp: string) => timeX(milliseconds(stamp))
    ctx.strokeStyle = color(wall.side === 'bid' ? 'positive' : 'negative')
    ctx.fillStyle = ctx.strokeStyle
    ctx.setLineDash([6, 4])
    ctx.beginPath()
    ctx.moveTo(at(wall.appeared), y(wall.price))
    ctx.lineTo(at(wall.last), y(wall.price))
    ctx.stroke()
    ctx.setLineDash([])
    for (const stamp of [wall.signal, wall.hit]) if (stamp) {
      ctx.beginPath()
      ctx.arc(at(stamp), y(wall.price), 4, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  if (overlay) {
    ctx.save()
    try {
      overlay(ctx, { x: timeX, y, time: [start, end], prices: [low, high], area, color })
    } finally {
      ctx.restore()
    }
  }
  ctx.restore()

  ctx.strokeStyle = color('edge')
  ctx.strokeRect(left, top, width, height)
  ctx.fillStyle = color('subtle')
  ctx.font = '11px system-ui'
  drawTimeTickLabels(ctx, intradayTimeTicks(start, end, width, timeZone), timeX, left, width, top + height, top + height + 18)
  if (priceRange(data) || view?.prices) {
    for (const price of niceTicks(low, high, Math.max(2, Math.floor(height / 55)))) {
      const label = number.format(price)
      ctx.textAlign = 'right'
      ctx.fillText(label, left - 6, y(price) + 4, left - 9)
      ctx.textAlign = 'left'
      ctx.fillText(label, left + width + 6, y(price) + 4, box.width - left - width - 9)
    }
  }
}
