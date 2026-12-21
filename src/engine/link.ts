// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Time links: charts that share an elapsed UTC axis share their visible range and crosshair time. One mechanism for
// every engine: the comparison/line controller, the OHLCV controller and the React layer (src/charts/sync.ts
// subclasses TimeLinkGroup to expose the state to components). Semantics from Platform's TimeLinkGroup:
// - The first member starts the shared range; a joining member adopts the current range.
// - Navigation of every member may traverse the union of the members' data domains.
// - One member owns the crosshair at a time; clearing applies only to the owner's cursor.
// - Peers apply incoming state without republishing it (no echo loops).

export type VisibleTimeRange = readonly [startMs: number, endMs: number]

export interface LinkMember {
  /** The member's own data extent (UTC ms). */
  domain: VisibleTimeRange
  range(): VisibleTimeRange
  applyRange(range: VisibleTimeRange): void
  applyDomain(range: VisibleTimeRange): void
  applyCrosshair(timeMs: number | null): void
}

export interface LinkConnection {
  /** Publishes a range set by local input. */
  range(range: VisibleTimeRange): void
  /** Publishes the local crosshair time (null when the pointer leaves). */
  crosshair(timeMs: number | null): void
  disconnect(): void
}

/** Anything a chart can join. */
export interface TimeLink {
  connect(member: LinkMember): LinkConnection
}

/** A range every member can apply: finite, ordered and at least one millisecond long. */
export function validRange(range: VisibleTimeRange | undefined | null): range is VisibleTimeRange {
  return !!range && Number.isFinite(range[0]) && Number.isFinite(range[1]) && range[1] - range[0] >= 1
}

export class TimeLinkGroup implements TimeLink {
  #members = new Set<LinkMember>()
  #range: VisibleTimeRange | undefined
  #cursorOwner: LinkMember | undefined
  #cursor: number | null = null
  #retainRange: boolean

  constructor({ retainRange = false }: { retainRange?: boolean } = {}) {
    this.#retainRange = retainRange
  }

  connect(member: LinkMember): LinkConnection {
    this.#members.add(member)
    this.#updateDomains()
    if (this.#range) member.applyRange(this.#range)
    else {
      const own = member.range()
      if (validRange(own)) this.#setRange(own)
    }
    member.applyCrosshair(this.#cursor)
    return {
      range: (range: VisibleTimeRange) => {
        // A degenerate range (e.g. a candlestick view of one bar) is not shared; peers keep theirs.
        if (!this.#members.has(member) || !validRange(range)) return
        if (this.#range?.[0] === range[0] && this.#range[1] === range[1]) return
        this.#setRange(range)
        for (const peer of this.#members) if (peer !== member) peer.applyRange(range)
      },
      crosshair: (timeMs: number | null) => {
        if (this.#members.has(member) && (timeMs === null || Number.isFinite(timeMs))) this.#updateCrosshair(member, timeMs)
      },
      disconnect: () => {
        if (!this.#members.delete(member)) return
        this.#updateCrosshair(member, null)
        if (this.#members.size) this.#updateDomains()
        else if (!this.#retainRange) this.#setRange(undefined)
      },
    }
  }

  /** Applies a range to every member (e.g. a range preset chosen outside any chart). */
  setRange(range: VisibleTimeRange): void {
    if (!validRange(range)) return
    if (this.#range?.[0] === range[0] && this.#range[1] === range[1]) return
    this.#setRange(range)
    for (const member of this.#members) member.applyRange(range)
  }

  /** The shared range, or undefined before the first member joins. */
  currentRange(): VisibleTimeRange | undefined {
    return this.#range
  }

  /** The crosshair time owned by a member, or null. */
  currentCrosshair(): number | null {
    return this.#cursor
  }

  get size(): number {
    return this.#members.size
  }

  /** Observer hooks for subclasses (React store). */
  protected rangeChanged(_range: VisibleTimeRange | undefined): void {}
  protected crosshairChanged(_timeMs: number | null): void {}

  #setRange(range: VisibleTimeRange | undefined) {
    this.#range = range
    this.rangeChanged(range)
  }

  #updateCrosshair(member: LinkMember, timeMs: number | null) {
    if (timeMs === null && this.#cursorOwner !== member) return
    const owner = timeMs === null ? undefined : member
    if (this.#cursor === timeMs && this.#cursorOwner === owner) return
    this.#cursorOwner = owner
    this.#cursor = timeMs
    for (const peer of this.#members) if (peer !== member) peer.applyCrosshair(timeMs)
    this.crosshairChanged(timeMs)
  }

  #updateDomains() {
    let start = Infinity, end = -Infinity
    for (const { domain } of this.#members) {
      start = Math.min(start, domain[0])
      end = Math.max(end, domain[1])
    }
    for (const member of this.#members) member.applyDomain([start, end])
  }
}
