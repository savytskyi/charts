// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// From the repository root, run npm run build before exporting.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { Dir, Frame, Kind, LAYER_MAIN, PriceStyle } from '../../dist/engine/core/protocol.js'
import { bodyLeft, px, span } from '../../dist/engine/render/snap.js'
import { loadEngineSync, newChartCore } from '../../dist/engine/wasm.js'
import { intensity } from '../../dist/market-depth/viewport.js'

const WIDTH = 320
const HEIGHT = 120
const LEFT = 14
const RIGHT = 272
const TOP = 24
const BOTTOM = 85
const VOLUME_TOP = 89
const BASE = 105
const START_TIME = Date.UTC(2026, 0, 5, 9, 30)
const MINUTE = 60_000
const WINDOW = 42
const FPS = 25
const FRAMES = FPS * 10

const font = {
  A: [2, 5, 7, 5, 5], B: [6, 5, 6, 5, 6], C: [3, 4, 4, 4, 3], D: [6, 5, 5, 5, 6],
  E: [7, 4, 6, 4, 7], F: [7, 4, 6, 4, 4], G: [3, 4, 5, 5, 3], H: [5, 5, 7, 5, 5],
  I: [7, 2, 2, 2, 7], J: [1, 1, 1, 5, 2], K: [5, 5, 6, 5, 5], L: [4, 4, 4, 4, 7],
  M: [5, 7, 7, 5, 5], N: [5, 7, 7, 7, 5], O: [2, 5, 5, 5, 2], P: [6, 5, 6, 4, 4],
  Q: [2, 5, 5, 3, 1], R: [6, 5, 6, 5, 5], S: [3, 4, 2, 1, 6], T: [7, 2, 2, 2, 2],
  U: [5, 5, 5, 5, 7], V: [5, 5, 5, 5, 2], W: [5, 5, 7, 7, 5], X: [5, 5, 2, 5, 5],
  Y: [5, 5, 2, 2, 2], Z: [7, 1, 2, 4, 7],
  0: [7, 5, 5, 5, 7], 1: [2, 6, 2, 2, 7], 2: [6, 1, 2, 4, 7], 3: [6, 1, 2, 1, 6],
  4: [5, 5, 7, 1, 1], 5: [7, 4, 6, 1, 6], 6: [3, 4, 6, 5, 2], 7: [7, 1, 2, 2, 2],
  8: [2, 5, 2, 5, 2], 9: [2, 5, 3, 1, 6],
  '.': [0, 0, 0, 0, 2], ':': [0, 2, 0, 2, 0], '/': [1, 1, 2, 4, 4],
  '+': [0, 2, 7, 2, 0], '-': [0, 0, 7, 0, 0], '>': [4, 2, 1, 2, 4], ' ': [0, 0, 0, 0, 0],
}

const palettes = {
  phosphor: {
    bezel: '071309', panel: '000000', grid: '10351b', axis: '32864b', dim: '56a168',
    bright: 'b6f9bc', up: '86ff93', down: '48ba66', volumeUp: '337647', volumeDown: '24532f',
    fast: '60ac70', slow: '2a7042', tag: 'b6f9bc',
    bid: ['06180b', '092410', '11341a', '194825'],
    ask: ['08190d', '112815', '1d3821', '254d2b'],
  },
  vga: {
    bezel: '283298', panel: '000000', grid: '212754', axis: '525bc6', dim: '8996d7',
    bright: 'e0e9ff', up: '55ffff', down: 'ffaa55', volumeUp: '227e9c', volumeDown: '9a5037',
    fast: 'ffe063', slow: '8a91ff', tag: 'ffff55',
    bid: ['071228', '0b1b42', '112763', '153780'],
    ask: ['1e0a22', '30102a', '48172f', '62263b'],
  },
  amiga: {
    bezel: '241339', panel: '000000', grid: '251633', axis: '8656b9', dim: 'af86c4',
    bright: 'ffe5cf', up: '80ffdb', down: 'ff77b7', volumeUp: '258d87', volumeDown: 'a53e82',
    fast: 'ffcf76', slow: 'a48bff', tag: 'ffcf76',
    bid: ['091924', '11273e', '163957', '1b5062'],
    ask: ['1d0a2e', '311345', '471951', '622360'],
    copper: ['352052', '65376f', 'ac557e', 'e88779', 'ffbc85'],
  },
}

class Raster {
  bytes = Buffer.alloc(WIDTH * HEIGHT * 3)

  pixel(x, y, color) {
    if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) return
    const index = (y * WIDTH + x) * 3
    this.bytes[index] = color >>> 16
    this.bytes[index + 1] = color >>> 8
    this.bytes[index + 2] = color
  }

  rect(x, y, width, height, color) {
    for (let row = y; row < y + height; row++) {
      for (let col = x; col < x + width; col++) this.pixel(col, row, color)
    }
  }

  line(x, y, endX, endY, color) {
    const dx = Math.abs(endX - x)
    const dy = -Math.abs(endY - y)
    const stepX = x < endX ? 1 : -1
    const stepY = y < endY ? 1 : -1
    let error = dx + dy
    while (true) {
      this.pixel(x, y, color)
      if (x === endX && y === endY) break
      const twice = 2 * error
      if (twice >= dy) { error += dy; x += stepX }
      if (twice <= dx) { error += dx; y += stepY }
    }
  }

  text(x, y, content, color, size = 1) {
    for (const char of content) {
      for (const [row, bits] of font[char].entries()) {
        for (let col = 0; col < 3; col++) {
          if (bits & (4 >> col)) this.rect(x + col * size, y + row * size, size, size, color)
        }
      }
      x += 4 * size
    }
  }
}

function syntheticMarket() {
  const anchors = [[0, 99], [9, 101], [17, 100], [28, 102], [35, 101.8],
    [40, 102.2], [44, 99.3], [48, 100.3], [57, 103.5], [62, 103.1], [66, 104.25], [76, 104.4], [85, 101.7]]
  let state = 0x592cb1f
  const noise = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
  let segment = 0
  let previous = anchors[0][1]
  return Array.from({ length: 86 }, (_, index) => {
    if (index > anchors[segment + 1][0]) segment++
    const [start, a] = anchors[segment]
    const [end, b] = anchors[segment + 1]
    const open = previous + (noise() - 0.5) * 0.15
    const close = a + (b - a) * (index - start) / (end - start) + (noise() - 0.5) * 0.54
    previous = close
    return {
      open, close,
      high: Math.max(open, close) + 0.08 + noise() * 0.24,
      low: Math.min(open, close) - 0.08 - noise() * 0.25,
      volume: 12 + Math.round(32 * noise() + 92 * Math.abs(close - open)),
    }
  })
}

function projectMarket(core, bars, right, fixedRange) {
  core.loadOhlcv({
    time: BigInt64Array.from(bars, (_, i) => BigInt(START_TIME + i * MINUTE)),
    open: Float64Array.from(bars, bar => bar.open),
    high: Float64Array.from(bars, bar => bar.high),
    low: Float64Array.from(bars, bar => bar.low),
    close: Float64Array.from(bars, bar => bar.close),
    volume: Float64Array.from(bars, bar => bar.volume),
    tzAt: BigInt64Array.of(BigInt(START_TIME)),
    tzOffsetMinutes: Int32Array.of(0),
    tzUntil: BigInt(START_TIME + bars.length * MINUTE),
    decimals: 2,
  })
  core.setVisibleLogical(right - WINDOW, right)
  const layer = core.render(LAYER_MAIN)
  if (layer.frameU(Frame.PRICE_STYLE) !== PriceStyle.CANDLE) throw new Error('Expected candle geometry')
  const plotWidth = layer.frameF(Frame.PLOT_W)
  const plotHeight = layer.frameF(Frame.PLOT_H)
  const x = value => LEFT + (RIGHT - LEFT) * value / plotWidth
  const projectTime = index => x(core.timeToX(START_TIME + index * MINUTE))
  const candleWidth = layer.frameU(Frame.BODY_WIDTH_DEV)
  const records = (kind, read) => Array.from({ length: layer.count(kind) }, (_, i) => read(layer.rec(kind, i)))
  const f = layer.f32
  const sample = bars.at(-1)
  const lastRecord = layer.rec(Kind.PRICE_BARS, layer.count(Kind.PRICE_BARS) - 1)
  const high = f[lastRecord + 2]
  const unitsPerPixel = (sample.high - sample.low) / (f[lastRecord + 3] - high)
  const nativePrice = value => high + (sample.high - value) / unitsPerPixel
  const price = fixedRange
    ? value => TOP + (BOTTOM - TOP) * (fixedRange[1] - value) / (fixedRange[1] - fixedRange[0])
    : value => TOP + (BOTTOM - TOP) * nativePrice(value) / plotHeight
  const y = value => price(sample.high - (value - high) * unitsPerPixel)
  const down = index => (layer.u32[index] & Dir.MASK) === Dir.DOWN
  const candles = records(Kind.PRICE_BARS, i => ({
    x: x(f[i]), open: y(f[i + 1]), high: y(f[i + 2]), low: y(f[i + 3]), close: y(f[i + 4]), down: down(i + 5),
  }))
  const volumeBase = layer.frameF(Frame.VOLUME_BASE_Y)
  const volume = records(Kind.VOLUME, i => ({ x: x(f[i]), height: volumeBase - f[i + 1], down: down(i + 2) }))
  // The core normalizes volume to the visible maximum. Recover a stable scale for the demo pane.
  const maxHeight = Math.max(1, ...volume.map(bar => bar.height))
  const maxVisibleVolume = Math.max(...bars.slice(-volume.length).map(bar => bar.volume))
  return {
    candles, candleWidth, volume, maxHeight, maxVisibleVolume, price,
    positions: bars.map((_, i) => projectTime(i)), last: candles.at(-1),
  }
}

function drawFrame(r, p, style, stage) {
  r.rect(0, 0, WIDTH, HEIGHT, p.bezel)
  r.rect(2, 2, 316, 116, p.panel)
  if (style === 'vga') r.rect(4, 5, 312, 13, p.bezel)

  r.text(69, 10, '/ SYNTH-01', p.dim)
  r.text(130, 10, '1 MIN', p.dim)
  if (stage.live) {
    r.text(280, 10, 'LIVE', p.up)
    r.rect(273, 11, 3, 3, stage.pulse ? p.up : p.dim)
  }

  if (style === 'amiga') {
    for (const [row, shade] of p.copper.entries()) {
      r.rect(2, 18 - row, 59 - 4 * row, 1, shade)
      r.rect(308, 14 - row, 10, 1, shade)
      r.rect(2, 112 + row, 7, 1, shade)
      r.rect(308, 113 + row, 10, 1, shade)
    }
  } else if (style === 'phosphor') {
    for (const x of [6, 310]) {
      r.rect(x, 6, 4, 1, p.axis)
      r.rect(x, 113, 4, 1, p.axis)
    }
  } else {
    r.rect(3, 3, 314, 1, p.axis)
    r.rect(3, 116, 314, 1, p.axis)
    r.rect(6, 6, 2, 10, p.up)
  }
  r.text(14, 7, 'CHARTS', p.bright, 2)
  if (style === 'phosphor') {
    for (let x = LEFT; x < 306; x += 3) r.rect(x, 20, 2, 1, p.axis)
  } else {
    r.rect(LEFT, 20, 292, 1, p.axis)
  }
}

function drawAxes(r, p, stage, latestVolume) {
  const width = Math.round((RIGHT - LEFT) * stage.horizontal)
  const height = Math.round((BASE - TOP + 1) * stage.vertical)
  r.rect(LEFT, BASE, width, 1, p.axis)
  r.rect(RIGHT, BASE + 1 - height, 1, height, p.axis)
  if (stage.volume > 0) {
    r.rect(LEFT, BOTTOM + 2, width, 1, p.axis)
    r.text(280, 93, 'VOL', p.dim)
    if (stage.live) r.text(280, 100, String(Math.round(latestVolume)).padStart(3, '0'), p.bright)
  }
}

function drawDepth(r, p, market, scene, latest, stage) {
  const { price, positions } = scene
  const spacing = positions[latest] - positions[latest - 1]
  for (let i = Math.max(0, latest - WINDOW); i <= latest; i++) {
    const x0 = Math.max(LEFT, Math.round(positions[i] - spacing / 2))
    const x1 = Math.min(RIGHT, Math.round(positions[i] + spacing / 2))
    const mid = market[i].close
    for (let level = 97; level <= 106; level += 0.23) {
      const row = Math.round((level - 97) / 0.23)
      const ask = level > mid
      const distance = Math.abs(level - mid)
      const phase = ((row * 29) % 17) / 17
      const band = Math.max(0, Math.sin(i / 5 + phase * 7) + 0.15)
      const size = band * (row % 4 === 1 ? 0.85 : 0.24) * Math.max(0, 1 - distance / 4.8)
      const reveal = (RIGHT - x0) / (RIGHT - LEFT) * 0.6 + phase * 0.35
      if (reveal > stage.depth || size < 0.07 || distance < 0.24) continue
      const ramp = ask ? p.ask : p.bid
      const shade = Math.min(ramp.length - 1, Math.floor(intensity(size, 0.64, false, 0.65) * ramp.length))
      const y = Math.round(price(level))
      if (y < TOP || y + 1 > BOTTOM) continue
      r.rect(x0, y, x1 - x0, 1, ramp[shade])
      if (shade >= 2 && row % 3 === 1) {
        for (let x = x0 + (i % 2); x < x1; x += 2) r.pixel(x, y + 1, ramp[shade - 1])
      }
    }
  }
}

function drawGrid(r, p, style, scene, stage) {
  const { price, positions } = scene
  const extent = LEFT + (RIGHT - LEFT) * stage.grid
  for (let tick = 97; tick <= 106; tick++) {
    const y = Math.round(price(tick))
    if (y < TOP + 2 || y > BOTTOM - 2) continue
    const step = style === 'phosphor' ? 3 : 1
    for (let x = LEFT; x < extent; x += step) r.pixel(x, y, p.grid)
    if (stage.grid === 1) {
      r.rect(RIGHT, y, 4, 1, p.axis)
      r.text(280, y - 2, tick.toFixed(2), p.dim)
    }
  }
  const spacing = (RIGHT - LEFT) / WINDOW
  for (let i = 0; i <= positions.length + WINDOW; i += 8) {
    const x = Math.round(positions[0] + i * spacing)
    if (x < LEFT || x > RIGHT - 9 || x >= extent) continue
    for (let y = TOP; y < BASE; y += 3) r.pixel(x, y, p.grid)
    r.pixel(x, BASE + 1, p.axis)
    const time = new Date(START_TIME + i * MINUTE).toISOString().slice(11, 16)
    r.text(Math.max(LEFT, x - 9), 109, time, p.dim)
  }
}

function drawIndicators(r, p, market, scene, latest, stage) {
  const { price, positions } = scene
  for (const [length, color, progress] of [[13, p.slow, stage.slow], [5, p.fast, stage.fast]]) {
    if (progress === 0) continue
    const extent = LEFT + (RIGHT - LEFT) * progress
    let previous
    for (let i = Math.max(length - 1, latest - WINDOW); i <= latest; i++) {
      const mean = market.slice(i - length + 1, i + 1).reduce((sum, bar) => sum + bar.close, 0) / length
      const point = [Math.round(positions[i]), Math.round(price(mean))]
      if (point[0] < LEFT || point[0] >= extent || point[1] < TOP || point[1] > BOTTOM) {
        previous = undefined
        continue
      }
      if (previous) r.line(...previous, ...point, color)
      previous = point
    }
  }
}

function drawBars(r, p, style, scene, stage) {
  const { candles, candleWidth, volume, maxHeight, maxVisibleVolume } = scene
  for (const bar of stage.volume > 0 ? volume : []) {
    const x = bodyLeft(bar.x, candleWidth, 1)
    const maxVolume = stage.stableVolume ? 150 : maxVisibleVolume
    const fraction = Math.min(1, bar.height / maxHeight * maxVisibleVolume / maxVolume)
    const height = Math.round((BASE - VOLUME_TOP) * fraction * stage.volume)
    if (x < LEFT || x + candleWidth > RIGHT) continue
    r.rect(x, BASE - height, candleWidth, height, bar.down ? p.volumeDown : p.volumeUp)
  }
  for (const bar of stage.candles ? candles : []) {
    const x = bodyLeft(bar.x, candleWidth, 1)
    if (x < LEFT || x + candleWidth > RIGHT) continue
    const color = bar.down ? p.down : p.up
    const [wick, wickHeight] = span(bar.high, bar.low, 1)
    const [body, bodyHeight] = span(bar.open, bar.close, 1)
    r.rect(px(bar.x, 1), wick, 1, wickHeight, color)
    r.rect(x, body, candleWidth, bodyHeight, color)
    if (style === 'phosphor' && !bar.down && bodyHeight > 2 && candleWidth > 2) {
      r.rect(x + 1, body + 1, candleWidth - 2, bodyHeight - 2, p.panel)
    }
  }
}

function drawPrice(r, p, last, close, pulse) {
  const y = Math.round(last.close)
  for (let x = Math.round(last.x) + 3; x < RIGHT; x += 3) r.pixel(x, y, p.tag)
  if (pulse) {
    const x = Math.round(last.x)
    r.pixel(x - 3, y, p.tag)
    r.pixel(x + 3, y, p.tag)
  }
  r.pixel(RIGHT, y, p.tag)
  r.rect(RIGHT + 1, y - 1, 1, 3, p.tag)
  r.rect(RIGHT + 2, y - 4, 33, 9, p.tag)
  r.text(RIGHT + 5, y - 2, close.toFixed(2), p.panel)
}

function renderMarket(bars, scene, style, palette, stage) {
  const r = new Raster()
  const latest = bars.length - 1
  const last = bars[latest]
  if (stage.frame) drawFrame(r, palette, style, stage)
  if (stage.depth > 0) drawDepth(r, palette, bars, scene, latest, stage)
  drawGrid(r, palette, style, scene, stage)
  drawAxes(r, palette, stage, last.volume)
  drawIndicators(r, palette, bars, scene, latest, stage)
  drawBars(r, palette, style, scene, stage)
  if (stage.live) drawPrice(r, palette, scene.last, last.close, stage.pulse)
  return r
}

function progress(frame, start, end) {
  return Math.max(0, Math.min(1, (frame - start) / (end - start)))
}

function liveCandle(bar, fraction) {
  const first = bar.close >= bar.open ? bar.low : bar.high
  const second = bar.close >= bar.open ? bar.high : bar.low
  const trades = [bar.open, first, second, bar.close]
  const index = Math.min(2, Math.floor(fraction * 3))
  const close = trades[index] + (trades[index + 1] - trades[index]) * (fraction * 3 - index)
  const seen = [...trades.slice(0, index + 1), close]
  return {
    open: bar.open,
    high: Math.max(bar.open + 0.02, ...seen),
    low: Math.min(bar.open - 0.02, ...seen),
    close,
    volume: bar.volume * (0.12 + 0.88 * fraction),
  }
}

function phosphorShutdown(r, palette, frame) {
  const height = Math.round(HEIGHT * (1 - progress(frame, 235, 243)))
  const collapsed = new Raster()
  if (height > 0) {
    const top = Math.round(11 * (1 - height / HEIGHT))
    for (let row = 0; row < height; row++) {
      const source = Math.floor(row * HEIGHT / height) * WIDTH * 3
      r.bytes.copy(collapsed.bytes, (top + row) * WIDTH * 3, source, source + WIDTH * 3)
    }
  } else {
    const remaining = 1 - progress(frame, 243, 247)
    const left = Math.round(14 * (1 - remaining))
    const width = Math.round((WIDTH - 3) * remaining) + 3
    collapsed.rect(left, 11, width, 3, palette.bright)
  }
  return collapsed
}

function renderAnimationFrame(core, market, palette, frame) {
  const stage = {
    frame: frame >= 30,
    horizontal: progress(frame, 12, 28),
    vertical: progress(frame, 18, 33),
    grid: progress(frame, 27, 44),
    candles: frame >= 36,
    volume: progress(frame, 83, 106),
    stableVolume: true,
    fast: progress(frame, 100, 117),
    slow: progress(frame, 110, 128),
    depth: progress(frame, 124, 156),
    live: frame >= 151,
    pulse: frame % 8 < 3,
  }
  if (frame < 12) {
    const r = new Raster()
    if (frame < 6 || frame >= 10) r.rect(14, 11, 3, 3, palette.bright)
    return r.bytes
  }

  const streamStart = 86
  const framesPerCandle = 4
  const elapsed = frame - streamStart
  const position = elapsed < 0
    ? Math.max(0, (frame - 36) * 41 / (streamStart - 36))
    : 41 + elapsed / framesPerCandle
  const latest = Math.floor(position)
  const bars = market.slice(0, latest + 1)
  if (elapsed >= 0) {
    bars[latest] = liveCandle(bars[latest], (elapsed % framesPerCandle) / (framesPerCandle - 1))
  }
  const right = Math.max(WINDOW - 0.5, position + 1.65)
  const scene = projectMarket(core, bars, right, [97.8, 106])
  const r = renderMarket(bars, scene, 'phosphor', palette, stage)
  return (frame >= 235 ? phosphorShutdown(r, palette, frame) : r).bytes
}

function runFfmpeg(args, pixels) {
  const result = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], {
    input: pixels, stdio: ['pipe', 'inherit', 'inherit'],
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error('FFmpeg export failed')
}

const rawInput = [
  '-f', 'rawvideo', '-pixel_format', 'rgb24', '-video_size', WIDTH + 'x' + HEIGHT,
  '-framerate', String(FPS), '-i', 'pipe:0',
]
const scale = 'scale=640:240:flags=neighbor'

function writePreview(path, pixels) {
  runFfmpeg([...rawInput, '-vf', scale, '-frames:v', '1', '-update', '1', path], pixels)
}

function writeAnimation(path, core, market, palette) {
  const pixels = Buffer.concat(Array.from({ length: FRAMES }, (_, frame) => renderAnimationFrame(core, market, palette, frame)))
  const filter = `${scale},split[frames][colors];[colors]palettegen=stats_mode=full[palette];[frames][palette]paletteuse=dither=none`
  runFfmpeg([...rawInput, '-filter_complex', filter, '-loop', '0', '-final_delay', '4', path], pixels)
}

function rgbPalette(palette) {
  const rgb = hex => Number.parseInt(hex, 16)
  return Object.fromEntries(Object.entries(palette).map(([key, value]) => [
    key, Array.isArray(value) ? value.map(rgb) : rgb(value),
  ]))
}

loadEngineSync(readFileSync(new URL('../../src/engine/wasm/chart_wasm_bg.wasm', import.meta.url)))
const market = syntheticMarket()
const core = newChartCore()
try {
  core.setTextMetrics({ advances: new Float32Array(95).fill(4), ascent: 5, descent: 0 })
  core.resize(295, 88, 1)
  if (process.argv[2] === '--previews') {
    const output = resolve(process.argv[3] ?? 'docs/images/retro-previews')
    mkdirSync(output, { recursive: true })
    const bars = market.slice(0, 67)
    const scene = projectMarket(core, bars, 67.65)
    const full = {
      frame: true, horizontal: 1, vertical: 1, grid: 1, candles: true, volume: 1,
      fast: 1, slow: 1, depth: 1, live: true, pulse: true,
    }
    for (const [style, palette] of Object.entries(palettes)) {
      const r = renderMarket(bars, scene, style, rgbPalette(palette), full)
      writePreview(resolve(output, style + '.png'), r.bytes)
    }
  } else {
    const output = resolve(process.argv[2] ?? 'docs/images/retro-charts.gif')
    mkdirSync(dirname(output), { recursive: true })
    writeAnimation(output, core, market, rgbPalette(palettes.phosphor))
  }
} finally {
  core.free()
}
