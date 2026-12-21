// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Frame timing for the dev overlay (and later the benchmark route). Fixed-size ring
// buffers; percentiles use the nearest-rank method on a sorted copy (off the hot path).

export class Ring {
  private readonly buf: Float64Array
  private n = 0
  private i = 0

  constructor(capacity: number) {
    this.buf = new Float64Array(capacity)
  }

  push(v: number): void {
    this.buf[this.i] = v
    this.i = (this.i + 1) % this.buf.length
    this.n = Math.min(this.n + 1, this.buf.length)
  }

  get size(): number {
    return this.n
  }

  values(): Float64Array {
    return this.n === this.buf.length ? this.buf.slice() : this.buf.slice(0, this.n)
  }

  clear(): void {
    this.n = 0
    this.i = 0
  }
}

/** Nearest-rank percentile (p in 0..100) of `values`; NaN when empty. */
export function percentile(values: ArrayLike<number>, p: number): number {
  if (values.length === 0) return NaN
  const s = Float64Array.from(values).sort()
  const rank = Math.ceil((p / 100) * s.length)
  return s[Math.min(s.length, Math.max(1, rank)) - 1]!
}

export interface FrameSummary {
  frames: number;
  /** Rendered frames per second over the last second (0 when idle). */
  fps: number;
  workP50: number;
  workP95: number;
  workP99: number;
}

export class FrameStats {
  /** Main-thread work per rendered frame (input apply + core + draw), ms. */
  readonly work = new Ring(600)
  private readonly stamps = new Ring(240)
  private total = 0

  record(rafTime: number, workMs: number): void {
    this.work.push(workMs)
    this.stamps.push(rafTime)
    this.total++
  }

  summary(now: number): FrameSummary {
    const w = this.work.values()
    let recent = 0
    for (const t of this.stamps.values()) if (now - t <= 1000) recent++
    return {
      frames: this.total,
      fps: recent,
      workP50: percentile(w, 50),
      workP95: percentile(w, 95),
      workP99: percentile(w, 99),
    }
  }
}
