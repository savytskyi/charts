// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

/** Resolve dashboard custom properties before handing colors to a Canvas 2D context. */
export function canvasColors(host: HTMLElement) {
  const values = getComputedStyle(host)
  return (color: string) => color.replace(/var\((--[\w-]+)\)/g, (_, property: string) => values.getPropertyValue(property).trim())
}
