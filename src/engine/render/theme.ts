// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Style ids from the core → colors. Rust never emits colors (ADR-003).

export interface ChartTheme {
  background: string;
  grid: string;
  axisBackground: string;
  axisBorder: string;
  axisText: string;
  up: string;
  down: string;
  volumeUp: string;
  volumeDown: string;
  /** Buckets whose volume is a partial sum (some bars missing volume). */
  volumePartial: string;
  crosshair: string;
  crosshairLabelBg: string;
  crosshairLabelText: string;
  lastPriceText: string;
  /** OHLCV legend (ADR-004): symbol, muted keys/interval, unchanged values, badges. */
  legendTitle: string;
  legendKey: string;
  legendFlat: string;
  legendBadge: string;
  /** Suspect-bar badge. */
  warning: string;
  /** Earnings markers (ADR-005): fill/outline, glyph on a filled marker, hover ring. */
  eventFill: string;
  eventText: string;
  eventRing: string;
  /** Event tooltip. */
  tipBackground: string;
  tipBorder: string;
  tipTitle: string;
}

export const LIGHT: ChartTheme = {
  background: "#ffffff",
  grid: "#eef0f3",
  axisBackground: "#ffffff",
  axisBorder: "#d6dae0",
  axisText: "#3b4250",
  up: "#089981",
  down: "#f23645",
  volumeUp: "rgba(8, 153, 129, 0.35)",
  volumeDown: "rgba(242, 54, 69, 0.35)",
  volumePartial: "rgba(120, 123, 134, 0.35)",
  crosshair: "#9598a1",
  crosshairLabelBg: "#363a45",
  crosshairLabelText: "#ffffff",
  lastPriceText: "#ffffff",
  legendTitle: "#131722",
  legendKey: "#787b86",
  legendFlat: "#3b4250",
  legendBadge: "#787b86",
  warning: "#b26a00",
  eventFill: "#2962ff",
  eventText: "#ffffff",
  eventRing: "#131722",
  tipBackground: "#ffffff",
  tipBorder: "#d6dae0",
  tipTitle: "#131722",
}

export const DARK: ChartTheme = {
  background: "#131722",
  grid: "#1e2230",
  axisBackground: "#131722",
  axisBorder: "#2a2e39",
  axisText: "#b2b5be",
  up: "#22ab94",
  down: "#f7525f",
  volumeUp: "rgba(34, 171, 148, 0.4)",
  volumeDown: "rgba(247, 82, 95, 0.4)",
  volumePartial: "rgba(149, 152, 161, 0.4)",
  crosshair: "#787b86",
  crosshairLabelBg: "#4a4e5a",
  crosshairLabelText: "#ffffff",
  lastPriceText: "#ffffff",
  legendTitle: "#d1d4dc",
  legendKey: "#868993",
  legendFlat: "#b2b5be",
  legendBadge: "#868993",
  warning: "#f5a623",
  eventFill: "#5b8cff",
  eventText: "#0b0e14",
  eventRing: "#d1d4dc",
  tipBackground: "#1e222d",
  tipBorder: "#363a45",
  tipTitle: "#d1d4dc",
}
