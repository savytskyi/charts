// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Reader for render protocol v3 layer buffers (ADR-003, ADR-004, ADR-005). Validates the header and
// directory once per rebuilt layer; record access is plain typed-array indexing.

import {
  DIR_ENTRY_WORDS,
  Frame,
  HEADER_SEQ_WORD,
  HEADER_WORDS,
  Kind,
  LAYER_MAIN,
  Legend,
  MAGIC,
  Marker,
  Tip,
  MAIN_SECTIONS,
  OVERLAY_SECTIONS,
  PROTOCOL_VERSION,
  Stride,
  type LayerId,
} from "./protocol.js"

export class ProtocolError extends Error {
  override name = "ProtocolError"
}

export interface Section {
  kind: number;
  count: number;
  stride: number;
  /** Word offset from the start of the layer buffer. */
  offset: number;
}

export interface LabelRecord {
  style: number;
  x: number;
  y: number;
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  text: string;
}

export interface LegendRecord {
  /** First bar index summarised. */
  first: number;
  /** Last bar index (inclusive); > first for an LOD bucket. */
  last: number;
  /** Direction (bits 0–1) | LegendFlags. */
  flags: number;
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
}

export interface MarkerRecord {
  x: number;
  y: number;
  size: number;
  /** MarkerFlags. */
  flags: number;
  /** First event index (load order) and how many events the marker stands for. */
  first: number;
  count: number;
}

export interface TipRecord {
  first: number;
  count: number;
  /** MarkerFlags | TipFlags. */
  flags: number;
  markerX: number;
  markerY: number;
  markerSize: number;
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
}

const decoder = new TextDecoder("utf-8", { fatal: true })

/** Typed views over one layer buffer. Views are bound to the memory they were created on. */
export class LayerView {
  readonly sections: readonly Section[]
  private readonly byKind: (Section | undefined)[] = []

  readonly u32: Uint32Array
  readonly f32: Float32Array
  readonly bytes: Uint8Array
  readonly layer: LayerId

  constructor(u32: Uint32Array, f32: Float32Array, bytes: Uint8Array, layer: LayerId) {
    this.u32 = u32
    this.f32 = f32
    this.bytes = bytes
    this.layer = layer

    this.sections = validate(u32, layer)
    for (const s of this.sections) this.byKind[s.kind] = s
  }

  get seq(): number {
    return this.u32[HEADER_SEQ_WORD]!
  }

  section(kind: number): Section {
    const s = this.byKind[kind]
    if (!s) throw new ProtocolError(`missing section ${kind}`)
    return s
  }

  count(kind: number): number {
    return this.byKind[kind]?.count ?? 0
  }

  /** f32 field `i` of FRAME. */
  frameF(i: number): number {
    return this.f32[this.section(Kind.FRAME).offset + i]!
  }
  /** u32 field `i` of FRAME. */
  frameU(i: number): number {
    return this.u32[this.section(Kind.FRAME).offset + i]!
  }

  /** Word index of record `i` of `kind`. */
  rec(kind: number, i: number): number {
    const s = this.section(kind)
    return s.offset + i * s.stride
  }

  text(off: number, len: number): string {
    const t = this.section(Kind.TEXT)
    if (off + len > t.count) throw new ProtocolError("label text out of bounds")
    const start = t.offset * 4 + off
    return decoder.decode(this.bytes.subarray(start, start + len))
  }

  label(i: number): LabelRecord {
    const w = this.rec(Kind.LABELS, i)
    const f = this.f32
    return {
      x: f[w]!,
      y: f[w + 1]!,
      boxX: f[w + 2]!,
      boxY: f[w + 3]!,
      boxW: f[w + 4]!,
      boxH: f[w + 5]!,
      text: this.text(this.u32[w + 6]!, this.u32[w + 7]!),
      style: this.u32[w + 8]!,
    }
  }

  /** The overlay's legend record, or null (no data). */
  legend(): LegendRecord | null {
    if (this.count(Kind.LEGEND) === 0) return null
    const w = this.rec(Kind.LEGEND, 0)
    const u = this.u32
    const f = this.f32
    return {
      first: u[w + Legend.FIRST_HI]! * 2 ** 32 + u[w + Legend.FIRST_LO]!,
      last: u[w + Legend.LAST_HI]! * 2 ** 32 + u[w + Legend.LAST_LO]!,
      flags: u[w + Legend.FLAGS]!,
      boxX: f[w + Legend.BOX_X]!,
      boxY: f[w + Legend.BOX_Y]!,
      boxW: f[w + Legend.BOX_W]!,
      boxH: f[w + Legend.BOX_H]!,
    }
  }

  /** EVENT_MARKERS record `i` (main layer). */
  marker(i: number): MarkerRecord {
    const w = this.rec(Kind.EVENT_MARKERS, i)
    const u = this.u32
    const f = this.f32
    return {
      x: f[w + Marker.X]!,
      y: f[w + Marker.Y]!,
      size: f[w + Marker.SIZE]!,
      flags: u[w + Marker.FLAGS]!,
      first: u[w + Marker.FIRST]!,
      count: u[w + Marker.COUNT]!,
    }
  }

  /** The overlay's event tooltip record, or null (nothing hovered). */
  tip(): TipRecord | null {
    if (this.count(Kind.EVENT_TIP) === 0) return null
    const w = this.rec(Kind.EVENT_TIP, 0)
    const u = this.u32
    const f = this.f32
    return {
      first: u[w + Tip.FIRST]!,
      count: u[w + Tip.COUNT]!,
      flags: u[w + Tip.FLAGS]!,
      markerX: f[w + Tip.MARKER_X]!,
      markerY: f[w + Tip.MARKER_Y]!,
      markerSize: f[w + Tip.MARKER_SIZE]!,
      boxX: f[w + Tip.BOX_X]!,
      boxY: f[w + Tip.BOX_Y]!,
      boxW: f[w + Tip.BOX_W]!,
      boxH: f[w + Tip.BOX_H]!,
    }
  }

  labels(): LabelRecord[] {
    const n = this.count(Kind.LABELS)
    const out: LabelRecord[] = []
    for (let i = 0; i < n; i++) out.push(this.label(i))
    return out
  }

  /** Bar spacing in CSS px (convenience for tests and the dev overlay). */
  get barSpacing(): number {
    return this.frameF(Frame.BAR_SPACING)
  }
}

function validate(w: Uint32Array, layer: LayerId): Section[] {
  if (w.length < HEADER_WORDS) throw new ProtocolError("buffer shorter than header")
  if (w[0] !== MAGIC) throw new ProtocolError("bad magic")
  if (w[1] !== PROTOCOL_VERSION) {
    // No compatibility path: a mismatched chart-wasm build must be rebuilt (`just wasm`).
    throw new ProtocolError(
      `render protocol v${w[1]} buffer rejected: this renderer reads v${PROTOCOL_VERSION} only ` +
        `(chart-wasm and the web build are out of sync; rebuild with \`just wasm\`)`,
    )
  }
  if (w[2] !== layer) throw new ProtocolError(`layer ${w[2]} (expected ${layer})`)
  if (w[4] !== w.length) throw new ProtocolError(`total_words ${w[4]} != ${w.length}`)
  const expected = layer === LAYER_MAIN ? MAIN_SECTIONS : OVERLAY_SECTIONS
  const n = w[5]!
  if (n !== expected.length) throw new ProtocolError(`section count ${n}`)
  const sections: Section[] = []
  let at = HEADER_WORDS + n * DIR_ENTRY_WORDS
  for (let i = 0; i < n; i++) {
    const d = HEADER_WORDS + i * DIR_ENTRY_WORDS
    const s: Section = { kind: w[d]!, count: w[d + 1]!, stride: w[d + 2]!, offset: w[d + 3]! }
    if (s.kind !== expected[i]) throw new ProtocolError(`section ${i} kind ${s.kind}`)
    if (s.stride !== Stride[s.kind as keyof typeof Stride]) {
      throw new ProtocolError(`section ${s.kind} stride ${s.stride}`)
    }
    if (s.offset !== at) throw new ProtocolError(`section ${s.kind} offset ${s.offset} != ${at}`)
    at += s.kind === Kind.TEXT ? Math.ceil(s.count / 4) : s.stride * s.count
    sections.push(s)
  }
  if (at !== w.length) throw new ProtocolError("sections do not fill the buffer")
  return sections
}

/**
 * Creates borrowed, read-only views over a layer buffer inside WASM memory.
 * Consume them synchronously before any chart call or callback. Views are rebuilt from
 * `memory.buffer` on every call, so growth (which detaches the old ArrayBuffer)
 * is always handled; `ptr`/`len` must be re-read after each `render`.
 */
export class WasmBufferSource {
  private readonly memory: WebAssembly.Memory

  constructor(memory: WebAssembly.Memory) {
    this.memory = memory
  }

  view(ptr: number, lenWords: number, layer: LayerId): LayerView {
    const buf = this.memory.buffer
    return new LayerView(
      new Uint32Array(buf, ptr, lenWords),
      new Float32Array(buf, ptr, lenWords),
      new Uint8Array(buf, ptr, lenWords * 4),
      layer,
    )
  }
}

/** Views over a standalone copy (tests, golden files). */
export function viewOfBytes(bytes: Uint8Array, layer: LayerId): LayerView {
  const copy = new Uint8Array(bytes.length)
  copy.set(bytes)
  if (copy.length % 4 !== 0) throw new ProtocolError("buffer length not a multiple of 4")
  return new LayerView(new Uint32Array(copy.buffer), new Float32Array(copy.buffer), copy, layer)
}
