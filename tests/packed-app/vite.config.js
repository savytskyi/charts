// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { defineConfig } from 'vite'

export default defineConfig({ build: { target: 'es2022', rollupOptions: { input: ['index.html', 'examples.html'] } } })
