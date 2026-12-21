// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

const tokens = ['ink', 'panel', 'edge', 'hover', 'subtle', 'muted', 'foreground', 'accent', 'accent-text']
const colors = Object.fromEntries(tokens.map(name => [name, `rgb(var(--color-${name}) / <alpha-value>)`]))

export default {
  content: ['./src/{components,views}/**/*.tsx'],
  important: '.savytskyi-charts',
  corePlugins: { preflight: false },
  theme: { extend: { colors: { ...colors, amber: '#f5b942' }, borderRadius: { panel: 'var(--radius-panel)' } } },
}
