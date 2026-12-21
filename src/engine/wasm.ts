// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Loads the chart engine WASM module once per page. Browser: fetched by URL (bundled by Vite). Node tests:
// `loadEngineSync` with the file's bytes. A failed load is not cached, so a later chart can retry. The module is
// built from chart-engine/ (chart-engine/build.sh) and committed under ./wasm/ with its BUILD_INFO.json stamp.

import init, { ChartHandle, initSync, protocol_version } from './wasm/chart_wasm.js'
import { WasmChartCore, type WasmChartHandle } from './core/chart-core.js'
import { PROTOCOL_VERSION } from './core/protocol.js'

let ready: Promise<WebAssembly.Memory> | undefined
let loaded: WebAssembly.Memory | undefined

function checked(mem: WebAssembly.Memory): WebAssembly.Memory {
  if (protocol_version() !== PROTOCOL_VERSION) throw new Error(`chart-wasm protocol v${protocol_version()} != renderer v${PROTOCOL_VERSION}`)
  loaded = mem
  return mem
}

/** The engine's linear memory, instantiating the module on first use. */
export function memory(): Promise<WebAssembly.Memory> {
  if (loaded) return Promise.resolve(loaded)
  ready ??= init().then(out => checked(out.memory)).catch((error: unknown) => {
    ready = undefined
    throw error
  })
  return ready
}

/** Synchronous instantiation from the module bytes (Node tests). */
export function loadEngineSync(bytes: BufferSource): WebAssembly.Memory {
  if (loaded) return loaded
  return checked(initSync({ module: bytes }).memory)
}

/** A new empty OHLCV core; the caller (or the controller that takes it) must free it. */
export function newChartCore(): WasmChartCore {
  if (!loaded) throw new Error('chart engine not loaded')
  return new WasmChartCore(new ChartHandle() as unknown as WasmChartHandle, loaded)
}

export async function createChartCore(): Promise<WasmChartCore> {
  await memory()
  return newChartCore()
}
