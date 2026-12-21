// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from 'react'
import { normalizeWheel } from '../engine/controller/wheel.js'
import { drawDepth, type DepthOverlay, type DepthView, type Display } from './canvas.js'
import { clampTime, inspect, milliseconds, plot, priceRange, transform, type Heatmap, type LiveDepth, type PlotPoint, type Range, type WallMarker } from './viewport.js'

export const DEFAULT_DEPTH_DISPLAY: Display = { logarithmic: true, intensity: 1, contrast: 1, minimum: 0, overlay: 'last', bubbles: true }

export interface MarketDepthCanvasProps {
  data: Heatmap
  /** Two planar Float32 channels in row-major order, highest price row first. */
  values?: Float32Array
  display?: Display
  live?: LiveDepth
  marker?: WallMarker
  overlay?: DepthOverlay
  /** Requested bounds while the provider prepares a new raster from the same feed. */
  view?: DepthView
  bounds?: Range
  maxSpan?: number
  minSpan?: number
  onNavigate?: (view: DepthView) => void
  onInspect?: (reading: ReturnType<typeof inspect> | undefined) => void
  onPreview?: (preview: boolean) => void
  height?: number | string
  className?: string
  ariaLabel?: string
}

export function MarketDepthCanvas({
  data, values, display = DEFAULT_DEPTH_DISPLAY, live, marker, overlay, view, bounds, maxSpan = Infinity, minSpan,
  onNavigate, onInspect, onPreview, height = 'clamp(280px,44vw,520px)', className, ariaLabel = 'Market Depth in UTC',
}: MarketDepthCanvasProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const gesture = useRef<{ pointer: number; x: number; y: number } | null>(null)
  const pending = useRef<{ range?: Range; prices?: Range; timer?: number; frame?: number }>({})
  const [hover, setHover] = useState<PlotPoint>()
  const [drag, setDrag] = useState<DepthView>()
  const [wheelView, setWheelView] = useState<DepthView>()
  const activeRange: Range = view?.time ?? [milliseconds(data.start_ns), milliseconds(data.end_ns)]
  const selectedPrice = view?.prices ?? priceRange(data)
  const domain: Range = bounds ?? [milliseconds(data.range_start_ns), milliseconds(data.range_end_ns)]
  const preview = drag ?? wheelView
  const canNavigate = Boolean(onNavigate)

  const report = useEffectEvent(() => {
    onPreview?.(Boolean(preview))
    onInspect?.(hover && !preview && !view ? inspect(data, values, hover) : undefined)
  })
  useEffect(() => { report() }, [data, hover, preview, values, view])

  const render = useEffectEvent((node: HTMLCanvasElement) => drawDepth(node, data, values, display, live, marker, {
    time: preview?.time ?? view?.time,
    prices: preview?.prices ?? view?.prices,
  }, overlay))
  useEffect(() => {
    if (canvas.current) render(canvas.current)
  }, [data, values, display, live, marker, overlay, preview, view])

  useEffect(() => {
    const node = canvas.current
    if (!node) return
    const redraw = () => render(node)
    const resize = new ResizeObserver(redraw)
    const theme = new MutationObserver(redraw)
    resize.observe(node)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] })
    return () => {
      resize.disconnect()
      theme.disconnect()
    }
  }, [])

  const wheel = useEffectEvent((event: WheelEvent, node: HTMLCanvasElement) => {
    const state = pending.current
    const rect = node.getBoundingClientRect()
    const area = plot(rect.width, rect.height)
    const x = (event.clientX - rect.left - area.left) / area.width
    const y = (event.clientY - rect.top - area.top) / area.height
    const intent = normalizeWheel(event, rect.width)
    if (!intent || x < 0 || y < 0 || y > 1) return
    event.preventDefault()
    const time = state.range ?? activeRange
    const prices = state.prices ?? selectedPrice
    if (intent.kind === 'zoom' && prices && (event.altKey || x > 1)) {
      state.prices = transform(prices, 1 / intent.factor, 1 - y)
    } else {
      const next = intent.kind === 'pan' ? transform(time, 1, .5, -intent.dx / area.width)
        : transform(time, 1 / intent.factor, Math.min(1, x))
      state.range = clampTime(next, domain, maxSpan, minSpan)
    }
    if (state.frame == null) state.frame = requestAnimationFrame(() => {
      state.frame = undefined
      setWheelView({ time: state.range, prices: state.prices })
    })
    window.clearTimeout(state.timer)
    state.timer = window.setTimeout(() => {
      const next = { time: state.range, prices: state.prices }
      state.range = state.prices = undefined
      setWheelView(undefined)
      commit(next)
    }, 120)
  })
  const commit = useEffectEvent((next: DepthView) => onNavigate?.(next))

  useEffect(() => {
    const node = canvas.current
    if (!node || !canNavigate) return
    const state = pending.current
    const handle = (event: WheelEvent) => wheel(event, node)
    node.addEventListener('wheel', handle, { passive: false })
    return () => {
      window.clearTimeout(state.timer)
      if (state.frame != null) cancelAnimationFrame(state.frame)
      state.frame = state.range = state.prices = undefined
      setWheelView(undefined)
      node.removeEventListener('wheel', handle)
    }
  }, [canNavigate])

  function local(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const area = plot(rect.width, rect.height)
    return { x: (event.clientX - rect.left - area.left) / area.width, y: (event.clientY - rect.top - area.top) / area.height }
  }

  return <div style={{ position: 'relative', minWidth: 0 }}>
    <canvas ref={canvas} role="img" aria-label={ariaLabel} className={className}
      style={{ display: 'block', height, width: '100%', touchAction: canNavigate ? 'none' : undefined,
        cursor: drag ? 'grabbing' : 'crosshair' }}
      onPointerDown={event => {
        if (!canNavigate || event.button !== 0) return
        gesture.current = { pointer: event.pointerId, ...local(event) }
        setHover(undefined)
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => {
        const point = local(event)
        const first = gesture.current
        if (first?.pointer === event.pointerId) {
          setDrag({
            time: transform(activeRange, 1, .5, first.x - point.x),
            prices: selectedPrice && transform(selectedPrice, 1, .5, point.y - first.y),
          })
        } else {
          setHover(point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1 ? point : undefined)
        }
      }}
      onPointerLeave={() => setHover(undefined)}
      onPointerCancel={() => {
        gesture.current = null
        setDrag(undefined)
      }}
      onPointerUp={event => {
        const first = gesture.current
        gesture.current = null
        setDrag(undefined)
        if (first?.pointer !== event.pointerId) return
        const point = local(event)
        const x = first.x - point.x
        const y = point.y - first.y
        const time = Math.abs(x) > .01 ? clampTime(transform(activeRange, 1, .5, x), domain, maxSpan, minSpan) : undefined
        const prices = Math.abs(y) > .015 && selectedPrice ? transform(selectedPrice, 1, .5, y) : undefined
        if (time || prices) onNavigate?.({ time, prices })
      }} />
    {hover && <div aria-hidden="true" style={{
      pointerEvents: 'none', position: 'absolute', inset: '10px 89px 32px 6px', overflow: 'hidden', color: 'rgb(var(--color-foreground, 229 231 235) / .6)',
    }}>
      <div style={{ position: 'absolute', insetBlock: 0, left: `${hover.x * 100}%`, borderLeft: '1px dashed' }} />
      <div style={{ position: 'absolute', insetInline: 0, top: `${hover.y * 100}%`, borderTop: '1px dashed' }} />
    </div>}
  </div>
}
