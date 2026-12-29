// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Public-mode checks for the built gallery: node playground.mjs <repository root>
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { preview } from 'vite'

const root = process.argv[2]
const server = await preview({
  root, configFile: false, build: { outDir: 'dist-gallery' }, preview: { host: '127.0.0.1', port: 0 },
})
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chromium.launch()
const linkedCharts = page => ({
  price: page.getByRole('img', { name: /^Candlestick chart/ }),
  benchmark: page.locator('[data-example="linked"] [data-spacing="sessions"]'),
})

async function open(path = '/', options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options })
  const page = await context.newPage()
  page.errors = []
  page.on('pageerror', error => page.errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') page.errors.push(message.text()) })
  await page.goto(origin + path)
  return page
}
const example = page => page.locator('[data-example]').getAttribute('data-example')
const painted = (page, selector) => page.waitForFunction(selector => [...document.querySelectorAll(selector)].some(canvas => canvas.width
  && canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some(Boolean)), selector)
/** A cheap fingerprint of every canvas under a selector. */
const pixels = locator => locator.locator('canvas').evaluateAll(canvases => canvases.map(canvas => {
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
  let hash = 0
  for (let i = 0; i < data.length; i += 4) hash = (hash * 31 + data[i] + data[i + 1] * 3 + data[i + 2] * 7 + data[i + 3]) | 0
  return hash
}).join())
async function changed(locator, before) {
  for (let i = 0; i < 100; i++) {
    if (await pixels(locator) !== before) return
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.fail('The canvas did not change')
}
async function linkedReady(page) {
  await linkedCharts(page).benchmark.locator('canvas').first().waitFor()
  await painted(page, '[data-example="linked"] [data-spacing="sessions"] canvas')
}

const checks = {
  async 'static HTML and assets'() {
    const response = await fetch(origin)
    const html = await response.text()
    for (const text of ['<h1>', 'npm install @savytskyi/charts', 'https://github.com/savytskyi/charts',
      'https://www.npmjs.com/package/@savytskyi/charts', '<link rel="canonical" href="https://charts.savytskyi.com/">', '<noscript>']) {
      assert.ok(html.includes(text), text)
    }
    for (const file of ['social-preview.png', 'favicon.svg']) assert.ok(existsSync(join(root, 'dist-gallery', file)), file)
    const { peerDependencies } = JSON.parse(readFileSync(join(root, 'package.json')))
    const page = await open()
    const wasm = await page.request.get(await page.evaluate(async () => {
      while (true) {
        const entry = performance.getEntriesByType('resource').find(item => item.name.endsWith('.wasm'))
        if (entry) return entry.name
        await new Promise(resolve => setTimeout(resolve, 50))
      }
    }))
    assert.equal(wasm.headers()['content-type'], 'application/wasm')
    await linkedReady(page)
    assert.ok(await page.evaluate(() => document.fonts.check('12px "Noto Sans"')))
    await page.getByRole('tab', { name: 'Code' }).click()
    assert.match(await page.getByRole('tabpanel').innerText(), new RegExp(peerDependencies.react.replace(/[\^.]/g, '\\$&')))
    assert.deepEqual(page.errors, [])
  },

  async 'opens on the linked chart, synchronizes the crosshair and resets'() {
    const page = await open()
    assert.equal(await example(page), 'linked')
    await linkedReady(page)
    // Only the selected example is loaded.
    assert.ok(await page.locator('canvas').count() <= 4)
    const loaded = await page.evaluate(() => performance.getEntriesByType('resource').map(item => item.name))
    assert.ok(!loaded.some(name => /market-depth|matrix\.example/.test(name)), loaded.join())
    const { price, benchmark } = linkedCharts(page)
    const box = await price.boundingBox()
    assert.ok(box.y + box.height <= 900, 'The price chart fits the first laptop screen')
    const idle = await pixels(benchmark)
    await price.hover({ position: { x: box.width * .4, y: 120 } })
    await changed(benchmark, idle)
    await page.mouse.move(2, 2)
    const start = page.getByRole('slider', { name: /Start date/ })
    const initial = await start.inputValue()
    const instance = await price.elementHandle()
    await price.hover({ position: { x: box.width * .4, y: 120 } })
    await page.mouse.wheel(0, 400)
    await page.waitForFunction(([element, value]) => element.value !== value, [await start.elementHandle(), initial])
    await page.getByRole('combobox', { name: 'Price scale' }).selectOption('log')
    assert.ok(await instance.evaluate(node => node.isConnected), 'Interaction keeps the chart instance')
    await page.getByRole('button', { name: 'Reset linked view' }).click()
    await page.waitForFunction(value => document.querySelector('.chart-history-brush input')?.value === value, initial)
    assert.equal(await page.getByRole('combobox', { name: 'Price scale' }).inputValue(), 'linear')
    await linkedReady(page)
    assert.deepEqual(page.errors, [])
  },

  async 'Market Depth deep link and controls'() {
    const page = await open('/#market-depth')
    const canvas = page.getByRole('img', { name: 'Market Depth in America/Chicago' })
    await canvas.waitFor()
    const panel = page.locator('.depth-plot')
    const settled = async () => { await page.getByText('Updating view', { exact: true }).waitFor({ state: 'hidden' }) }
    await settled()
    for (const act of [
      () => page.getByRole('combobox', { name: 'Price overlay' }).selectOption('candles'),
      () => page.getByRole('checkbox', { name: 'Executed trades' }).uncheck(),
      () => page.getByRole('button', { name: 'Zoom time' }).click(),
      () => page.getByRole('button', { name: 'Earlier' }).click(),
      () => page.getByRole('button', { name: 'Later' }).click(),
      () => page.getByRole('button', { name: 'Zoom out' }).click(),
    ]) {
      const before = await pixels(panel)
      await act()
      await changed(panel, before)
      await settled()
    }
    const box = await canvas.boundingBox()
    await page.mouse.move(box.x + box.width * .3, box.y + box.height * .5)
    await page.getByText(/Observed liquidity · bid/).waitFor()
    const theme = page.getByRole('combobox', { name: 'Theme' })
    await theme.selectOption('light')
    await page.getByRole('link', { name: 'OHLC bars and volume' }).click()
    await painted(page, '[data-example="ohlc"] canvas')
    assert.equal(await theme.inputValue(), 'yellow')
    assert.equal(await theme.locator('option[value="light"]').count(), 0)
    assert.deepEqual(page.errors, [])
  },

  async 'history, refresh, invalid fragments and in-page anchors'() {
    const page = await open('/#histogram')
    assert.equal(await example(page), 'histogram')
    assert.match(await page.title(), /Histogram/)
    await page.getByRole('link', { name: 'Matrix heatmap', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('[data-example]').dataset.example === 'matrix')
    await page.goBack()
    await page.waitForFunction(() => document.querySelector('[data-example]').dataset.example === 'histogram')
    await page.goForward()
    await page.waitForFunction(() => document.querySelector('[data-example]').dataset.example === 'matrix')
    await page.reload()
    assert.equal(await example(page), 'matrix')
    await page.locator('.site-header').getByRole('link', { name: 'Examples' }).click()
    assert.equal(await example(page), 'matrix')
    for (const hash of ['no-such-example', '%E0%A4%A', 'constructor']) {
      await page.goto(`${origin}/#${hash}`)
      await page.getByText('No example matches this link.').waitFor()
      assert.equal(await example(page), 'linked')
    }
    assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), 'https://charts.savytskyi.com/')
    assert.deepEqual(page.errors, [])
  },

  async 'copy actions, code and API panels'() {
    const page = await open('/#market-depth', { permissions: ['clipboard-read', 'clipboard-write'] })
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
    await page.getByRole('button', { name: 'Copy install command' }).click()
    await page.getByText('Install command copied.').waitFor()
    assert.equal(await clipboard(), 'npm install @savytskyi/charts')
    await page.getByRole('button', { name: 'Copy link' }).click()
    await page.getByText('Copied to clipboard.').waitFor()
    assert.equal(await clipboard(), `${origin}/#market-depth`)
    const source = file => readFileSync(join(root, 'src/gallery', file), 'utf8').replace(/^(?:\/\/.*\r?\n)+\r?\n/, '')
    await page.getByRole('button', { name: 'View code' }).click()
    await page.getByRole('button', { name: 'Copy depth-fixture.ts' }).click()
    await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes('syntheticDepth: DepthProvider'))
    assert.equal(await clipboard(), source('depth-fixture.ts'))
    await page.getByRole('button', { name: 'Minimal candlestick chart' }).click()
    await page.getByLabel('App.tsx source').getByText('largeOhlcv(240)').waitFor()
    await page.getByRole('button', { name: 'Copy App.tsx' }).click()
    await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes('largeOhlcv(240)'))
    assert.equal(await clipboard(), source('starter.example.tsx'))
    // The demo stays mounted beside the code.
    await page.locator('.depth-plot canvas').waitFor()
    await page.getByRole('tab', { name: 'Code' }).press('ArrowRight')
    assert.equal(await page.getByRole('tab', { name: 'API' }).getAttribute('aria-selected'), 'true')
    await page.getByRole('region', { name: 'MarketDepthCanvas' }).waitFor()
    assert.deepEqual(page.errors, [])
  },

  async 'every example loads, switches repeatedly and releases its resources'() {
    const page = await open('/', { deviceScaleFactor: 2 })
    // Track live observers and window listeners so repeated switches cannot accumulate them.
    await page.addInitScript(() => {
      window.live = { observers: 0, listeners: 0 }
      window.ResizeObserver = class extends ResizeObserver {
        #on = false
        observe(...args) { if (!this.#on) window.live.observers++; this.#on = true; super.observe(...args) }
        disconnect() { if (this.#on) window.live.observers--; this.#on = false; super.disconnect() }
      }
      const add = window.addEventListener
      window.addEventListener = function (type, listener, options) {
        if (this === window && type === 'resize') {
          window.live.listeners++
          options?.signal?.addEventListener('abort', () => window.live.listeners--, { once: true })
        }
        return add.call(this, type, listener, options)
      }
    })
    await page.reload()
    const ids = await page.locator('.example-list a').evaluateAll(links => links.map(link => link.hash.slice(1)))
    assert.equal(ids.length, 19)
    const visit = async id => {
      await page.evaluate(id => { location.hash = id }, id)
      await page.locator(`[data-example="${id}"]`).waitFor()
      if (id === 'returns') await page.locator('[data-example="returns"] table').first().waitFor()
      else await painted(page, `[data-example="${id}"] canvas`)
    }
    for (const id of ids) await visit(id)
    const usage = () => page.evaluate(() => ({ ...window.live, canvases: document.querySelectorAll('canvas').length }))
    await visit('linked')
    await linkedReady(page)
    const first = await usage()
    for (let i = 0; i < 5; i++) for (const id of ['market-depth', 'matrix', 'scatter', 'linked']) await visit(id)
    await linkedReady(page)
    assert.deepEqual(await usage(), first)
    const ratio = await page.getByRole('img', { name: /^Candlestick chart/ }).locator('canvas').first()
      .evaluate(canvas => canvas.width / canvas.getBoundingClientRect().width)
    assert.ok(Math.abs(ratio - 2) < .05, `High-DPI backing store: ${ratio}`)
    assert.deepEqual(page.errors, [])
  },

  async 'phone layout, selector, resizing and touch scrolling'() {
    const page = await open('/', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 })
    await linkedReady(page)
    const width = () => page.evaluate(() => document.documentElement.scrollWidth)
    assert.ok(await width() <= 390, 'No horizontal page scroll')
    const { price } = linkedCharts(page)
    await price.scrollIntoViewIfNeeded()
    const box = await price.boundingBox()
    const before = await page.evaluate(() => scrollY)
    const session = await page.context().newCDPSession(page)
    const x = 180, y = box.y + box.height * .7
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let i = 1; i <= 8; i++) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - i * 20 }] })
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForFunction(from => scrollY > from + 60, before)
    const select = page.getByRole('combobox', { name: 'Example' })
    for (const id of ['market-depth', 'returns', 'matrix', 'linked']) {
      await select.selectOption(id)
      await page.locator(`[data-example="${id}"]`).waitFor()
      assert.equal(new URL(page.url()).hash, `#${id}`)
      assert.ok(await width() <= 390, `${id} fits the phone width`)
    }
    await linkedReady(page)
    await page.setViewportSize({ width: 844, height: 390 })
    await page.waitForFunction(() => document.querySelector('[data-example="linked"] canvas').getBoundingClientRect().width > 700)
    assert.deepEqual(page.errors, [])
  },

  async 'keyboard access and engine failure fallback'() {
    const page = await open()
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(() => document.activeElement.className), 'skip')
    await linkedReady(page)
    const { benchmark } = linkedCharts(page)
    await benchmark.locator('[tabindex="0"]').first().focus()
    const before = await pixels(benchmark)
    await page.keyboard.press('ArrowRight')
    await changed(benchmark, before)

    const context = await browser.newContext()
    const broken = await context.newPage()
    await broken.route('**/*.wasm', route => route.abort())
    await broken.goto(origin)
    await broken.getByText('The WebAssembly chart engine could not load').waitFor()
    assert.match(await broken.getByRole('tabpanel').innerText(), /100,000 one-minute candlesticks/)
    await broken.goto(`${origin}/#market-depth`)
    await painted(broken, '.depth-plot canvas')

    const plain = await browser.newContext({ javaScriptEnabled: false })
    const text = await plain.newPage()
    await text.goto(origin)
    assert.ok(await text.getByRole('heading', { level: 1 }).isVisible())
    assert.ok(await text.getByText('npm install @savytskyi/charts').isVisible())
  },
}

let failed = 0
try {
  const queue = Object.entries(checks).filter(([name]) => !process.argv[3] || name.includes(process.argv[3]))
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (queue.length) {
      const [name, run] = queue.shift()
      try {
        await run()
        console.log(`✔ ${name}`)
      } catch (error) {
        failed++
        console.error(`✖ ${name}\n${error.stack}`)
      }
    }
  }))
} finally {
  await browser.close()
  await server.close()
}
process.exitCode = failed ? 1 : 0
