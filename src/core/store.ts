// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Saved chart configurations live in this browser’s localStorage under one versioned key.
// Invalid entries are retained and reported so an upgrade can recover them.

import { parseChartConfig, type ChartConfig } from './config.js'

export const STORE_KEY = 'charts.saved.v1'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface StoreSnapshot {
  charts: ChartConfig[]
  /** Raw entries that no longer validate. */
  invalid: unknown[]
}

function readRaw(storage: StorageLike): unknown[] {
  const value = storage.getItem(STORE_KEY)
  if (value === null) return []
  const parsed: unknown = JSON.parse(value)
  if (!Array.isArray(parsed)) throw new TypeError('Expected an array of saved charts')
  return parsed
}

/** Loading is best effort. Mutations must read the original entries successfully before writing. */
export function loadSaved(storage: StorageLike): StoreSnapshot {
  let entries: unknown[]
  try {
    entries = readRaw(storage)
  } catch {
    return { charts: [], invalid: [] }
  }
  const charts: ChartConfig[] = []
  const invalid: unknown[] = []
  for (const raw of entries) {
    const result = parseChartConfig(raw)
    if (result.ok) charts.push(result.config)
    else invalid.push(raw)
  }
  return { charts, invalid }
}

/** Inserts or replaces by id. Throws if the existing store cannot be read or decoded. */
export function saveChart(storage: StorageLike, config: ChartConfig): StoreSnapshot {
  const raw = readRaw(storage).filter(r => !(typeof r === 'object' && r !== null && (r as { id?: unknown }).id === config.id))
  storage.setItem(STORE_KEY, JSON.stringify([...raw, config]))
  return loadSaved(storage)
}

/** Removes by id. Throws if the existing store cannot be read or decoded. */
export function removeChart(storage: StorageLike, id: string): StoreSnapshot {
  const raw = readRaw(storage).filter(r => !(typeof r === 'object' && r !== null && (r as { id?: unknown }).id === id))
  storage.setItem(STORE_KEY, JSON.stringify(raw))
  return loadSaved(storage)
}

/** A new id: readable prefix plus time and randomness. */
export function newChartId(): string {
  return `chart-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}
