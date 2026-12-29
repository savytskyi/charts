// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'

const port = 0
const root = process.argv[2] || process.cwd()
const gallery = root !== process.cwd()
const depthLabel = gallery ? 'Market Depth in America/Chicago' : 'Market Depth in UTC'
const server = await preview({
  root, configFile: false, build: { outDir: gallery ? 'dist-gallery' : 'dist' },
  preview: { host: '127.0.0.1', port },
})
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const errors = []
  const assets = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('response', response => {
    if (response.url().match(/\.(wasm|woff2)$/)) assets.push([response.url(), response.status()])
  })
  await page.addInitScript(label => {
    const arc = CanvasRenderingContext2D.prototype.arc
    CanvasRenderingContext2D.prototype.arc = function (...args) {
      if (this.canvas.getAttribute('aria-label') === label) {
        this.canvas.tradeBubbles = (this.canvas.tradeBubbles ?? 0) + 1
      }
      return arc.apply(this, args)
    }
  }, depthLabel)
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}${gallery ? '/?all' : ''}`)
  const canvas = page.getByRole('img', { name: depthLabel })
  await canvas.waitFor()
  await page.waitForFunction(label => {
    const canvases = [...document.querySelectorAll('canvas')]
    const depth = canvases.find(node => node.getAttribute('aria-label') === label)
    return canvases.length >= 5 && depth?.getContext('2d').getImageData(70 * devicePixelRatio, 20 * devicePixelRatio, 1, 1).data[3] === 255
  }, depthLabel)
  await page.waitForFunction(label => document.querySelector(`canvas[aria-label="${label}"]`)?.tradeBubbles > 0, depthLabel)
  if (!gallery) {
    const navigator = page.getByRole('group', { name: 'History navigator' })
    const start = navigator.getByRole('slider', { name: /Start date/ })
    const end = navigator.getByRole('slider', { name: /End date/ })
    await navigator.locator('input[aria-valuetext="2026-01-01"]').waitFor()
    await navigator.locator('input[aria-valuetext="2026-01-30"]').waitFor()
    assert.equal(await start.inputValue(), '0')
    assert.equal(await end.inputValue(), '28')
    await start.press('ArrowRight')
    // The controller applies each viewport change on the next animation frame.
    await navigator.locator('input[aria-valuetext="2026-01-03"]').waitFor()
    await end.press('ArrowLeft')
    await navigator.locator('input[aria-valuetext="2026-01-29"]').waitFor()
    assert.equal(await start.inputValue(), '1')
    assert.equal(await end.inputValue(), '27')
    await navigator.getByRole('button', { name: 'Reset history navigator' }).click()
    await navigator.locator('input[aria-valuetext="2026-01-01"]').waitFor()
    assert.equal(await start.inputValue(), '0')
    assert.equal(await end.inputValue(), '28')
  }
  if (gallery) {
    await page.getByRole('combobox', { name: 'Price overlay' }).selectOption('candles')
    await page.getByRole('checkbox', { name: 'Executed trades' }).uncheck()
    await page.getByRole('combobox', { name: 'Theme' }).selectOption('blue')
    await page.getByRole('button', { name: 'Zoom time' }).click()
    await page.getByText('Updating view', { exact: true }).waitFor()
    await page.getByText('Updating view', { exact: true }).waitFor({ state: 'hidden' })
    await canvas.hover({ position: { x: 650, y: 120 } })
    await page.mouse.wheel(0, -180)
    await page.getByText('Updating view', { exact: true }).waitFor()
    await page.getByText('Updating view', { exact: true }).waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Reset Market Depth' }).click()
    await page.getByText('Updating view', { exact: true }).waitFor({ state: 'hidden' })
    await canvas.scrollIntoViewIfNeeded()
    const box = await canvas.boundingBox()
    await page.mouse.move(box.x + box.width - 20, box.y + box.height * .45)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 20, box.y + box.height * .33, { steps: 4 })
    await page.getByText('Updating view', { exact: true }).waitFor()
    await page.mouse.up()
    await page.getByText('Updating view', { exact: true }).waitFor({ state: 'hidden' })
    await page.mouse.dblclick(box.x + box.width - 20, box.y + box.height * .45)
    await page.getByText('Updating view', { exact: true }).waitFor({ state: 'hidden' })
  }
  if (!gallery) {
    const chart = page.getByRole('region', { name: 'Configured candles' })
    const range = chart.getByRole('group', { name: 'Chart time range' })
    const scale = chart.getByRole('group', { name: 'Price scale' })
    const all = range.getByRole('button', { name: 'All', exact: true })
    const linear = scale.getByRole('button', { name: 'Linear' })
    const log = scale.getByRole('button', { name: 'Log' })
    assert.equal(await linear.getAttribute('aria-pressed'), 'true')
    await log.press('Space')
    assert.equal(await log.getAttribute('aria-pressed'), 'true')
    assert.equal(await linear.getAttribute('aria-pressed'), 'false')
    assert.equal(await all.getAttribute('aria-pressed'), 'true')
  }
  await page.setViewportSize({ width: 390, height: 800 })
  await page.waitForFunction(label => document.querySelector(`canvas[aria-label="${label}"]`).getBoundingClientRect().width <= 390, depthLabel)
  assert.ok(assets.some(([url, status]) => url.endsWith('.wasm') && status === 200), JSON.stringify(assets))
  assert.ok(assets.some(([url, status]) => url.endsWith('.woff2') && status === 200), JSON.stringify(assets))
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ root, assets, canvases: await page.locator('canvas').count(), errors }))
} finally {
  await browser.close()
  await server.close()
}
