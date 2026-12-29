// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// The public playground shows one example at a time and keeps the selection in the URL fragment. Tooling uses ?all to
// mount every example on one page (scripts/screenshots.mjs and tests/packed-app/smoke.mjs).

/// <reference types="vite/client" />
import { createRoot } from 'react-dom/client'
import '../styles.css'
import '../standalone.css'
import './gallery.css'
import { copyText } from './copy.js'
import { AllExamples, Playground } from './Playground.js'

const all = new URLSearchParams(location.search).has('all')
if (all) document.documentElement.dataset.mode = 'all'

// The install command is static HTML, so it stays readable without JavaScript.
for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-copy]')) {
  button.hidden = false
  button.addEventListener('click', async () => {
    const copied = await copyText(button.dataset.copy!)
    button.textContent = copied ? 'Copied' : 'Select and copy'
    document.getElementById('copy-status')!.textContent = copied ? 'Install command copied.' : 'Copying is blocked. Select the command instead.'
    setTimeout(() => { button.textContent = 'Copy' }, 2000)
  })
}

createRoot(document.getElementById('root')!).render(all ? <AllExamples /> : <Playground />)
