// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from 'tailwindcss'

const source = (path: string) => fileURLToPath(new URL(`./src/${path}`, import.meta.url))

export default defineConfig({
  plugins: [react()],
  // Gallery examples use public imports. Resolve them to this checkout for HMR and a single library copy.
  resolve: { alias: [
    { find: /^@savytskyi\/charts$/, replacement: source('index.ts') },
    { find: /^@savytskyi\/charts\/examples$/, replacement: source('gallery/fixtures.ts') },
    { find: /^@savytskyi\/charts\/market-depth$/, replacement: source('market-depth/index.ts') },
    { find: /^@savytskyi\/charts\/(styles|standalone)\.css$/, replacement: source('$1.css') },
  ] },
  css: { postcss: { plugins: [tailwindcss()] } },
  build: { outDir: 'dist-gallery' },
  server: { host: '127.0.0.1' },
})
