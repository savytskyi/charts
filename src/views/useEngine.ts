// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Mounts a framework-free engine chart into a host element and disposes it on change or unmount. The mount is async
// (the WASM module loads once per page); a mount that resolves after its effect was cleaned up is disposed at once.

import { chartFont, CHART_FONT_PX } from '../engine/render/text.js'
import { useEffect, useState, type DependencyList, type RefObject } from 'react'

export interface Disposable { dispose(): void }

export function useEngine<T extends Disposable>(host: RefObject<HTMLElement | null>, mount: (el: HTMLElement, signal: AbortSignal) => Promise<T>, deps: DependencyList): {
  chart: T | null;
  error: string | null
} {
  const [state, setState] = useState<{ chart: T | null; error: string | null }>({ chart: null, error: null })
  useEffect(() => {
    const el = host.current
    if (!el) return
    const abort = new AbortController()
    let chart: T | null = null
    const font = document.fonts?.load(chartFont(CHART_FONT_PX)).catch(() => undefined)
    Promise.resolve(font).then(() => abort.signal.aborted ? null : mount(el, abort.signal)).then(mounted => {
      if (!mounted) return
      if (abort.signal.aborted) {
        mounted.dispose()
        return
      }
      chart = mounted
      setState({ chart: mounted, error: null })
    }).catch((e: unknown) => {
      if (!abort.signal.aborted) setState({ chart: null, error: e instanceof Error ? e.message : String(e) })
    })
    return () => {
      abort.abort()
      chart?.dispose()
      // Engines append DOM to the host; a failed or partial mount must not leave elements behind.
      el.replaceChildren()
      setState({ chart: null, error: null })
    }
    // Callers pass explicit dependency arrays; mount and host ref identity are intentionally ignored.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return state
}
