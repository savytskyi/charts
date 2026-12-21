// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Monthly return statistics as tables (Platform research-widgets `monthlyReturnStatistics`): per calendar month the
// window's sample, mean, median, positive/negative shares, best and worst years, the statistics before exclusions when
// years are excluded, and the current year; a folded year × month table of every individual return; month rankings.

import type { CurrentReturn, MonthlyReturnResult, PeriodReturns } from '../core/returns.js'
import { POSITIVE_PRICE_NOTE } from '../core/align.js'
import { MONTHS } from '../core/returns.js'

const pct = (v: number | null | undefined, digits = 1) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`)
const share = (v: number | null) => (v == null ? '—' : `${Math.round(v)}%`)
const tone = (v: number | null | undefined) => (v == null ? 'text-muted' : v > 0 ? 'text-positive' : v < 0 ? 'text-negative' : '')

function current(c: CurrentReturn) {
  if (c.status === 'not-yet-observed') return <span className="text-muted">Not yet observed</span>
  if (c.status === 'non-positive-price') return <span className="text-muted" title={POSITIVE_PRICE_NOTE}>Inapplicable</span>
  if (c.status === 'missing') return <span className="text-muted">Missing</span>
  return <span className={tone(c.value)}>{pct(c.value)}{c.status === 'provisional' ? <span className="ml-1 text-[10px] text-amber">to date</span> : null}</span>
}

export function ReturnsTable({ result }: { result: MonthlyReturnResult }) {
  const compare = result.excludedYears.length > 0
  const periods: Array<{ label: string; row: PeriodReturns }> = [
    ...result.months.map(m => ({ label: MONTHS[m.month - 1], row: m as PeriodReturns })),
    { label: 'Year', row: result.annual },
  ]
  const r = result.rankings
  return <div className="space-y-2 text-[11px]">
    {result.hasNonPositivePrices ? <p className="text-muted">{POSITIVE_PRICE_NOTE}</p> : null}
    <div className="overflow-x-auto">
      <table className="w-full min-w-[42rem] border-collapse tabular-nums">
        <caption className="pb-1 text-left text-muted">Historical monthly returns {result.windowYears[0]}–{result.windowYears[result.windowYears.length - 1]} and {result.currentYear}</caption>
        <thead className="text-muted"><tr className="border-b border-edge text-right">
          <th scope="col" className="py-1 text-left font-medium">Period</th><th scope="col" className="font-medium">Sample</th>
          <th scope="col" className="font-medium">Mean</th><th scope="col" className="font-medium">Median</th>
          <th scope="col" className="font-medium">Positive</th><th scope="col" className="font-medium">Negative</th>
          <th scope="col" className="font-medium">Best</th><th scope="col" className="font-medium">Worst</th>
          {compare ? <><th scope="col" className="font-medium">Mean before exclusions</th><th scope="col" className="font-medium">Sample before</th></> : null}
          <th scope="col" className="font-medium">{result.currentYear}</th>
        </tr></thead>
        <tbody>{periods.map(({ label, row: { historical: h, withoutExclusions: w, current: c } }) =>
          <tr key={label} className={`border-b border-edge/50 text-right ${label === 'Year' ? 'font-semibold' : ''}`}>
            <th scope="row" className="py-1 text-left font-medium text-foreground">{label}</th>
            <td title={h.incompleteYears.length ? `No return in ${h.incompleteYears.join(', ')}` : undefined}>
              {h.sampleSize}
              {h.incompleteYears.length ? <span className="text-amber">*</span> : null}
            </td>
            <td className={tone(h.mean)}>{pct(h.mean)}</td>
            <td className={tone(h.median)}>{pct(h.median)}</td>
            <td>{share(h.positiveShare)}</td>
            <td>{share(h.negativeShare)}</td>
            <td>{h.best ? <><span className={tone(h.best.value)}>{pct(h.best.value)}</span> <span className="text-muted">{h.best.year}</span></> : '—'}</td>
            <td>{h.worst ? <><span className={tone(h.worst.value)}>{pct(h.worst.value)}</span> <span className="text-muted">{h.worst.year}</span></> : '—'}</td>
            {compare ? <><td className={tone(w?.mean)}>{pct(w?.mean)}</td><td>{w?.sampleSize ?? '—'}</td></> : null}
            <td>{current(c)}</td>
          </tr>)}</tbody>
      </table>
    </div>
    {r ? <p className="text-muted">Strongest mean: <b className="text-foreground">
      {MONTHS[r.strongest - 1]}
    </b> · weakest mean: <b className="text-foreground">
        {MONTHS[r.weakest - 1]}
      </b> ·
      most often positive: <b className="text-foreground">
        {MONTHS[r.mostOftenPositive - 1]}
      </b> · most often negative: <b className="text-foreground">
        {MONTHS[r.mostOftenNegative - 1]}
      </b>
      {periods.some(p => p.row.historical.incompleteYears.length) ? <> · <span className="text-amber">*</span> some window years have no return for that month</> : null}</p> : null}
    <details>
      <summary className="cursor-pointer text-muted hover:text-white">Every monthly return by year</summary>
      <div className="mt-1 overflow-x-auto">
        <table className="w-full min-w-[42rem] border-collapse tabular-nums">
          <thead className="text-muted"><tr className="border-b border-edge text-right"><th scope="col" className="py-1 text-left font-medium">Year</th>
            {MONTHS.map(m => <th key={m} scope="col" className="font-medium">{m}</th>)}<th scope="col" className="font-medium">Year</th></tr></thead>
          <tbody>
            {result.windowYears.map((year, yi) => <tr
              key={year}
              className={`border-b border-edge/50 text-right ${result.excludedYears.includes(year) ? 'opacity-50' : ''}`}
            >
            <th
                scope="row"
                className="py-0.5 text-left font-medium text-foreground"
              >
                {year}
                {result.excludedYears.includes(year) ? <span className="ml-1 text-[10px] text-muted">excluded</span> : null}
              </th>
            {result.months.map(m => <td key={m.month} className={tone(m.distribution[yi].value)}>{pct(m.distribution[yi].value)}</td>)}
            <td className={tone(result.annual.distribution[yi].value)}>{pct(result.annual.distribution[yi].value)}</td>
          </tr>)}
          </tbody>
        </table>
      </div>
    </details>
  </div>
}
