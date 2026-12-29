// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Every example shown in the playground must run from the installed package without gallery styles.
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { preview } from 'vite'

const ids = readdirSync('gallery').filter(name => name.endsWith('.example.tsx')).map(name => name.slice(0, -'.example.tsx'.length))
assert.ok(ids.includes('starter') && ids.length === 20, ids.join())
const server = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 } })
  async function check(id) {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/examples.html?${id}`)
    await page.waitForFunction(() => [...document.querySelectorAll('canvas')].some(canvas => canvas.width && canvas.height
      && canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some(Boolean)) || document.querySelector('table'))
    if (id === 'starter') {
      assert.match(await page.getByRole('img').first().getAttribute('aria-label'), /240 one-minute bars/)
      assert.equal(await page.getByRole('group', { name: 'History navigator' }).getByRole('slider').count(), 2)
    }
    if (process.env.CHARTS_EXAMPLE_SHOTS) await page.screenshot({ path: `${process.env.CHARTS_EXAMPLE_SHOTS}/${id}.png` })
    assert.equal(await page.getByRole('alert').count(), 0, id)
    assert.deepEqual(errors, [], id)
    await page.close()
  }
  const queue = [...ids]
  await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await check(queue.shift()) }))
  console.log(`${ids.length} playground examples run from the installed package`)
} finally {
  await browser.close()
  await server.close()
}
