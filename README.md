# Savytskyi Charts

Canvas and WebAssembly charts for React 19.2 or newer. The original Charts
code is available under the [MIT License](LICENSE).
See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled components.

```sh
npm install --save-exact @savytskyi/charts@0.1.0
```

```tsx
import { RowsChart } from '@savytskyi/charts'
import '@savytskyi/charts/styles.css'
import '@savytskyi/charts/standalone.css'

const rows = [{ day: '2026-01-01', value: 31 }, { day: '2026-01-02', value: 34 }]

export function Example() {
  return <div className="savytskyi-charts">
    <RowsChart rows={rows} x={{ kind: 'time', value: 'day' }} series={[{ id: 'value', label: 'Value', value: 'value' }]} />
  </div>
}
```

[API and prepared Market Depth data](https://github.com/savytskyi/charts/blob/v0.1.0/docs/api.md)

## Local development

Run `npm ci`, then `npm run dev` for the standalone synthetic gallery.
`npm test` exercises the ESM distribution. `npm pack` checks the WASM stamp
and builds the installable tarball. For the Rust core, see
[chart-engine/README.md](chart-engine/README.md).

The package requires a bundler that handles `new URL(asset, import.meta.url)`.
The JavaScript bridge initializes WebAssembly when a chart mounts. JavaScript
exports can also be imported during server-side rendering. Import the CSS
explicitly at the application entry.

For Research development, place this checkout beside the Research
checkout as `charts/` and run the following from Research's `frontend/`
after the pinned dependency is available on npm.

```sh
npm ci
SR_SCHEDULER=0 SR_CRYPTO_LIVE=0 LOCAL_CHARTS_PATH=../../charts npm run dev
```

Set `LOCAL_CHARTS_PATH=../../charts` in Research's `frontend/.env.local` to
keep the override across sessions. Vite uses the same package imports and
hot-reloads Charts source. The path is relative to Research's `frontend/`.
Research's type checker uses the installed package declarations. Production
builds use the pinned npm package. See [the charting boundary](AGENTS.md).
