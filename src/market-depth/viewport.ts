// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

export type Epoch = string | number
export type Interval = [Epoch, Epoch]
export type Coverage = { ready: number; preparing: number; unavailable: number }
export type Trade = [seconds: number, price: number, side: number, quantity: number]
export type Level = { price: number | string; quantity: number | string; base_quantity?: number | null }
export type Profile = { timestamp_ms: number; bids: Level[]; asks: Level[] }
export type LiveDepth = {
  book?: { time_ms: number; bids: [number, number][]; asks: [number, number][] } | null
  trades?: { time_us: number; price: number; side: string; quantity: number }[]
}
export type Heatmap = {
  start_ns: Epoch; end_ns: Epoch; range_start_ns: Epoch; range_end_ns: Epoch
  bin_seconds: number; columns: number; progress: Coverage; coverage: Record<keyof Coverage, Interval[]>
  rows?: number; low_tick?: number; tick_stride?: number; tick_size?: number
  low_price?: number | null; price_step?: number | null
  quantity_unit?: string; price_unit?: string; aggregation?: string
  gaps?: [Epoch, Epoch, string][]; trade_coverage?: [string, Interval[]][]; trade_pending?: Interval[]; base_unit?: string; channels?: string[]; depth?: Interval[]; market?: Interval[]
  last?: ([number, number] | null)[]; trade_points?: Trade[]
  quotes?: (readonly [number, number | string | null, number | string | null])[]; quote_seconds?: number
  candles?: (readonly [seconds: number, open: number, high: number, low: number, close: number])[]
  trade_cells_omitted?: number; trade_bin_seconds?: number; profile?: Profile | null
}
export type WallMarker = { appeared: string; signal: string; last: string; hit?: string; price: number; side: 'bid' | 'ask' }
export type Range = [number, number]
export type PlotPoint = { x: number; y: number }
export const day = 86_400_000
export const milliseconds = (ns: Epoch) => Number(ns) / 1e6
export const number = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 9 })
export const iso = (stamp: number) => new Date(Math.round(stamp)).toISOString()

export async function decodeQuantities(encoded?: string) {
  if (!encoded) return undefined
  const buffer = Uint8Array.from(atob(encoded), character => character.charCodeAt(0)).buffer
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))
  const decoded = await new Response(stream).arrayBuffer()
  return new Float32Array(decoded)
}

export function priceRange(data: Heatmap): Range | undefined {
  const low = data.low_price ?? (data.low_tick ?? 0) * (data.tick_size ?? 0)
  const step = data.price_step ?? (data.tick_stride ?? 1) * (data.tick_size ?? 0)
  if (!data.rows || !step) return
  return [low - step / 2, low + (data.rows - .5) * step]
}

export function plot(width: number, height: number) {
  return { left: 6, top: 10, width: Math.max(1, width - 95), height: Math.max(1, height - 42) }
}

export function transform([a, b]: Range, factor: number, center: number, shift = 0): Range {
  const delta = b - a
  const anchor = a + delta * center
  return [anchor - delta * factor * center + shift * delta, anchor + delta * factor * (1 - center) + shift * delta]
}

export function clampTime(range: Range, bounds: Range, maxSpan: number, minSpan = 10_000): Range {
  const [a, b] = bounds
  const span = Math.min(b - a, maxSpan, Math.max(minSpan, range[1] - range[0]))
  const start = Math.min(b - span, Math.max(a, (range[0] + range[1] - span) / 2))
  return [start, start + span]
}

export const bubbleRadius = (quantity: number, reference: number) => 11 * Math.sqrt(quantity / reference)

export function intensity(value: number, ceiling: number, logarithmic: boolean, contrast: number) {
  const fraction = Math.max(0, Math.min(1, value / ceiling))
  return (logarithmic ? Math.log1p(99 * fraction) / Math.log(100) : fraction) ** contrast
}

export function inIntervals(stamp: number, intervals?: Interval[]) {
  return intervals?.some(([a, b]) => milliseconds(a) <= stamp && stamp < milliseconds(b)) ?? false
}

export function inspect(data: Heatmap, values: Float32Array | undefined, point: PlotPoint) {
  const prices = priceRange(data)
  const rows = data.rows ?? 0
  const col = Math.min(data.columns - 1, Math.floor(point.x * data.columns))
  const row = Math.min(rows - 1, Math.floor((1 - point.y) * rows))
  const stamp = milliseconds(data.start_ns) + point.x * (milliseconds(data.end_ns) - milliseconds(data.start_ns))
  const step = prices && (prices[1] - prices[0]) / rows
  const price = prices && step && prices[0] + (row + .5) * step
  const gap = data.gaps?.find(([a, b]) => milliseconds(a) <= stamp && stamp < milliseconds(b))?.[2]
  const covered = !gap && inIntervals(stamp, data.depth)
  const liquidity = prices && values && covered ? data.channels?.map((channel, i) => {
    const value = values[(i * rows + (rows - 1 - row)) * data.columns + col]
    return [channel, value] as const
  }) : undefined
  return { stamp, price, covered, gap, liquidity, trades: (data.trade_points ?? []).filter(([offset, px]) =>
    price != null && step && Math.abs(px - price) <= step / 2 &&
    Math.floor(offset / data.bin_seconds) === col) }
}
