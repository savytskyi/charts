// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

export function compactNumber(value: number | null | undefined, digits = 1) {
  if (value == null || !Number.isFinite(value)) return 'No data'
  return new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: digits,
    signDisplay: 'auto'
  }).format(value)
}

/** Axis tick for a percentile (0-100) scale. Axis domains end at the raw data min/max, so ticks can be
 * unrounded values like 96.15384615384616; round them so the label fits the axis. */
export function percentileTick(value: number) {
  return Number.isFinite(value) ? `${Number(value.toFixed(1))}%` : ''
}

/** Unit of a difference between two values: a change in a % level (e.g. refinery utilization) is percentage points. */
export function changeUnit(unit: string) {
  return unit === '%' ? 'pp' : unit
}

export function formatValue(value: number | null | undefined, unit: string, signed = false) {
  if (value == null || !Number.isFinite(value)) return 'No data'
  const sign = signed && value > 0 ? '+' : ''
  if (unit === 'metric_tonnes') return `${sign}${(value / 1_000_000).toFixed(3)}m tonnes`
  if (unit === 'MBBL') return `${sign}${(value / 1000).toFixed(2)}m bbl`
  if (unit === 'MBBL/D' || unit === 'KBD') return `${sign}${(value / 1000).toFixed(2)}m b/d`
  if (/^[A-Z]{3} per [A-Z]{3}$/.test(unit)) return `${sign}${value.toFixed(4)} ${unit}`
  if (unit === 'USD/barrel') return `${sign}$${value.toFixed(2)}`
  if (unit === 'USD/MMBtu') return `${sign}$${value.toFixed(2)}/MMBtu`
  if (unit === 'BCF') return `${sign}${value.toFixed(0)} Bcf`
  if (unit === '%') return `${sign}${value.toFixed(2)}%`
  if (unit === 'pp') return `${sign}${value.toFixed(2)} pp`
  if (unit === 'z-score') return `${sign}${value.toFixed(2)}z`
  if (unit === 'percentile') return `${ordinal(value)} %ile`
  if (unit === 'rigs') return `${sign}${value.toFixed(0)} rigs`
  if (unit === 'contracts') return `${sign}${compactNumber(value, 1)} contracts`
  if (unit === 'index') return `${sign}${value.toFixed(2)}`
  return `${sign}${compactNumber(value, 2)}${unit ? ` ${unit}` : ''}`
}

export function ordinal(value: number) {
  const rounded = Math.round(value)
  const abs = Math.abs(rounded)
  const mod100 = abs % 100
  const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[abs % 10] || 'th'
  return `${rounded}${suffix}`
}
