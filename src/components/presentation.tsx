// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

const button = 'research-control rounded-panel border border-edge bg-elevated px-2.5 text-body font-medium text-accent-text hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40'

export function LoadingState({ label = 'Loading local data…', compact = false }: { label?: string; compact?: boolean }) {
  return (
    <div role="status" className={`flex ${compact ? 'min-h-12' : 'min-h-24'} items-center justify-center gap-2 rounded-panel border border-edge bg-panel px-3 text-center text-xs text-muted`}>
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse" aria-hidden="true" />
      {label}
    </div>
  )
}

export function ErrorState({ message, title, context, hint, details, retry, critical = false }: {
  message: string
  title?: string
  context?: string
  hint?: string | null
  details?: string
  retry?: () => void
  critical?: boolean
}) {
  return (
    <div role="alert" className={`flex flex-wrap items-start justify-between gap-2 rounded-panel border border-edge border-l-2 bg-panel px-3 py-2 text-sm ${critical ? 'border-l-negative' : 'border-l-amber'}`}>
      <div className="min-w-0 flex-1 break-words">
        {title && <p className="font-semibold text-foreground">{title}</p>}
        <p className={title ? 'text-subtle' : 'text-foreground'}>{message}</p>
        {context && <p className="text-xs text-muted">{context}</p>}
        {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
        {details && <details className="mt-1 text-xs text-muted">
          <summary className="cursor-pointer">Technical details</summary>
          <p className="mt-1 whitespace-pre-wrap font-mono">{details}</p>
        </details>}
      </div>
      {retry && <button className={button} type="button" onClick={retry}>Retry</button>}
    </div>
  )
}

export function NoData({ label = 'No usable observations in this view.' }: { label?: string }) {
  return <div className="flex min-h-16 items-center justify-center rounded-panel border border-dashed border-edge px-3 text-center text-sm text-muted">{label}</div>
}

export function ChartRangeControl<T extends string>({
  value,
  options,
  onChange,
  label
}: {
  value: T
  options: Array<{ value: T; label: string; disabled?: boolean; title?: string }>
  onChange: (value: T) => void
  label: string
}) {
  return (
    <div role="group" className="flex max-w-full gap-1 overflow-x-auto rounded-panel border border-edge bg-ink/60 p-1" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          disabled={option.disabled}
          title={option.title}
          onClick={() => onChange(option.value)}
          className={`whitespace-nowrap research-segment rounded-panel px-2.5 text-xs font-medium transition ${value === option.value ? 'bg-accent/15 text-accent-text' : option.disabled ? 'cursor-not-allowed text-muted' : 'text-muted hover:bg-hover hover:text-foreground'}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
