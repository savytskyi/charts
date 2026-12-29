// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

// Mounts one gallery example, copied beside this file by scripts/test-pack.sh, against the installed package.
/// <reference types="vite/client" />
import type { ComponentType } from 'react'
import { createRoot } from 'react-dom/client'

const examples = import.meta.glob<{ default: ComponentType }>('./gallery/*.example.tsx')
const { default: App } = await examples[`./gallery/${location.search.slice(1)}.example.tsx`]()
createRoot(document.getElementById('root')!).render(<App />)
