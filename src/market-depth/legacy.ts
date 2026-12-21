// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { drawDepth, type Display } from './canvas.js'
import { milliseconds, type Heatmap, type WallMarker } from './viewport.js'

export type LegacyDepthFrame = Pick<Heatmap,
  'start_ns' | 'end_ns' | 'range_start_ns' | 'range_end_ns' | 'bin_seconds' | 'columns' |
  'progress' | 'coverage' | 'rows' | 'low_tick' | 'tick_stride' | 'tick_size' | 'depth' | 'market' | 'last'> & {
  ceiling?: number
  pixels?: string
  trades?: [column: number, row: number, side: number, quantity: number][]
}

const prepared = new WeakMap<LegacyDepthFrame, { data: Heatmap; values?: Float32Array }>()
const display: Display = { logarithmic: true, intensity: 1, contrast: 1, minimum: 0, overlay: 'last', bubbles: true }

export function prepareLegacyDepth(frame: LegacyDepthFrame) {
  const cached = prepared.get(frame)
  if (cached) return cached
  const { pixels, trades, ceiling: _ceiling, ...depth } = frame
  const rows = depth.rows ?? 0
  const columns = depth.columns
  const cells = rows * columns
  const low = depth.low_tick ?? 0
  const stride = depth.tick_stride ?? 1
  const tick = depth.tick_size ?? 1
  const values = pixels && cells ? new Float32Array(cells * 2) : undefined
  if (pixels && values) {
    const bytes = atob(pixels)
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const input = (row * columns + column) * 2
        if (input + 1 >= bytes.length) break
        const output = (rows - 1 - row) * columns + column
        values[output] = bytes.charCodeAt(input) / 255
        values[output + cells] = bytes.charCodeAt(input + 1) / 255
      }
    }
  }
  const last: Heatmap['last'] = []
  const start = milliseconds(depth.start_ns)
  const market = depth.market ?? []
  let segment = 0
  for (const point of depth.last ?? []) {
    if (!point) {
      last.push(null)
      continue
    }
    const time = start + point[0] * 1000
    const previous = segment
    while (market[segment] && milliseconds(market[segment][1]) <= time) segment++
    if (previous !== segment) last.push(null)
    if (market[segment] && milliseconds(market[segment][0]) <= time) last.push(point)
  }
  const data: Heatmap = { ...depth, last, channels: ['verified', 'partial'],
    trade_points: trades?.map(([column, row, side, quantity]) =>
      [(column + .5) * depth.bin_seconds, (low + row * stride) * tick, side, quantity]) }
  const result = { data, values }
  prepared.set(frame, result)
  return result
}

export function drawLegacyDepth(canvas: HTMLCanvasElement, frame: LegacyDepthFrame, wall?: WallMarker) {
  const { data, values } = prepareLegacyDepth(frame)
  drawDepth(canvas, data, values, display, undefined, wall, undefined, undefined, { precolored: true })
}
