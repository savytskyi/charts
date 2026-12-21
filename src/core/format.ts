// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Value labels for charts. Unit rules live in lib/format.ts (formatValue) so a number reads the same in a chart
// tooltip, a table and a stats strip; this module only adds axis ticks and color interpolation.

import { compactNumber, formatValue as formatUnitValue, percentileTick } from './value-format.js'

/** formatValue with unit synonyms resolved first: 'USD/bbl' and '$/bbl' read as '$93.68', like 'USD/barrel'. */
export function formatValue(value: number | null | undefined, unit: string): string {
  return formatUnitValue(value, canonicalUnit(unit) === canonicalUnit('USD/barrel') ? 'USD/barrel' : unit)
}

/** Axis tick label: compact number, or a rounded percentile. */
export function axisTick(value: number, unit: string, digits = 1): string {
  if (!Number.isFinite(value)) return ''
  if (unit === 'percentile') return percentileTick(value)
  if (unit === '%' || unit === 'pp') return `${Number(value.toFixed(Math.abs(value) < 10 ? 1 : 0))}${unit === '%' ? '%' : ''}`
  return compactNumber(value, digits)
}

/** Price label precision for a unit when the source does not state one. */
export function defaultDecimals(unit: string): number {
  if (unit === 'USD/gallon' || unit === 'USD/gal') return 4
  if (unit === 'USD/barrel' || unit === 'USD/bbl' || unit === 'index') return 2
  return 2
}

function hex(c: string): [number, number, number] {
  const v = parseInt(c.slice(1), 16)
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

/** Color at t in [0, 1] along hex `stops` (linear in RGB). */
export function scaleColor(stops: readonly string[], t: number): string {
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(x))
  const f = x - i
  const a = hex(stops[i])
  const b = hex(stops[i + 1])
  const mix = (k: number) => Math.round(a[k] + (b[k] - a[k]) * f).toString(16).padStart(2, '0')
  return `#${mix(0)}${mix(1)}${mix(2)}`
}

const UNIT_SYNONYMS: Array<[RegExp, string]> = [
  [/\bbarrels?\b/g, 'bbl'], [/\bgallons?\b/g, 'gal'], [/\bthousand bbl\b/g, 'kb'], [/\bmbbl\b/g, 'kb'], [/\$/g, 'usd'], [/\s+/g, ''],
]

/** Comparable form of a unit label: 'USD/barrel', 'usd/bbl' and '$/bbl' are the same axis unit. */
export function canonicalUnit(unit: string): string {
  let u = unit.trim().toLowerCase()
  for (const [pattern, replacement] of UNIT_SYNONYMS) u = u.replace(pattern, replacement)
  return u
}

/** Text color readable on a '#rrggbb' background (WCAG relative luminance threshold). */
export function readableText(background: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(background)) return '#f1f5f9'
  const v = parseInt(background.slice(1), 16)
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const l = 0.2126 * lin((v >> 16) & 255) + 0.7152 * lin((v >> 8) & 255) + 0.0722 * lin(v & 255)
  // Contrast against white (#f1f5f9 ≈ 0.91) vs against near-black (#0b1220 ≈ 0.006): pick the larger.
  return (0.91 + 0.05) / (l + 0.05) >= (l + 0.05) / (0.006 + 0.05) ? '#f1f5f9' : '#0b1220'
}
