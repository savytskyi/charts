// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

export type MatrixColorScale = ({ kind: "sequential"; min?: number; max?: number }
  | { kind: "diverging"; min?: number; max?: number; center?: number; neutralBand?: number }) & { palette?: "market" };

type Rgb = readonly [number, number, number];
const pale = [239, 242, 241] as const
const low = [153, 46, 48] as const
const light = [226, 242, 245] as const
const high = [10, 91, 111] as const
const steps = 128

function rgb(color: Rgb) {
  return `rgb(${color.join(",")})`
}

function ramp(from: Rgb, to: Rgb, t: number): Rgb {
  const channel = (i: 0 | 1 | 2) => Math.round(from[i] + t * (to[i] - from[i]))
  return [channel(0), channel(1), channel(2)]
}

export function matrixColors(scale: MatrixColorScale, observedMin: number, observedMax: number) {
  const center = scale.kind === "diverging" ? scale.center ?? 0 : null
  const band = scale.kind === "diverging" ? scale.neutralBand ?? 0 : 0
  const radius = center === null ? 0 : Math.max(
    Number.isFinite(observedMin) ? Math.abs(observedMin - center) : 0,
    Number.isFinite(observedMax) ? Math.abs(observedMax - center) : 0,
    scale.min === undefined ? 0 : Math.abs(scale.min - center),
    scale.max === undefined ? 0 : Math.abs(scale.max - center),
    band > 0 ? band * 1.05 : 0,
  ) || 1
  const baseline = Number.isFinite(observedMin) ? observedMin : 0
  const pad = Math.max(1, Math.abs(baseline) * 0.01)
  const min = scale.min ?? (center === null
    ? (baseline < (scale.max ?? observedMax) ? baseline : (scale.max ?? baseline) - pad)
    : center - radius)
  const max = scale.max ?? (center === null
    ? (observedMax > min ? observedMax : min + pad)
    : center + radius)
  if (!Number.isFinite(max - min) || min >= max || !Number.isFinite(band) || band < 0 ||
    (center !== null && !(min < center - band && center + band < max))) {
    throw new Error("Expected finite increasing color bounds and an interior diverging center")
  }

  if (scale.palette === "market") {
    const low = "rgb(244,114,182)", high = "rgb(76,201,240)", neutral = "rgba(148,163,184,0.22)"
    const first = "rgba(76,201,240,0.08)"
    return {
      min, max, center,
      gradient: `linear-gradient(90deg, ${center === null ? first : `${low}, ${neutral}`}, ${high})`,
      fraction: (value: number) => (value - min) / (max - min),
      color: (value: number) => ({
        fill: marketColor(value, { min, max }, center !== null), text: "#fff",
      }),
    }
  }

  const firstNeutral = center === null ? 0 : (center - band - min) / (max - min)
  const lastNeutral = center === null ? 0 : (center + band - min) / (max - min)
  const palette = (from: Rgb, to: Rgb) => Array.from({ length: steps + 1 }, (_, i) => {
    const color = ramp(from, to, i / steps)
    const luminance = color.reduce((sum, channel, j) => {
      const srgb = channel / 255
      return sum + [0.2126, 0.7152, 0.0722][j]! * (srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4)
    }, 0)
    return { fill: rgb(color), text: luminance > 0.179 ? "#000" : "#fff" }
  })
  const upper = palette(center === null ? light : pale, high)
  const lower = center === null ? undefined : palette(low, pale)
  const index = (fraction: number) => Math.round(Math.min(1, Math.max(0, fraction)) * steps)
  const stops = center === null ? [rgb(light), rgb(high)]
    : [rgb(low), `${rgb(pale)} ${100 * firstNeutral}% ${100 * lastNeutral}%`, rgb(high)]
  const neutral = { fill: rgb(pale), text: "#000" }
  return {
    min, max, center,
    gradient: `linear-gradient(90deg in srgb, ${stops.join(", ")})`,
    fraction: (v: number) => (v - min) / (max - min),
    color(v: number) {
      if (center === null) return upper[index((v - min) / (max - min))]!
      if (v < center - band) return lower![index((v - min) / (center - band - min))]!
      if (v > center + band) return upper[index((v - center - band) / (max - center - band))]!
      return neutral
    },
  }
}

/** rgba fill: one-hue alpha ramp (sequential) or cyan/pink arms around a gray midpoint (diverging, symmetric). */
export function marketColor(value: number, range: { min: number; max: number }, diverging: boolean) {
  if (diverging) {
    const bound = Math.max(Math.abs(range.min), Math.abs(range.max)) || 1
    const t = Math.min(1, Math.abs(value) / bound)
    if (t < 0.04) return 'rgba(148,163,184,0.22)'
    return value > 0 ? `rgba(76,201,240,${(0.15 + 0.85 * t).toFixed(3)})` : `rgba(244,114,182,${(0.15 + 0.85 * t).toFixed(3)})`
  }
  const span = range.max - range.min
  const t = span > 0 ? (value - range.min) / span : 1
  return `rgba(76,201,240,${(0.08 + 0.92 * Math.max(0, Math.min(1, t))).toFixed(3)})`
}
