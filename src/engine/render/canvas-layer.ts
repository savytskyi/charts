// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

export function canvasLayer(className: string) {
  const canvas = document.createElement("canvas")
  canvas.className = className
  Object.assign(canvas.style, { position: "absolute", inset: "0", width: "100%", height: "100%", pointerEvents: "none" })
  canvas.setAttribute("aria-hidden", "true")
  const context = canvas.getContext("2d")
  if (!context) throw new Error("Canvas 2D is unavailable")
  return context
}

export function sizeLayer(context: CanvasRenderingContext2D, width: number, height: number, dpr: number) {
  context.canvas.width = Math.round(width * dpr)
  context.canvas.height = Math.round(height * dpr)
  context.setTransform(dpr, 0, 0, dpr, 0, 0)
}
