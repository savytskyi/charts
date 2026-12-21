// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

type Level = { price: number; quantity: number }
export type Cluster = { low: number; high: number; center: number; total: number; peak: Level }
export type LiquidityBook = {
  /** Four price-sorted channel arrays per time column. */
  columns: Level[][]
  tickSize: number | null
}

export type LiquidityView = {
  mode: 'raw' | 'cluster'
  quantity: number
  percentile: number
  relative: number
  smoothing: number
}

export const defaultLiquidityView: LiquidityView = {
  mode: 'raw', quantity: 0, percentile: 50, relative: 0, smoothing: 0.7,
}

export function liquidityReference(book: LiquidityBook) {
  const quantities = Float64Array.from(book.columns.flatMap(column => column.map(level => level.quantity))).sort()
  // Lower order statistic avoids interpolating a single outlier into the upper bound.
  return Array.from({ length: 101 }, (_, rank) => quantities[Math.floor(rank / 100 * (quantities.length - 1))] ?? 0)
}

function summarize(levels: Level[], first: number, end: number): Cluster {
  const low = levels[first].price
  let total = 0, weightedOffset = 0
  let peak = levels[first]
  for (let i = first; i < end; i++) {
    const level = levels[i]
    total += level.quantity
    weightedOffset += (level.price - low) * level.quantity
    if (level.quantity > peak.quantity) peak = level
  }
  return { low, high: levels[end - 1].price, center: low + weightedOffset / total, total, peak }
}

function adjacent(left: number, right: number, tick: number) {
  return Math.abs(right - left - tick) <= Math.max(tick * 1e-8, Math.abs(right) * Number.EPSILON * 4)
}

export function liquidityRaster(book: LiquidityBook, reference: number[], settings: LiquidityView,
  columns: number, rows: number, priceRow: (price: number) => number,
  color: (quantity: number) => number, layers: readonly number[]) {
  const intensity = new Float32Array(columns * rows * 2)
  const clusters = new Map<Level, Cluster>()
  const threshold = Math.max(settings.quantity, settings.percentile ? reference[settings.percentile] ?? 0 : 0,
    (reference[98] ?? 0) * settings.relative / 100)
  const tick = book.tickSize
  for (const [key, levels] of book.columns.entries()) {
    const column = key >> 2
    const channel = key % 4
    const layer = layers[channel]
    if (column >= columns || layer == null || layer < 0 || layer > 1) continue
    let first = 0
    while (first < levels.length) {
      const strong = levels[first].quantity >= threshold
      let end = first + 1
      if (settings.mode === 'cluster' && tick && strong) {
        while (end < levels.length && levels[end].quantity >= threshold
          && adjacent(levels[end - 1].price, levels[end].price, tick)) end++
      }
      const cluster = end > first + 1 ? summarize(levels, first, end) : undefined
      const peak = cluster && color(cluster.peak.quantity)
      for (let i = first; i < end; i++) {
        const level = levels[i]
        const row = priceRow(level.price)
        if (row < 0 || row >= rows) continue
        const pixel = (layer * rows + rows - 1 - row) * columns + column
        let shade = color(level.quantity)
        if (cluster && peak !== undefined) {
          clusters.set(level, cluster)
          const distance = Math.abs(level.price - cluster.peak.price)
          const extent = level.price >= cluster.peak.price
            ? cluster.high - cluster.peak.price : cluster.peak.price - cluster.low
          const proximity = extent ? 1 - distance / extent : 1
          const envelope = peak * (0.28 + 0.72 * proximity ** 2 * (3 - 2 * proximity))
          shade += (envelope - shade) * settings.smoothing
        }
        intensity[pixel] = Math.max(intensity[pixel], shade * (strong ? 1 : 0.12))
      }
      first = end
    }
  }
  return { intensity, clusters, threshold }
}

export function inspectLiquidity(book: LiquidityBook, column: number, price: number,
  row: number, priceRow: (price: number) => number, clusters?: Map<Level, Cluster>) {
  return book.columns.slice(column * 4, column * 4 + 4).flatMap((levels, channel) => {
    let low = 0, high = levels.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (levels[mid].price < price) low = mid + 1
      else high = mid
    }
    const candidates = levels.slice(Math.max(0, low - 1), low + 1).filter(level => priceRow(level.price) === row)
    const level = candidates.reduce<Level | undefined>((best, next) =>
      !best || Math.abs(next.price - price) < Math.abs(best.price - price) ? next : best, undefined)
    return level ? [{ channel, level, cluster: clusters?.get(level) }] : []
  })
}
