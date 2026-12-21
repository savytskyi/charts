// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Chart link groups: the one synchronization mechanism. ChartSyncGroup is the engine's TimeLinkGroup (shared visible
// range, crosshair time, union navigation domain; engine/link.ts) plus a React external store, so components can show
// link state without joining the per-frame path. Canvas charts join with `connect` (through setTimeLink); React reads
// with the hooks below, whose selectors re-render only when the selected value changes.

import { createContext, useContext, useSyncExternalStore, useState } from 'react'
import { TimeLinkGroup, type VisibleTimeRange } from './engine/link.js'
import { SessionAxis } from './engine/session-axis.js'

export type { VisibleTimeRange } from './engine/link.js'

export interface SyncState {
  /** Crosshair time (UTC ms) owned by a member, or null. */
  hover: number | null
  /** Shared visible range, or null before any member joined or after reset. */
  window: VisibleTimeRange | null
  /** True after a member's local navigation (wheel, drag) until a range preset or reset is applied. */
  navigated: boolean
  /**
   * Shared horizontal coordinate ('sessions' spacing): the session axis of the group's candlestick chart. Time charts
   * in the group draw on it so equal timestamps sit at equal x. Null: elapsed calendar time.
   */
  axis: SessionAxis | null
  /** Right inset (CSS px) of the axis owner's plot (its price axis); members on the axis pad to it to align pixels. */
  inset: number
}

/**
 * Horizontal spacing of a group. 'sessions': when a candlestick chart is in the group, every member uses its
 * trading-session axis (weekends, holidays and missing sessions take no width; other times sit proportionally between
 * sessions). 'calendar': elapsed time; candlesticks follow the shared dates with their own session spacing.
 */
export type GroupSpacing = 'sessions' | 'calendar'

export class ChartSyncGroup extends TimeLinkGroup {
  private state: SyncState = { hover: null, window: null, navigated: false, axis: null, inset: 0 }
  readonly spacing: GroupSpacing

  constructor(options: { spacing?: GroupSpacing; retainRange?: boolean } = {}) {
    super(options)
    this.spacing = options.spacing ?? 'sessions'
  }

  /**
   * A candlestick chart offers its bar times as the group's session axis. The first offer wins (one axis per group);
   * returns the group's axis, which is the caller's own only when `axis.owner === owner` and it matches its times.
   */
  claimAxis(owner: string, times: ArrayLike<number>): SessionAxis | null {
    if (this.spacing !== 'sessions' || !times.length) return this.state.axis
    if (!this.state.axis) this.emit({ ...this.state, axis: new SessionAxis(times, owner) })
    return this.state.axis
  }

  /** The owner leaves (unmount, new data): members return to calendar spacing until another chart claims. */
  releaseAxis(owner: string): void {
    if (this.state.axis?.owner === owner) this.emit({ ...this.state, axis: null, inset: 0 })
  }

  /** The axis owner's plot right inset (price axis width), so members on the axis end where its plot ends. */
  setInset(owner: string, px: number): void {
    if (this.state.axis?.owner === owner && px !== this.state.inset && Number.isFinite(px) && px >= 0) this.emit({ ...this.state, inset: px })
  }
  private readonly listeners = new Set<() => void>()
  /** Set while a preset is applied, so the resulting range change does not count as navigation. */
  private applyingPreset = false

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): SyncState => this.state

  /** Joining sets or adopts the shared range; that is not navigation. */
  override connect(member: Parameters<TimeLinkGroup['connect']>[0]): ReturnType<TimeLinkGroup['connect']> {
    this.applyingPreset = true
    try {
      return super.connect(member)
    } finally {
      this.applyingPreset = false
    }
  }

  /** Applies a range preset (or reset) to every member; clears the navigated flag. */
  applyPreset(range: VisibleTimeRange): void {
    this.applyingPreset = true
    try {
      this.setRange(range)
    } finally {
      this.applyingPreset = false
    }
    this.emit({ ...this.state, window: range, navigated: false })
  }

  protected override rangeChanged(range: VisibleTimeRange | undefined): void {
    this.emit({ ...this.state, window: range ?? null, navigated: range ? this.state.navigated || !this.applyingPreset : false })
  }

  protected override crosshairChanged(timeMs: number | null): void {
    if (this.state.hover !== timeMs) this.emit({ ...this.state, hover: timeMs })
  }

  private emit(next: SyncState): void {
    this.state = next
    for (const l of this.listeners) l()
  }
}

/** A page preset starts a new viewport for the charts that share it. */
export function useChartSyncPreset<Preset>(initial: Preset) {
  const [state, setState] = useState(() => ({ preset: initial, group: new ChartSyncGroup({ spacing: 'calendar' }) }))
  function select(preset: Preset) {
    setState(current => Object.is(current.preset, preset) ? current : { preset, group: new ChartSyncGroup({ spacing: 'calendar' }) })
  }
  return [state.preset, select, state.group] as const
}

export const ChartSyncContext = createContext<ChartSyncGroup | null>(null)

export function useChartSyncGroup(): ChartSyncGroup | null {
  return useContext(ChartSyncContext)
}

const noop = () => () => {}

/** One field of the group state; components re-render only when it changes. A chart outside any group sees `fallback`. */
export function useSyncField<K extends keyof SyncState>(group: ChartSyncGroup | null, key: K, fallback: SyncState[K]): SyncState[K] {
  return useSyncExternalStore(group ? group.subscribe : noop, group ? () => group.getSnapshot()[key] : () => fallback, () => fallback)
}
