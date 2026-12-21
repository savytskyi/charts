// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { axisDragFactor, axisFraction, normalizeWheel } from '../engine/controller/wheel.js'
import { drawDepth, type DepthOverlay, type DepthRasterOptions, type DepthView, type Display } from './canvas.js'
import { clampTime, depthInsets, inspect, milliseconds, plot, priceRange, transform, type Heatmap, type LiveDepth, type PlotPoint, type Range, type WallMarker } from './viewport.js'

export const DEFAULT_DEPTH_DISPLAY: Display = { logarithmic: true, intensity: 1, contrast: 1, minimum: 0, overlay: 'last', bubbles: true }

type Zone = 'time' | 'price' | 'plot' | 'outside'
type Gesture = { pointer: number; point: PlotPoint; zone: Zone; time: Range; prices?: Range }
type WheelState = DepthView & { timer?: number; frame?: number }
export type DepthPointer = { point: PlotPoint; area: ReturnType<typeof plot>; time: Range; prices?: Range }

export interface MarketDepthCanvasProps extends DepthRasterOptions {
  data: Heatmap
  /** Two planar Float32 channels in row-major order, highest price row first. */
  values?: Float32Array
  /** Original quantities for inspection when displaying a prepared intensity raster. */
  inspectValues?: Float32Array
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
  /** Change to cancel an in-progress gesture, for example when applying a preset. */
  navigationKey?: number | string
  onResetAxis?: (axis: 'time' | 'price') => void
  onPlotHover?: (pointer: DepthPointer | undefined) => void
  onPlotClick?: (pointer: DepthPointer) => void
  onInspect?: (reading: ReturnType<typeof inspect> | undefined) => void
  onPreview?: (preview: boolean) => void
  height?: number | string
  className?: string
  ariaLabel?: string
}

function zoneAt({ x, y }: PlotPoint): Zone {
  if (y < 0) return 'outside'
  if (y > 1) return x >= 0 && x <= 1 ? 'time' : 'outside'
  return x < 0 || x > 1 ? 'price' : 'plot'
}

function locate(event: { clientX: number; clientY: number }, node: HTMLCanvasElement) {
  const rect = node.getBoundingClientRect()
  const area = plot(rect.width, rect.height)
  return { area, point: { x: (event.clientX - rect.left - area.left) / area.width,
    y: (event.clientY - rect.top - area.top) / area.height } }
}

function cancelWheel(state: WheelState) {
  window.clearTimeout(state.timer)
  if (state.frame != null) cancelAnimationFrame(state.frame)
}

export function MarketDepthCanvas({
  data, values, inspectValues, display = DEFAULT_DEPTH_DISPLAY, live, marker, overlay, view, bounds, maxSpan = Infinity, minSpan,
  timeZone = 'UTC', reference, precolored, opacity, navigationKey, onNavigate, onResetAxis, onInspect, onPreview, onPlotHover, onPlotClick,
  height = 'clamp(280px,44vw,520px)', className, ariaLabel = `Market Depth in ${timeZone}`,
}: MarketDepthCanvasProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const pending = useRef<WheelState>({})
  const [hover, setHover] = useState<ReturnType<typeof locate>>()
  const [drag, setDrag] = useState<DepthView>()
  const [wheelView, setWheelView] = useState<DepthView>()
  const activeRange: Range = view?.time ?? [milliseconds(data.start_ns), milliseconds(data.end_ns)]
  const selectedPrice = view?.prices ?? priceRange(data)
  const domain: Range = bounds ?? [milliseconds(data.range_start_ns), milliseconds(data.range_end_ns)]
  const preview = drag ?? wheelView
  const [start, end] = preview?.time ?? activeRange
  const [low, high] = preview?.prices ?? selectedPrice ?? []
  const canNavigate = Boolean(onNavigate)

  const report = useEffectEvent(() => {
    onPreview?.(Boolean(preview))
    onPlotHover?.(hover && !preview ? { ...hover, time: activeRange, prices: selectedPrice } : undefined)
    onInspect?.(hover && !preview ? inspect(data, inspectValues ?? (precolored ? undefined : values),
      hover.point, activeRange, selectedPrice) : undefined)
  })
  useEffect(() => { report() }, [data, hover, preview, values, inspectValues, precolored, start, end, low, high])

  const render = useEffectEvent((node: HTMLCanvasElement) => drawDepth(node, data, values, display, live, marker, {
    time: [start, end],
    prices: low == null || high == null ? undefined : [low, high],
  }, overlay, { timeZone, reference, precolored, opacity }))
  useEffect(() => {
    if (canvas.current) render(canvas.current)
  }, [data, values, display, live, marker, overlay, timeZone, reference, precolored, opacity, start, end, low, high])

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

  useLayoutEffect(() => {
    cancelWheel(pending.current)
    pending.current = {}
    gesture.current = null
    setDrag(undefined)
    setWheelView(undefined)
  }, [navigationKey, canNavigate])

  const wheel = useEffectEvent((event: WheelEvent, node: HTMLCanvasElement) => {
    if (gesture.current) return
    const state = pending.current
    const { point, area } = locate(event, node)
    const zone = zoneAt(point)
    const intent = normalizeWheel(event, area.width)
    if (!intent || zone === 'outside') return
    const vertical = zone === 'price' || (zone === 'plot' && event.altKey)
    const prices = state.prices ?? selectedPrice
    if (vertical) {
      if (intent.kind !== 'zoom' || !prices) return
      state.prices = transform(prices, 1 / intent.factor, 1 - axisFraction(point.y))
    } else {
      const time = state.time ?? activeRange
      const anchor = axisFraction(point.x)
      const next = intent.kind === 'pan' ? transform(time, 1, .5, -intent.dx / area.width)
        : transform(time, 1 / intent.factor, anchor)
      state.time = clampTime(next, domain, maxSpan, minSpan, anchor)
    }
    event.preventDefault()
    if (state.frame == null) state.frame = requestAnimationFrame(() => {
      state.frame = undefined
      setWheelView({ time: state.time, prices: state.prices })
    })
    window.clearTimeout(state.timer)
    state.timer = window.setTimeout(() => {
      if (state.frame != null) cancelAnimationFrame(state.frame)
      pending.current = {}
      setWheelView(undefined)
      commit({ time: state.time, prices: state.prices })
    }, 120)
  })
  const commit = useEffectEvent((next: DepthView) => onNavigate?.(next))

  useEffect(() => {
    const node = canvas.current
    if (!node || !canNavigate) return
    const handle = (event: WheelEvent) => wheel(event, node)
    node.addEventListener('wheel', handle, { passive: false })
    return () => {
      cancelWheel(pending.current)
      pending.current = {}
      node.removeEventListener('wheel', handle)
    }
  }, [canNavigate])

  function finishWheel(save: boolean) {
    const state = pending.current
    cancelWheel(state)
    pending.current = {}
    setWheelView(undefined)
    if (save && (state.time || state.prices)) onNavigate?.({ time: state.time, prices: state.prices })
    return state
  }

  function dragView(first: Gesture, point: PlotPoint): DepthView {
    const dx = point.x - first.point.x, dy = point.y - first.point.y
    if (first.zone === 'time') {
      const anchor = axisFraction(first.point.x)
      return Math.abs(dx) >= .004 ? {
        time: clampTime(transform(first.time, axisDragFactor(dx), anchor), domain, maxSpan, minSpan, anchor),
      } : {}
    }
    if (first.zone === 'price') return Math.abs(dy) >= .006 && first.prices ? {
      prices: transform(first.prices, axisDragFactor(dy), 1 - axisFraction(first.point.y)),
    } : {}
    return {
      time: Math.abs(dx) >= .004 ? clampTime(transform(first.time, 1, .5, -dx), domain, maxSpan, minSpan) : undefined,
      prices: Math.abs(dy) >= .006 && first.prices ? transform(first.prices, 1, .5, dy) : undefined,
    }
  }

  function losePointer(event: PointerEvent<HTMLCanvasElement>) {
    if (gesture.current?.pointer !== event.pointerId) return
    gesture.current = null
    setDrag(undefined)
  }

  return <div style={{ position: 'relative', minWidth: 0 }}>
    <canvas ref={canvas} role="img" aria-label={ariaLabel} className={className}
      style={{ display: 'block', height, width: '100%', touchAction: canNavigate ? 'none' : undefined, cursor: 'crosshair' }}
      onPointerDown={event => {
        if ((!canNavigate && !onPlotClick) || !event.isPrimary || event.button !== 0) return
        const { point } = locate(event, event.currentTarget)
        const zone = zoneAt(point)
        if (zone === 'outside') return
        const state = finishWheel(true)
        gesture.current = { pointer: event.pointerId, point, zone, time: state.time ?? activeRange, prices: state.prices ?? selectedPrice }
        setHover(undefined)
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => {
        const location = locate(event, event.currentTarget)
        const first = gesture.current
        const zone = first?.zone ?? zoneAt(location.point)
        event.currentTarget.style.cursor = !canNavigate ? 'crosshair' : zone === 'price' ? 'ns-resize' :
          zone === 'time' ? 'ew-resize' : first ? 'grabbing' : 'crosshair'
        if (canNavigate && first?.pointer === event.pointerId) setDrag(dragView(first, location.point))
        else if (!first) setHover(zone === 'plot' ? location : undefined)
      }}
      onPointerLeave={() => setHover(undefined)}
      onLostPointerCapture={losePointer}
      onPointerCancel={losePointer}
      onPointerUp={event => {
        const first = gesture.current
        if (first?.pointer !== event.pointerId) return
        losePointer(event)
        const location = locate(event, event.currentTarget)
        const next = dragView(first, location.point)
        if (next.time || next.prices) onNavigate?.(next)
        else if (first.zone === 'plot' && zoneAt(location.point) === 'plot')
          onPlotClick?.({ ...location, time: first.time, prices: first.prices })
      }}
      onDoubleClick={event => {
        const zone = zoneAt(locate(event, event.currentTarget).point)
        if (!onResetAxis || (zone !== 'time' && zone !== 'price')) return
        finishWheel(false)
        onResetAxis(zone)
      }} />
    {hover && !preview && <div aria-hidden="true" style={{
      pointerEvents: 'none', position: 'absolute', inset: `${depthInsets.top}px ${depthInsets.right}px ${depthInsets.bottom}px ${depthInsets.left}px`,
      overflow: 'hidden', color: 'rgb(var(--color-foreground, 229 231 235) / .6)',
    }}>
      <div style={{ position: 'absolute', insetBlock: 0, left: `${hover.point.x * 100}%`, borderLeft: '1px dashed' }} />
      <div style={{ position: 'absolute', insetInline: 0, top: `${hover.point.y * 100}%`, borderTop: '1px dashed' }} />
    </div>}
  </div>
}
