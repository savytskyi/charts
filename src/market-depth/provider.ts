// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react'
import type { DepthView } from './canvas.js'
import { createReadCache } from './read-cache.js'
import type { Heatmap } from './viewport.js'

export interface PreparedDepthFrame {
  data: Heatmap
  values?: Float32Array
}

export type DepthProvider<Frame = PreparedDepthFrame> = (view: DepthView, signal: AbortSignal) => Promise<Frame>

const cache = createReadCache<PreparedDepthFrame>({
  ttlMs: 60_000,
  maxEntries: 6,
  shouldCache: ({ data }) => data.progress.ready > 0 && !data.progress.preparing && !data.trade_pending?.length,
})

/** A provider identity isolates instruments, feeds and aggregation settings. */
export function createDepthProvider(load: DepthProvider): DepthProvider {
  // A unique prefix keeps data from separate backends and instruments from sharing a cache entry.
  const key = nextProvider++
  return (view, signal) => cache(JSON.stringify([key, view.time, view.prices]), read => load(view, read), signal)
}
let nextProvider = 0

export function useDepthViewport(provider: DepthProvider, { time, prices }: DepthView = {}, retry = 0) {
  const start = time?.[0], end = time?.[1], low = prices?.[0], high = prices?.[1]
  const key = JSON.stringify([start, end, low, high, retry])
  const [result, setResult] = useState<{ provider: DepthProvider; key: string; frame: PreparedDepthFrame }>()
  const [failure, setFailure] = useState<{ provider: DepthProvider; key: string; message: string }>()
  useEffect(() => {
    const abort = new AbortController()
    const view: DepthView = {
      time: start != null && end != null ? [start, end] : undefined,
      prices: low != null && high != null ? [low, high] : undefined,
    }
    let timer: ReturnType<typeof setTimeout>
    const load = async () => {
      try {
        const frame = await provider(view, abort.signal)
        if (abort.signal.aborted) return
        setFailure(undefined)
        setResult({ provider, key, frame })
        if (frame.data.progress.preparing) timer = setTimeout(load, 15_000)
      } catch (error) {
        if (!abort.signal.aborted) setFailure({ provider, key, message: error instanceof Error ? error.message : String(error) })
      }
    }
    void load()
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [provider, key, start, end, low, high])

  const error = failure?.provider === provider && failure.key === key ? failure.message : undefined
  const stale = result?.provider !== provider || result.key !== key
  return { frame: result?.provider === provider ? result.frame : undefined, stale, loading: stale && error == null, error }
}
