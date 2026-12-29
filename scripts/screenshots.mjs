// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = new URL('../docs/images/', import.meta.url)
const selected = new Set(process.argv.slice(2))
const galleryUrl = process.env.CHARTS_GALLERY_URL
const server = galleryUrl ? null : await createServer({
  root, server: { host: '127.0.0.1', port: 0 },
})
let browser
try {
  await server?.listen()
  const url = galleryUrl || `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch()
  const page = await browser.newPage({
    viewport: { width: 1200, height: 900 }, deviceScaleFactor: 2,
    locale: 'en-US', timezoneId: 'UTC', colorScheme: 'dark', reducedMotion: 'reduce',
  })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  const wasm = page.waitForResponse(response => /\.wasm(?:\?|$)/.test(response.url()) && response.ok())
  await page.goto(new URL('?all', url).href)
  await wasm
  await page.evaluate(async () => {
    await document.fonts.load('12px "Noto Sans"')
    await document.fonts.ready
  })
  await page.addStyleTag({ content: `
    main [data-example] { padding: 14px; border-radius: 6px; }
    main [data-example] h2 { font-size: 15px; letter-spacing: .01em; }
    [data-example="market-depth"] .depth-plot canvas { height: 520px !important; }
    [data-example] [role="status"], [data-example] legend, [data-example] .chart-history-brush,
    [data-example="market-depth"] .controls, [data-example="linked"] .controls,
    [data-example] .oil-chart-engine:has(> [role="img"]) > :last-child { display: none; }
    html { scroll-behavior: auto !important; }
  ` })
  await mkdir(output, { recursive: true })
  const encoder = await browser.newPage()

  async function capture(id, name = id, overlay) {
    if (selected.size && !selected.has(name)) return
    const panel = page.locator(`[data-example="${id}"]`)
    await panel.waitFor()
    await page.waitForFunction(id => {
      const canvas = document.querySelector(`[data-example="${id}"] canvas`)
      if (!canvas) return id === 'returns' && Boolean(document.querySelector('[data-example="returns"] table'))
      if (id === 'linked' && !document.querySelector('[data-example="linked"] [data-spacing="sessions"] canvas')) return false
      if (!canvas.width || !canvas.height) return false
      return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some(value => value)
    }, id)
    await panel.scrollIntoViewIfNeeded()
    await page.mouse.move(0, 0)
    if (overlay) {
      const plot = panel.locator(overlay).first()
      const box = await plot.boundingBox()
      await plot.hover({ position: { x: box.width * .66, y: box.height * .44 } })
      await page.mouse.wheel(0, -160)
    }
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const png = await panel.screenshot({ animations: 'disabled' })
    const webp = await encoder.evaluate(async base64 => {
      const image = new Image()
      image.src = `data:image/png;base64,${base64}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      canvas.getContext('2d').drawImage(image, 0, 0)
      return canvas.toDataURL('image/webp', .94)
    }, png.toString('base64'))
    assert.match(webp, /^data:image\/webp;base64,/)
    await writeFile(new URL(`${name}.webp`, output), Buffer.from(webp.split(',')[1], 'base64'))
    console.log(`docs/images/${name}.webp`)
  }

  await capture('market-depth')
  await page.setViewportSize({ width: 790, height: 900 })
  await capture('linked', 'linked', '[role="img"]')
  await capture('manual-axes')
  await page.setViewportSize({ width: 650, height: 900 })
  for (const id of ['ohlc', 'line', 'stacked', 'category', 'horizontal', 'numeric', 'area', 'matrix',
    'quadrant', 'seasonality', 'heatmap', 'scatter', 'histogram', 'curve', 'spreads', 'returns']) {
    await capture(id)
  }
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('light')
  await page.addStyleTag({ content: '[data-example="market-depth"] .depth-plot canvas { height: 300px !important; }' })
  await capture('market-depth', 'market-depth-light')
  if (!selected.size || selected.has('social-preview')) {
    const social = await browser.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: 'dark', reducedMotion: 'reduce' })
    social.on('pageerror', error => errors.push(error.message))
    await social.goto(new URL('/', url).href)
    await social.addStyleTag({ content: `
      .site-header nav, .install, .example-list, .example-head, .hint, .details, .about, [data-example] .controls,
      [data-example] .chart-history-brush, [data-example] .oil-chart-engine:has(> [role="img"]) > :last-child { display: none !important; }
      .site-header { padding: 18px 28px 0; font-size: 18px; } main { padding: 8px 28px !important; } h1 { font-size: 30px; }
      .intro p { font-size: 17px; } .playground { grid-template-columns: minmax(0, 1fr); }
    ` })
    await social.locator('[data-example="linked"] [data-spacing="sessions"] canvas').first().waitFor()
    await social.evaluate(() => document.fonts.ready)
    const plot = social.getByRole('img', { name: /^Candlestick chart/ })
    const box = await plot.boundingBox()
    await plot.hover({ position: { x: box.width * .62, y: box.height * .4 } })
    await social.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await social.screenshot({ path: fileURLToPath(new URL('../public/social-preview.png', import.meta.url)), animations: 'disabled' })
    console.log('public/social-preview.png')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server?.close()
}
