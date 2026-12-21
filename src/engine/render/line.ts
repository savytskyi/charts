// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Limit the slope to preserve monotonicity between adjacent observations.
function slope(before: number, after: number, left: number, right: number) {
  if (!left || !right || Math.sign(before) !== Math.sign(after)) return 0
  const weighted = (before * right + after * left) / (left + right)
  return Math.sign(before) * Math.min(2 * Math.abs(before), 2 * Math.abs(after), Math.abs(weighted))
}

// At full density a single horizontal scanline can intersect thousands of
// edges. Time-ordered vertices cross each vertical column in a bounded span.
// Quarter-turn the bitmap during rasterization, then blit it back 1:1 before
// drawing text. Canvas still owns stroke joins, dash phase and antialiasing.
export class LinePainter {
  private rotated?: CanvasRenderingContext2D

  private readonly main: CanvasRenderingContext2D

  constructor(main: CanvasRenderingContext2D) {
    this.main = main
  }

  begin(dpr: number): CanvasRenderingContext2D {
    this.rotated ??= document.createElement("canvas").getContext("2d") ?? undefined
    const ctx = this.rotated
    if (!ctx) return this.main
    const { width, height } = this.main.canvas
    if (ctx.canvas.width !== height || ctx.canvas.height !== width) {
      ctx.canvas.width = height
      ctx.canvas.height = width
    } else {
      ctx.resetTransform()
      ctx.clearRect(0, 0, height, width)
    }
    ctx.setTransform(0, dpr, -dpr, 0, height, 0)
    return ctx
  }

  path(
    ctx: CanvasRenderingContext2D, vertices: Float64Array, start: number, end: number, stroke: number,
    interpolation: "linear" | "monotone" | "step" | "step-before" | "step-after" = "linear",
  ) {
    ctx.beginPath()
    for (let i = start; i < end; i += 3) {
      const x = vertices[i]!, y = vertices[i + 1]!
      if (vertices[i + 2]) {
        const previousX = vertices[i - 3]!, previousY = vertices[i - 2]!
        if (interpolation === "monotone" && previousX < x) {
          const left = vertices[i - 6], right = vertices[i + 3]
          const interval = x - previousX
          const current = (y - previousY) / interval
          const before = left !== undefined && vertices[i - 1] && left < previousX
            ? slope((previousY - vertices[i - 5]!) / (previousX - left), current, previousX - left, interval)
            : current
          const after = right !== undefined && vertices[i + 5] && x < right
            ? slope(current, (vertices[i + 4]! - y) / (right - x), interval, right - x)
            : current
          const third = interval / 3
          ctx.bezierCurveTo(previousX + third, previousY + before * third, x - third, y - after * third, x, y)
        } else {
          if (interpolation.startsWith("step")) {
            const middle = interpolation === "step-before" ? previousX : interpolation === "step-after" ? x : (previousX + x) / 2
            ctx.lineTo(middle, previousY)
            ctx.lineTo(middle, y)
          }
          ctx.lineTo(x, y)
        }
      } else {
        ctx.moveTo(x, y)
        if (i + 5 >= end || !vertices[i + 5]) {
          ctx.fillRect(x - stroke / 2, y - stroke / 2, stroke, stroke)
        }
      }
    }
    ctx.stroke()
  }

  fill(ctx: CanvasRenderingContext2D, vertices: Float64Array, start: number, end: number) {
    if (start === end) return
    ctx.beginPath()
    for (let i = start; i < end;) {
      const first = i
      ctx.moveTo(vertices[i]!, vertices[i + 1]!)
      i += 4
      while (i < end && vertices[i + 3]) {
        ctx.lineTo(vertices[i]!, vertices[i + 1]!)
        i += 4
      }
      for (let j = i - 4; j >= first; j -= 4) {
        ctx.lineTo(vertices[j]!, vertices[j + 2]!)
      }
      ctx.closePath()
    }
    ctx.fill()
  }

  finish(ctx: CanvasRenderingContext2D) {
    if (ctx === this.main || !ctx.canvas.width || !ctx.canvas.height) return
    this.main.save()
    this.main.setTransform(0, -1, 1, 0, 0, this.main.canvas.height)
    this.main.drawImage(ctx.canvas, 0, 0)
    this.main.restore()
  }

  dispose() {
    if (this.rotated) {
      this.rotated.canvas.width = 0
      this.rotated = undefined
    }
  }
}
