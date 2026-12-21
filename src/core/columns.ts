// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Engine-neutral datasets → the WASM engine's typed columns. Pure; unit-tested.
//
// Line columns: the engine connects consecutive present rows and breaks only at a row whose `present` flag is 0. The
// dashboard's rule is stricter (a line breaks across a missed period: core/time.ts maxContiguousGap), so a masked break
// row (present = 0, value ignored) is inserted halfway into every gap longer than the series allows. The break row
// carries no value: tooltips read observations, never break rows.

import { maxContiguousGap } from './time.js'
import type { SeriesDataset } from './types.js'

export interface LineColumns {
  time: BigInt64Array
  value: Float64Array
  /** 1 observed, 0 missing (null value or inserted break). */
  present: Uint8Array
  /** Source index of each row, -1 for an inserted break row. */
  source: Int32Array
}

export function toLineColumns(series: SeriesDataset): LineColumns {
  const gap = maxContiguousGap(series.meta.frequency, series.meta.calendar)
  const time: bigint[] = [], value: number[] = [], present: number[] = [], source: number[] = []
  for (let i = 0; i < series.time.length; i++) {
    const rawTime = series.time[i]
    if (!Number.isFinite(rawTime)) continue
    const t = Math.round(rawTime)
    const prev = time.length ? Number(time[time.length - 1]) : null
    if (prev != null && t <= prev) continue
    if (prev != null && t - prev > gap && present[present.length - 1]) {
      const mid = Math.round(prev + (t - prev) / 2)
      if (mid > prev && mid < t) {
        time.push(BigInt(mid))
        value.push(0)
        present.push(0)
        source.push(-1)
      }
    }
    const v = series.value[i]
    const ok = v != null && Number.isFinite(v)
    time.push(BigInt(t))
    value.push(ok ? v : 0)
    present.push(ok ? 1 : 0)
    source.push(i)
  }
  return {
    time: BigInt64Array.from(time), value: Float64Array.from(value), present: Uint8Array.from(present), source: Int32Array.from(source),
  }
}

/** Category-axis columns (seasonality slots, curve months): keys in domain order with explicit missing rows. */
export function toCategoryColumns(keys: readonly string[], values: ReadonlyArray<number | null>): {
  category: string[];
  value: Float64Array;
  present: Uint8Array
} {
  return {
    category: [...keys],
    value: Float64Array.from(values, v => (v == null || !Number.isFinite(v) ? 0 : v)),
    present: Uint8Array.from(values, v => (v == null || !Number.isFinite(v) ? 0 : 1)),
  }
}
