// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { CHART_COLORS } from '../core/theme.js'

type Epoch = string | number
type Interval = [Epoch, Epoch]
type Coverage = { ready: number; preparing: number; unavailable: number }
export type LegacyDepthFrame = {
  start_ns: Epoch; end_ns: Epoch; range_start_ns: Epoch; range_end_ns: Epoch
  bin_seconds: number; columns: number; progress: Coverage; coverage: Record<keyof Coverage, Interval[]>
  rows?: number; low_tick?: number; tick_stride?: number; tick_size?: number; ceiling?: number
  pixels?: string; depth?: Interval[]; market?: Interval[]
  last?: ([number, number] | null)[]; trades?: [number, number, number, number][]
}
export type WallMarker = { appeared: string; signal: string; last: string; hit?: string; price: number; side: 'bid' | 'ask' }
const UTC = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
const axisPrice = new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 })

export function drawLegacyDepth(canvas: HTMLCanvasElement, data: LegacyDepthFrame, wall?: WallMarker) {
  const box = canvas.getBoundingClientRect()
  const ratio = window.devicePixelRatio || 1
  canvas.width = Math.round(box.width * ratio)
  canvas.height = Math.round(box.height * ratio)
  const ctx = canvas.getContext('2d')
  if (!ctx || box.width < 100) return
  ctx.scale(ratio, ratio)
  const left = 5, top = 10, width = box.width - 80, height = box.height - 42
  const start = Number(data.start_ns)
  const span = Number(data.end_ns) - start
  const timeX = (ns: Epoch) => left + (Number(ns) - start) / span * width
  const rows = data.rows ?? 1
  const stride = data.tick_stride ?? 1
  const low = data.low_tick ?? 0
  const tick = data.tick_size ?? 1
  const rowY = (row: number) => top + (1 - (row + .5) / rows) * height
  const timeOfColumn = (column: number) => start + (column + .5) * data.bin_seconds * 1e9
  const clip = (intervals: Interval[]) => {
    ctx.beginPath()
    for (const [a, b] of intervals) ctx.rect(timeX(a), top, timeX(b) - timeX(a), height)
    ctx.clip()
  }

  ctx.fillStyle = CHART_COLORS.ink
  ctx.fillRect(left, top, width, height)
  for (const kind of ['preparing', 'unavailable'] as const) {
    ctx.fillStyle = kind === 'preparing' ? '#382c19' : '#382332'
    for (const [a, b] of data.coverage[kind]) ctx.fillRect(timeX(a), top, timeX(b) - timeX(a), height)
  }

  if (data.pixels) {
    const raster = document.createElement('canvas')
    raster.width = data.columns
    raster.height = rows
    const rasterContext = raster.getContext('2d')
    if (!rasterContext) return
    const bytes = atob(data.pixels)
    const pixels = rasterContext.createImageData(data.columns, rows)
    for (let i = 0; i < bytes.length / 2; i++) {
      const known = bytes.charCodeAt(2 * i) / 255
      const partial = bytes.charCodeAt(2 * i + 1) / 255
      pixels.data[4 * i] = 9 + Math.max(245 * known ** 2, 145 * partial)
      pixels.data[4 * i + 1] = 15 + Math.max(190 * known, 83 * partial)
      pixels.data[4 * i + 2] = 26 + Math.max(223 * known * (1 - known * .72), 35 * partial)
      pixels.data[4 * i + 3] = 255
    }
    rasterContext.putImageData(pixels, 0, 0)
    ctx.save()
    clip(data.depth ?? [])
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(raster, left, top, width, height)
    ctx.restore()

    ctx.save()
    clip(data.market ?? [])
    ctx.strokeStyle = '#f1f5f9'
    ctx.lineWidth = 1.15
    ctx.beginPath()
    let previous: number | null = null
    let segment = 0
    const market = data.market ?? []
    data.last?.forEach((point) => {
      if (!point) {
        previous = null
        return
      }
      const [offset, price] = point
      const time = start + offset * 1e9
      while (market[segment] && Number(market[segment][1]) <= time) {
        segment++
        previous = null
      }
      const x = timeX(time)
      const y = rowY((price - low) / stride)
      if (previous !== null) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
      previous = price
    })
    ctx.stroke()
    ctx.restore()
    ctx.save()
    ctx.beginPath()
    ctx.rect(left, top, width, height)
    ctx.clip()
    for (const [column, row, side, quantity] of data.trades ?? []) {
      ctx.fillStyle = ['#fa8aa1bb', '#71edb9bb', '#c4b5fdaa'][side]
      ctx.beginPath()
      ctx.arc(timeX(timeOfColumn(column)), rowY(row), Math.min(7, 1 + .65 * Math.log1p(quantity)), 0, 2 * Math.PI)
      ctx.fill()
    }
    ctx.restore()
  }

  if (wall && data.pixels) {
    const row = (wall.price / tick - low) / stride
    if (row >= -.5 && row < rows - .5) {
      const y = rowY(row)
      const signalX = timeX(wall.signal)
      ctx.save()
      ctx.beginPath()
      ctx.rect(left, top, width, height)
      ctx.clip()
      ctx.strokeStyle = wall.side === 'bid' ? '#6ee7b7' : '#fda4af'
      ctx.fillStyle = ctx.strokeStyle
      ctx.lineWidth = 2
      ctx.setLineDash([6, 4])
      ctx.beginPath()
      ctx.moveTo(timeX(wall.appeared), y)
      ctx.lineTo(timeX(wall.last), y)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.beginPath()
      ctx.arc(signalX, y, 4, 0, 2 * Math.PI)
      ctx.fill()
      if (wall.hit) {
        const x = timeX(wall.hit)
        ctx.beginPath()
        ctx.moveTo(x, y - 6)
        ctx.lineTo(x + 6, y)
        ctx.lineTo(x, y + 6)
        ctx.lineTo(x - 6, y)
        ctx.closePath()
        ctx.stroke()
      }
      ctx.restore()
    }
  }

  ctx.strokeStyle = CHART_COLORS.edge
  ctx.strokeRect(left, top, width, height)
  ctx.fillStyle = CHART_COLORS.text
  ctx.font = '11px system-ui'
  ctx.textAlign = 'center'
  const ticks = Math.max(2, Math.floor(width / 120))
  for (let i = 0; i < ticks; i++) {
    const portion = i / (ticks - 1)
    ctx.textAlign = i === 0 ? 'left' : i === ticks - 1 ? 'right' : 'center'
    ctx.fillText(UTC.format(new Date((start + span * portion) / 1e6)), left + width * portion, top + height + 19)
  }
  ctx.textAlign = 'left'
  if (data.pixels) {
    for (let i = 0; i <= 5; i++) {
      const row = Math.round((rows - 1) * i / 5)
      ctx.fillText(axisPrice.format((low + row * stride) * tick), left + width + 7, rowY(row) + 4)
    }
  }
}
