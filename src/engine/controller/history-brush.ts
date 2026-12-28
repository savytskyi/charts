// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// History navigator (from Platform research-widgets/src/history-brush.ts): two sliders select observation bounds
// while the chart keeps owning its viewport, so wheel and drag navigation and the sliders stay in step.
import { atOrBefore, lowerBound } from "../../core/time.js"
import type { VisibleTimeRange } from "../link.js"

interface HistoryViewport {
  fullRange?: VisibleTimeRange;
  view(): { visibleTimeMs: VisibleTimeRange };
  setVisibleTimeRange(range: VisibleTimeRange): void;
}

/** Select observation bounds while the chart continues to own the elapsed-time viewport. */
/**
 * `plot` receives the chart's pointer and wheel input (the navigator re-reads the viewport after it); the navigator is
 * inserted after `place` (default: after `plot`). Returns a function that re-reads the viewport, for charts that
 * apply input asynchronously.
 */
export function mountHistoryBrush(plot: HTMLElement, dates: readonly number[], chart: HistoryViewport, signal: AbortSignal,
  place: HTMLElement = plot, format = (date: number) => new Date(date).toISOString().slice(0, 10)) {
  if (dates.length < 2 || signal.aborted) return () => {}
  const brush = document.createElement("fieldset")
  brush.className = "chart-history-brush"
  const title = document.createElement("legend")
  title.textContent = "History navigator"
  brush.append(title)
  const lastIndex = dates.length - 1
  const fullRange = chart.fullRange ?? chart.view().visibleTimeMs
  const from = (index: number) => index === 0 ? fullRange[0] : dates[index]!
  const to = (index: number) => index === lastIndex ? fullRange[1] : dates[index]!
  function handle(name: string) {
    const label = document.createElement("label")
    const slider = document.createElement("input")
    slider.type = "range"
    slider.min = "0"
    slider.max = String(lastIndex)
    const date = document.createElement("span")
    label.append(name, " ", slider, " ", date)
    brush.append(label)
    return { slider, date }
  }
  const start = handle("Start date")
  const end = handle("End date")
  const reset = document.createElement("button")
  reset.type = "button"
  reset.textContent = "Reset history navigator"
  brush.append(reset)
  place.after(brush)
  signal.addEventListener("abort", () => brush.remove(), { once: true })
  function sync() {
    const [from, to] = chart.view().visibleTimeMs
    // Dates are strictly increasing. Keep an exact right endpoint inclusive.
    const startIndex = Math.min(lowerBound(dates, from), lastIndex - 1)
    const last = atOrBefore(dates, to)
    const endIndex = Math.max(last, startIndex + 1)
    for (const [{ slider, date }, index] of [[start, startIndex], [end, endIndex]] as const) {
      slider.value = String(index)
      date.textContent = format(dates[index]!)
      slider.setAttribute("aria-valuetext", date.textContent)
    }
  }
  function select(changed: "start" | "end") {
    const first = start.slider.valueAsNumber
    const last = end.slider.valueAsNumber
    chart.setVisibleTimeRange(changed === "start"
      ? [from(Math.min(first, last - 1)), to(last)]
      : [from(first), to(Math.max(last, first + 1))])
    sync()
  }
  start.slider.addEventListener("input", () => select("start"), { signal })
  end.slider.addEventListener("input", () => select("end"), { signal })
  reset.addEventListener("click", () => {
    chart.setVisibleTimeRange(fullRange)
    sync()
  }, { signal })
  // The plot handles the pointer or wheel first, then the navigator reads its viewport.
  plot.addEventListener("pointermove", event => {
    if (event.buttons) sync()
  }, { signal })
  plot.addEventListener("pointerup", sync, { signal })
  plot.addEventListener("wheel", sync, { signal, passive: true })
  sync()
  return sync
}
