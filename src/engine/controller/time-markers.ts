// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

export interface TimeEvent {
  id: string;
  timeMs: bigint;
  label: string;
  detail?: string;
}

/** Marker palette (defaults: Platform's light theme). */
export interface MarkerColors {
  background: string;
  text: string;
  border: string;
  active: string;
}

const LIGHT_MARKERS: MarkerColors = { background: "white", text: "#213b47", border: "#586773", active: "#d7ecef" }

export function orderedEvents(events: readonly TimeEvent[]) {
  const ids = new Set<string>()
  return events.map(event => {
    if (!event.id || !event.label.trim() || ids.has(event.id) || typeof event.timeMs !== "bigint"
        || event.timeMs < -8639999999999999n || event.timeMs > 8639999999999999n) {
      throw new Error("Expected unique event IDs, valid UTC times and nonempty event labels")
    }
    ids.add(event.id)
    return { ...event }
  }).sort((a, b) => a.timeMs < b.timeMs ? -1 : a.timeMs > b.timeMs ? 1 : 0)
}

export function mountTimeMarkers(plot: HTMLElement, events: readonly TimeEvent[],
  formatTime: (ms: number) => string, onSelect: () => void, colors: MarkerColors = LIGHT_MARKERS) {
  const buttons = new Map<number, { button: HTMLButtonElement; first: number }>()
  const seen = new Set<number>()
  const status = document.createElement("output")
  status.setAttribute("aria-label", "Selected event")
  status.style.cssText = "position:absolute;bottom:0;left:0;right:0;text-align:center;pointer-events:none"
  status.style.background = colors.background
  status.style.color = colors.text
  status.hidden = true
  plot.append(status)
  let selected = -1
  const sync = () => {
    let visible = false
    for (const [last, { button, first }] of buttons) {
      const active = selected >= first && selected <= last
      visible ||= active
      button.setAttribute("aria-pressed", String(active))
      button.style.backgroundColor = active ? colors.active : colors.background
    }
    if (!visible) {
      selected = -1
      status.hidden = true
    }
  }
  return {
    selected() {
      const event = events[selected]
      return event ? { ...event, timeMs: String(event.timeMs) } : null
    },
    clear() {
      if (selected < 0) return
      selected = -1
      status.hidden = true
      sync()
    },
    dispose() {
      for (const { button } of buttons.values()) {
        button.onclick = null
        button.remove()
      }
      buttons.clear()
      selected = -1
      status.remove()
    },
    draw(words: ArrayLike<number>, firstWord: number, end: number, y: number) {
      seen.clear()
      for (let i = firstWord; i < end; i += 3) {
        const x = words[i]!, first = words[i + 1]!, count = words[i + 2]!
        const last = first + count - 1
        seen.add(last)
        let group = buttons.get(last)
        if (!group) {
          const button = document.createElement("button")
          button.type = "button"
          button.className = "chart-time-marker"
          button.dataset.timeMs = String(events[last]!.timeMs)
          button.style.cssText = "position:absolute;transform:translate(-50%,-50%);width:22px;height:22px;padding:0;"
            + `border:1px solid ${colors.border};border-radius:50%;background:${colors.background};color:${colors.text};`
            + "font:12px system-ui;cursor:pointer;z-index:1"
          group = { button, first: -1 }
          const marker = group
          button.onclick = () => {
            selected = selected > marker.first && selected <= last ? selected - 1 : last
            const event = events[selected]!
            status.textContent = [event.label, formatTime(Number(event.timeMs)), event.detail].filter(Boolean).join(" · ")
            status.hidden = false
            sync()
            onSelect()
          }
          buttons.set(last, group)
        }
        const { button } = group
        if (group.first !== first) {
          group.first = first
          const labels = events.slice(Math.max(first, last - 3), last + 1)
            .map(event => event.label + " · " + formatTime(Number(event.timeMs)))
          if (count > labels.length) labels.push("+" + (count - labels.length) + " earlier events")
          button.title = labels.join("\n")
          button.setAttribute("aria-label", labels.join(", "))
          button.textContent = count === 1 ? "◆" : count > 9 ? "9+" : String(count)
        }
        button.style.left = x + "px"
        button.style.top = y + "px"
        if (button.parentNode !== plot) plot.insertBefore(button, status)
      }
      for (const [last, { button }] of buttons) {
        if (seen.has(last)) continue
        button.onclick = null
        button.remove()
        buttons.delete(last)
      }
      sync()
    },
  }
}
