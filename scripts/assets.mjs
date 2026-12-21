// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { copyFileSync, cpSync } from 'node:fs'

for (const asset of ['styles.css', 'NotoSans-Regular-latin.woff2']) {
  copyFileSync(new URL(`../src/${asset}`, import.meta.url), new URL(`../dist/${asset}`, import.meta.url))
}
cpSync(new URL('../src/engine/wasm/', import.meta.url), new URL('../dist/engine/wasm/', import.meta.url), { recursive: true })
