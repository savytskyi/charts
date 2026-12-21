// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import type { CalendarFrequency } from './types.js'

export const RANGE_MONTHS = [ ['1M', 1], ['3M', 3], ['6M', 6], ['1Y', 12], ['3Y', 36], ['5Y', 60], ['10Y', 120], ['20Y', 240], ['30Y', 360] ] as const

/** UTC ms `months` calendar months before `value` (day clamped to month end): the range rule shared by every chart. */
export function monthsBefore(value: string | number, months: number): number {
  const cutoff = new Date(value)
  const day = cutoff.getUTCDate()
  cutoff.setUTCDate(1)
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months)
  const lastDay = new Date(Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1, 0)).getUTCDate()
  cutoff.setUTCDate(Math.min(day, lastDay))
  return cutoff.getTime()
}

export function availableRanges(points: readonly unknown[], frequency: CalendarFrequency): string[] {
  if (frequency === 'hourly' && points.length < 2) return ['MAX']
  const standard: Record<CalendarFrequency, string[]> = {
    hourly: ['1M', '3M', '6M', '1Y', 'MAX'],
    daily: ['1M', '3M', '6M', '1Y', '3Y', '5Y', 'MAX'],
    weekly: ['3M', '6M', '1Y', '3Y', '5Y', '10Y', 'MAX'],
    monthly: ['1Y', '3Y', '5Y', '10Y', 'MAX'],
    quarterly: ['1Y', '3Y', '5Y', '10Y', 'MAX'],
    annual: ['10Y', '20Y', '30Y', 'MAX'],
  }
  return standard[frequency]
}
