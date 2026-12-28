// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Time parsing, frequency, range windows and labels for every chart engine.
//
// Range presets reuse a common rule: a window is anchored to the dataset's final
// observation and counts calendar months back, clamping the day to the month end. Intraday data adds day windows.

import { availableRanges, monthsBefore, RANGE_MONTHS } from './ranges.js'
import type { Frequency, TimeBasis } from './types.js'

const DAY = 86_400_000

/** UTC ms of a source date: 'YYYY', 'YYYY-MM', 'YYYY-MM-DD', 'YYYY-Qn', or an ISO timestamp. Null when unparseable. */
export function parseTime(value: string | null | undefined): number | null {
  if (!value) return null
  const v = value.trim()
  let m = /^(\d{4})$/.exec(v)
  if (m) return Date.UTC(Number(m[1]), 0, 1)
  m = /^(\d{4})-(\d{2})$/.exec(v)
  if (m) return parseTime(`${v}-01`)
  m = /^(\d{4})-Q([1-4])$/i.exec(v)
  if (m) return Date.UTC(Number(m[1]), (Number(m[2]) - 1) * 3, 1)
  m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[Tt ])/.exec(v)
  if (m) {
    const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    // Reject rollovers such as 2024-02-31.
    if (new Date(t).toISOString().slice(0, 10) !== v.slice(0, 10)) return null
    if (v.length === 10) return t
  }
  const t = Date.parse(v)
  return Number.isFinite(t) ? t : null
}

/** Frequency from the median spacing of increasing times (used only when a source does not declare one). */
export function inferFrequency(times: readonly number[]): Frequency {
  if (times.length < 3) return 'irregular'
  const gaps: number[] = []
  for (let i = 1; i < times.length; i++) gaps.push(times[i] - times[i - 1])
  gaps.sort((a, b) => a - b)
  const median = gaps[Math.floor(gaps.length / 2)]
  if (median < 3_600_000) return 'intraday'
  if (median < DAY * 0.9) return 'hourly'
  if (median <= DAY * 1.5) return 'daily'
  if (median <= DAY * 8) return 'weekly'
  if (median <= DAY * 32) return 'monthly'
  if (median <= DAY * 93) return 'quarterly'
  if (median <= DAY * 367) return 'annual'
  return 'irregular'
}

const DAY_RANGES: Record<string, number> = { '1D': 1, '5D': 5 }

/** Range presets offered for a frequency (same lists as the Energy explorer; intraday adds day windows). */
export function rangePresets(frequency: Frequency): string[] {
  if (frequency === 'intraday') return ['1D', '5D', '1M', 'MAX']
  if (frequency === 'irregular') return availableRanges([], 'daily')
  return availableRanges([{ date: '', value: null }, { date: '', value: null }], frequency)
}

/** First UTC ms inside `range`, anchored to `lastMs`; null for 'MAX' or an unknown label (= everything). */
export function rangeStart(range: string, lastMs: number): number | null {
  if (range in DAY_RANGES) return lastMs - DAY_RANGES[range] * DAY
  const months = RANGE_MONTHS.find(([label]) => label === range)?.[1]
  return months ? monthsBefore(lastMs, months) : null
}

/** Index of the first time >= t in increasing `times` (times.length when none). */
export function lowerBound(times: readonly number[], t: number): number {
  let lo = 0
  let hi = times.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (times[mid] < t) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** Index of the last time <= t (-1 when none). */
export function atOrBefore(times: readonly number[], t: number): number {
  let lo = 0
  let hi = times.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (times[mid] <= t) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

/**
 * Largest spacing between two consecutive observations that still counts as contiguous (a line connects them).
 * Calendar ('continuous') sources break at any missed period, as the Energy explorer does (lib/energy.ts withGaps).
 * Trading-calendar sources ('trading') skip weekends and holidays without a break.
 */
export function maxContiguousGap(frequency: Frequency, calendar: 'continuous' | 'trading' = 'continuous'): number {
  const trading = calendar === 'trading'
  switch (frequency) {
    case 'intraday': return trading ? 3.5 * DAY : 2 * 3_600_000
    case 'hourly': return trading ? 3.5 * DAY : 3_600_000
    case 'daily': return trading ? 5 * DAY : DAY
    case 'weekly': return trading ? 10 * DAY : 7 * DAY
    case 'monthly': return 31 * DAY
    case 'quarterly': return 92 * DAY
    case 'annual': return 366 * DAY
    case 'irregular': return Infinity
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const formatters = new Map<string, Intl.DateTimeFormat>()

function zoned(ms: number, timezone: string): { y: number; mo: number; d: number; h: number; mi: number } {
  if (timezone === 'UTC') {
    const d = new Date(ms)
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() }
  }
  let format = formatters.get(timezone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
    })
    formatters.set(timezone, format)
  }
  const parts = format.formatToParts(new Date(ms))
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value)
  return { y: get('year'), mo: get('month') - 1, d: get('day'), h: get('hour'), mi: get('minute') }
}

/** Full label for tooltips: the precision the frequency carries (no invented day for monthly data). */
export function formatTimeLabel(ms: number, frequency: Frequency, basis: TimeBasis, timezone?: string): string {
  if (!Number.isFinite(ms)) return ''
  const instant = basis === 'instant'
  const c = instant ? zoned(ms, timezone || 'UTC') : (() => {
    const d = new Date(ms)
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() }
  })()
  const day = `${String(c.d).padStart(2, '0')} ${MONTHS[c.mo]} ${c.y}`
  if (frequency === 'annual') return String(c.y)
  if (frequency === 'quarterly') return `Q${Math.floor(c.mo / 3) + 1} ${c.y}`
  if (frequency === 'monthly') return `${MONTHS[c.mo]} ${c.y}`
  if (instant && (frequency === 'intraday' || frequency === 'hourly')) {
    const zone = timezone && timezone !== 'UTC' ? ` ${zoneAbbreviation(ms, timezone)}` : ' UTC'
    return `${day} ${String(c.h).padStart(2, '0')}:${String(c.mi).padStart(2, '0')}${zone}`
  }
  return day
}

export type TickUnit = 'minute' | 'day' | 'month' | 'year'

const HOUR = 3_600_000
// [unit, count, approximate length]: the first step giving at most `maxTicks` ticks wins.
const TICK_STEPS: Array<[TickUnit, number, number]> = [
  ['minute', 15, HOUR / 4], ['minute', 30, HOUR / 2], ['minute', 60, HOUR], ['minute', 120, 2 * HOUR], ['minute', 180, 3 * HOUR],
  ['minute', 360, 6 * HOUR], ['minute', 720, 12 * HOUR], ['day', 1, DAY], ['day', 2, 2 * DAY], ['day', 7, 7 * DAY], ['day', 14, 14 * DAY],
  ['month', 1, 30.4 * DAY], ['month', 2, 61 * DAY], ['month', 3, 91 * DAY], ['month', 6, 182 * DAY],
  ['year', 1, 365.25 * DAY], ['year', 2, 730 * DAY], ['year', 5, 1826 * DAY], ['year', 10, 3652 * DAY], ['year', 20, 7305 * DAY], ['year', 50, 18262 * DAY],
]

/**
 * Calendar-aligned ticks inside [start, end]: whole hours, midnights, Mondays, month starts or year starts, so labels
 * never repeat (two ticks in one month both reading "May 26") and years are evenly spaced. Instant data is aligned in
 * `timezone` (the offset at `start`; a daylight-saving change inside a sub-day window shifts ticks by the change).
 */
export function timeTicks(start: number, end: number, basis: TimeBasis, timezone?: string, maxTicks = 8): { ticks: number[]; unit: TickUnit } {
  if (!(end > start)) return { ticks: [], unit: 'day' }
  const span = end - start
  const [unit, count] = TICK_STEPS.find(([, , len]) => span / len <= maxTicks) ?? TICK_STEPS[TICK_STEPS.length - 1]
  const shift = basis === 'instant' && timezone ? utcOffsetMinutes(start, timezone) * 60_000 : 0
  // Work in "wall clock as UTC" time, then shift back.
  const lo = start + shift
  const hi = end + shift
  const out: number[] = []
  if (unit === 'minute' || unit === 'day') {
    const step = unit === 'minute' ? count * 60_000 : count * DAY
    // Weeks start on Monday (1970-01-05 was a Monday); day steps count from the epoch.
    const origin = unit === 'day' && count % 7 === 0 ? 4 * DAY : 0
    for (let t = Math.ceil((lo - origin) / step) * step + origin; t <= hi; t += step) out.push(t - shift)
  } else {
    const d = new Date(lo)
    let y = d.getUTCFullYear()
    let m = unit === 'year' ? 0 : d.getUTCMonth()
    if (unit === 'year') y = Math.ceil(y / count) * count
    else m = Math.ceil(m / count) * count
    for (;;) {
      const t = Date.UTC(y + Math.floor(m / 12), m % 12, 1)
      if (t > hi) break
      if (t >= lo) out.push(t - shift)
      if (unit === 'year') y += count
      else m += count
    }
  }
  return { ticks: out, unit }
}

/** Axis tick label for a tick produced by timeTicks with that unit. */
export function formatTimeTick(ms: number, unit: TickUnit, basis: TimeBasis, timezone?: string): string {
  if (!Number.isFinite(ms)) return ''
  const c = basis === 'instant' ? zoned(ms, timezone || 'UTC') : (() => {
    const d = new Date(ms)
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() }
  })()
  if (unit === 'year') return String(c.y)
  if (unit === 'month') return c.mo === 0 ? String(c.y) : `${MONTHS[c.mo]} ${String(c.y).slice(2)}`
  if (unit === 'day' || (c.h === 0 && c.mi === 0)) return `${c.d} ${MONTHS[c.mo]}`
  return `${String(c.h).padStart(2, '0')}:${String(c.mi).padStart(2, '0')}`
}

const INTRADAY_STEPS = [1, 2, 5, 10, 15, 30, 60, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200]

/** Elapsed ticks aligned to the display zone, including on both sides of a clock change. */
export function intradayTimeTicks(start: number, end: number, width: number, zone: string) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return []
  const count = Math.max(2, Math.floor(width / 82))
  const seconds = INTRADAY_STEPS.find(step => (end - start) <= count * step * 1000)
  const { at: transitions, offset } = zone === 'UTC' ? { at: [start], offset: [0] } : offsetTransitions(zone, start, end)
  if (seconds === undefined) {
    // Generate calendar ticks in wall-clock time, then map each tick back with its own offset.
    const localStart = start + offset[0] * 60_000
    const localEnd = end + offset.at(-1)! * 60_000
    const { ticks, unit } = timeTicks(localStart, localEnd, 'period', undefined, count)
    return ticks.flatMap(local => {
      const stamp = offset.map(minutes => local - minutes * 60_000).find((candidate, i) =>
        candidate >= transitions[i] && candidate < (transitions[i + 1] ?? Infinity) && candidate <= end)
      return stamp === undefined ? [] : [{ at: stamp, label: formatTimeTick(local, unit, 'period') }]
    })
  }
  const step = seconds * 1000
  const ticks = transitions.flatMap((lo, i) => {
    const shift = offset[i] * 60_000
    const next = transitions[i + 1] ?? Infinity
    const entries: number[] = []
    for (let t = Math.ceil((lo + shift) / step) * step - shift; t <= end && t < next; t += step) entries.push(t)
    return entries
  })
  let previousDate = ''
  const entries = ticks.map(at => {
    const { y, mo, d, h, mi } = zoned(at, zone)
    const date = `${y}-${mo}-${d}`
    const showDate = previousDate !== date
    previousDate = date
    const time = `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`
    const full = seconds < 60 ? `${time}:${String(new Date(at).getUTCSeconds()).padStart(2, '0')}` : time
    return { at, date, time: full, label: showDate ? `${d} ${MONTHS[mo]} ${full}` : full }
  })
  return entries.map(({ at, date, time, label }) => ({
    at, label: entries.some(other => other.at !== at && other.date === date && other.time === time)
      ? `${label} ${zoneAbbreviation(at, zone)}` : label,
  }))
}

function zoneAbbreviation(ms: number, timezone: string): string {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'short' })
    .formatToParts(new Date(ms)).find(p => p.type === 'timeZoneName')
  return part?.value ?? timezone
}

/** UTC offset of `timezone` at `ms`, in minutes (east positive). */
export function utcOffsetMinutes(ms: number, timezone: string): number {
  const c = zoned(ms, timezone)
  const local = Date.UTC(c.y, c.mo, c.d, c.h, c.mi)
  return Math.round((local - Math.floor(ms / 60_000) * 60_000) / 60_000)
}

/**
 * Offset transitions of `timezone` covering [startMs, endMs]: `at[i]` is the UTC ms from which `offset[i]` applies.
 * Found by sampling every 7 days (DST transitions are months apart) and bisecting each change to the minute.
 */
export function offsetTransitions(timezone: string, startMs: number, endMs: number): { at: number[]; offset: number[] } {
  const step = 7 * 86_400_000
  const at = [startMs]
  const offset = [utcOffsetMinutes(startMs, timezone)]
  let prevT = startMs
  let prev = offset[0]
  while (prevT < endMs) {
    const t = Math.min(prevT + step, endMs)
    const o = utcOffsetMinutes(t, timezone)
    if (o !== prev) {
      let lo = Math.floor(prevT / 60_000) * 60_000
      let hi = Math.ceil(t / 60_000) * 60_000
      while (hi - lo > 60_000) {
        const mid = Math.floor((lo + hi) / 2 / 60_000) * 60_000
        if (utcOffsetMinutes(mid, timezone) === prev) lo = mid
        else hi = mid
      }
      at.push(Math.max(startMs, hi))
      offset.push(o)
      prev = o
    }
    prevT = t
  }
  return { at, offset }
}
