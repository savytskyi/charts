# Savytskyi Charts

Canvas and WebAssembly charts for React 19.2 or newer. This discussion-stage
package retains AGPL-3.0-only licensing pending review of any rights needed
for an MIT release. See [Third-party notices](THIRD_PARTY_NOTICES.md).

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

[API and prepared Market Depth data](docs/api.md)

Run `npm ci`, then `npm run dev` for the standalone synthetic gallery.
`npm test` exercises the ESM distribution. `npm pack` checks the WASM stamp
and builds the installable tarball. For the Rust core, see
[chart-engine/README.md](chart-engine/README.md).

The package requires a bundler that handles `new URL(asset, import.meta.url)`.
The JavaScript bridge initializes WebAssembly when a chart mounts. JavaScript
exports can also be imported during server-side rendering. Import the CSS
explicitly at the application entry.
