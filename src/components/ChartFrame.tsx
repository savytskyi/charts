// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react'
import { ErrorState, LoadingState, NoData } from './presentation.js'
import type { DataQuality } from '../core/types.js'

/** Panel chrome shared by every chart: heading, toolbar, one of loading/error/empty/content, provenance notes. */
export function ChartFrame({ title, subtitle, toolbar, status, error, context, retry, empty, emptyLabel, notes, quality, children, height = 360 }: {
  title: string
  subtitle?: ReactNode
  toolbar?: ReactNode
  status: 'loading' | 'error' | 'ready'
  error?: string
  context?: string
  retry?: () => void
  /** Ready but nothing to draw (no observations in the window). */
  empty?: boolean
  emptyLabel?: string
  notes?: string[]
  /** What the values are and how complete they are; warnings stay visible, statements fold. */
  quality?: DataQuality
  children?: ReactNode
  height?: number
}) {
  return <section
    className="min-w-0 space-y-[var(--space-stack)] rounded-panel border border-edge bg-panel p-[var(--space-panel)]"
    aria-label={title}
    data-chart-state={status === 'ready' && empty ? 'empty' : status}
  >
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold leading-5 text-foreground">{title}</h2>
        {subtitle ? <p className="text-[11px] text-muted">{subtitle}</p> : null}
      </div>
      {toolbar ? <div className="flex flex-wrap items-center gap-2">{toolbar}</div> : null}
    </div>
    {status === 'loading' ? <div style={{ height }}><LoadingState compact label="Loading chart data…" /></div>
      : status === 'error' ? <ErrorState title="Chart data could not be loaded" message={error || 'Unknown error'} context={context} retry={retry} />
      : empty ? <NoData label={emptyLabel} />
      : children}
    {quality ? <QualityNote quality={quality} /> : null}
    {notes?.length ? <ul className="space-y-0.5 text-[11px] text-muted">{notes.map((note, i) => <li key={i}>{note}</li>)}</ul> : null}
  </section>
}

export function QualityNote({ quality }: { quality: DataQuality }) {
  return <div className="space-y-1 text-[11px]" data-quality-basis={quality.basis}>
    {quality.warnings.map((w, i) => <p key={i} className="text-amber">⚠ {w}</p>)}
    <details className="text-muted">
      <summary className="cursor-pointer select-none">Data: {quality.basis}</summary>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">{quality.statements.map((s, i) => <li key={i}>{s}</li>)}</ul>
    </details>
  </div>
}
