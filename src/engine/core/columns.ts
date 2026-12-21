// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// OhlcvDataset (engine-neutral, nullable) → the WASM engine's typed columns.
//
// The engine draws one slot per bar and requires finite O/H/L/C. A bar with a missing price is left out and counted
// (never filled from the close); missing volume becomes NaN, which the engine shows as a partial/missing volume.
// Period-basis data (daily sessions) is labelled in UTC so the session date never shifts; instant data uses the
// dataset's exchange zone with its real daylight-saving transitions.

import type { OhlcvDataset } from '../../core/types.js'
import { offsetTransitions } from '../../core/time.js'
import { defaultDecimals } from '../../core/format.js'
import type { OhlcvDataset as OhlcvColumns } from './chart-core.js'

export interface ColumnsResult {
  columns: OhlcvColumns
  /** Dataset row index of each loaded bar (hover index → dataset row). */
  rows: Int32Array
  excluded: number
}

export function toOhlcvColumns(data: OhlcvDataset): ColumnsResult {
  const keep: number[] = []
  let excluded = 0
  let prev = -Infinity
  for (let i = 0; i < data.time.length; i++) {
    const o = data.open[i], h = data.high[i], l = data.low[i], c = data.close[i], t = Math.round(data.time[i])
    const finite = [o, h, l, c].every(v => v != null && Number.isFinite(v))
    if (!finite || !Number.isFinite(t) || t <= prev) {
      excluded++
      continue
    }
    keep.push(i)
    prev = t
  }
  const n = keep.length
  const time = new BigInt64Array(n)
  const open = new Float64Array(n), high = new Float64Array(n), low = new Float64Array(n), close = new Float64Array(n)
  const volume = data.volume ? new Float64Array(n) : undefined
  keep.forEach((i, k) => {
    time[k] = BigInt(Math.round(data.time[i]))
    open[k] = data.open[i] as number
    high[k] = data.high[i] as number
    low[k] = data.low[i] as number
    close[k] = data.close[i] as number
    if (volume) {
      const v = data.volume![i]
      volume[k] = v == null || !Number.isFinite(v) || v < 0 ? NaN : v
    }
  })
  const first = n ? data.time[keep[0]] : 0
  const last = n ? data.time[keep[n - 1]] : 0
  const zone = data.meta.timeBasis === 'instant' ? data.meta.timezone : undefined
  const tz = zone ? offsetTransitions(zone, first, last) : { at: [first], offset: [0] }
  return {
    columns: {
      time, open, high, low, close, volume,
      tzAt: BigInt64Array.from(tz.at.map(t => BigInt(Math.round(t)))),
      tzOffsetMinutes: Int32Array.from(tz.offset),
      tzUntil: BigInt(Math.round(last + 86_400_000)),
      decimals: (() => {
        const raw = data.meta.decimals ?? defaultDecimals(data.meta.unit)
        return Number.isFinite(raw) ? Math.min(10, Math.max(0, Math.trunc(raw))) : defaultDecimals(data.meta.unit)
      })(),
    },
    rows: Int32Array.from(keep),
    excluded,
  }
}
