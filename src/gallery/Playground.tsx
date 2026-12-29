// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

import { Component, Suspense, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { memory } from '../engine/wasm.js'
import { API } from './api.js'
import { copyText } from './copy.js'
import { COMPONENTS, DEFAULT_EXAMPLE, EXAMPLES, GROUPS, loadSource, PUBLISHED, REPOSITORY, STARTER, type Example } from './examples.js'

type Theme = 'yellow' | 'blue' | 'green' | 'light'
type Tab = 'example' | 'code' | 'api'
const TABS: readonly (readonly [Tab, string])[] = [['example', 'Example'], ['code', 'Code'], ['api', 'API']]

const siteTitle = document.title

function subscribeHash(listener: () => void) {
  window.addEventListener('hashchange', listener)
  return () => window.removeEventListener('hashchange', listener)
}

/** Resolves the fragment. In-page anchors keep the current example; anything else unknown falls back with a notice. */
function useSelection(): { example: Example; unknown: string | null } {
  const hash = useSyncExternalStore(subscribeHash, () => location.hash.slice(1))
  const current = useRef(DEFAULT_EXAMPLE)
  const match = EXAMPLES.find(example => example.id === hash)
  const anchor = !match && Boolean(hash && document.getElementById(hash))
  const example = match ?? (anchor ? current.current : DEFAULT_EXAMPLE)
  useEffect(() => { current.current = example }, [example])
  return { example, unknown: hash && !match && !anchor ? hash : null }
}

function useTheme() {
  const [theme, setTheme] = useState<Theme>('yellow')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('main')!.dataset.accent = theme
  }, [theme])
  return [theme, setTheme] as const
}

function ThemeSelect({ theme, onChange, light }: { theme: Theme; onChange: (theme: Theme) => void; light: boolean }) {
  return <label className="theme">Theme <select value={theme} onChange={event => onChange(event.target.value as Theme)}>
    <option value="yellow">Gold</option><option value="blue">Blue</option><option value="green">Green</option>
    {light && <option value="light">Light Market Depth</option>}
  </select></label>
}

class ExampleBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed
      ? <p role="alert" className="notice">This example could not be loaded. Reload the page to try again. The description and links below remain available.</p>
      : this.props.children
  }
}

function useEngineFailure() {
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    // Shares the charts' own cached load, so this adds no request.
    memory().catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [])
  return failed
}

function CopyButton({ text, label, name }: { text: string; label: string; name?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  useEffect(() => {
    if (state === 'idle') return
    const timer = setTimeout(() => setState('idle'), 2000)
    return () => clearTimeout(timer)
  }, [state])
  return <>
    <button type="button" className="action" aria-label={name} onClick={async () => setState(await copyText(text) ? 'copied' : 'failed')}>
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy blocked' : label}
    </button>
    <span role="status" className="sr-only">{state === 'copied' ? 'Copied to clipboard.' : state === 'failed' ? 'The browser blocked copying.' : ''}</span>
  </>
}

function SourceFile({ file, name }: { file: string; name: string }) {
  const [source, setSource] = useState<string | null>('')
  useEffect(() => {
    let active = true
    setSource('')
    loadSource(file).then(text => { if (active) setSource(text) }, () => { if (active) setSource(null) })
    return () => { active = false }
  }, [file])
  const href = `${REPOSITORY}/blob/main/src/gallery/${file}`
  return <figure className="source">
    <figcaption><code>{name}</code><span>
      {source && <CopyButton text={source} label="Copy" name={`Copy ${name}`} />}
      <a href={href}>Source</a>
    </span></figcaption>
    {source === null ? <p role="alert">The source could not be loaded. <a href={href}>Read it on GitHub.</a></p>
      : <pre tabIndex={0} aria-label={`${name} source`}><code>{source || 'Loading…'}</code></pre>}
  </figure>
}

function CodePanel({ example }: { example: Example }) {
  const [starter, setStarter] = useState(false)
  useEffect(() => setStarter(false), [example])
  return <>
    <div className="choices" role="group" aria-label="Code to show">
      <button type="button" className="action" aria-pressed={!starter} onClick={() => setStarter(false)}>Full example</button>
      <button type="button" className="action" aria-pressed={starter} onClick={() => setStarter(true)}>Minimal candlestick chart</button>
    </div>
    {starter
      ? <p>A complete starter. Paste it over <code>src/App.tsx</code> in a React TypeScript app.</p>
      : example.helper
        ? <p>Two files make this example complete. Save both in <code>src/</code>. <code>{example.helper}</code> generates the synthetic data and is not part of the npm package.</p>
        : <p>A complete file with synthetic data from <code>@savytskyi/charts/examples</code> or inline rows. Paste it over <code>src/App.tsx</code>.</p>}
    <SourceFile file={starter ? STARTER : `${example.id}.example.tsx`} name="App.tsx" />
    {!starter && example.helper && <SourceFile file={example.helper} name={example.helper} />}
    <h3>Before you run it</h3>
    <ul>
      <li>Every example runs on the published version {PUBLISHED}. This page is built from the repository, so it can include <a href={`${REPOSITORY}/compare/v${PUBLISHED}...main`}>unreleased fixes</a>.</li>
      <li>Install React and React DOM <code>^19.2.0</code>. The package is ESM only and includes TypeScript declarations.</li>
      <li>Use a bundler that supports <code>new URL(asset, import.meta.url)</code>, such as Vite. It must serve the WASM and font files.</li>
      <li>Import <code>styles.css</code>, then <code>standalone.css</code>, and keep the charts inside a <code>savytskyi-charts</code> element.</li>
    </ul>
  </>
}

function ApiPanel({ example }: { example: Example }) {
  return <>
    {example.api.map(name => {
      const entry = API[name]
      return <section key={name} className="api-entry" aria-label={name}>
        <h3><code>{name}</code></h3>
        <p>{entry.about} <a href={entry.docs}>Read the guide</a></p>
        <pre tabIndex={0} aria-label={`${name} import`}><code>{`import { ${name} } from '${entry.from}'`}</code></pre>
        <dl>{Object.entries(entry.notes).map(([key, note]) => <div key={key}><dt><code>{key}</code></dt><dd>{note}</dd></div>)}</dl>
      </section>
    })}
    <p><a href={`${REPOSITORY}/blob/main/docs/api.md`}>Full API guide</a></p>
  </>
}

function Details({ example, tab, onTab }: { example: Example; tab: Tab; onTab: (tab: Tab) => void }) {
  function move(event: KeyboardEvent) {
    const index = TABS.findIndex(([id]) => id === tab)
    const next = event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowLeft' ? index - 1
      : event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : null
    if (next === null) return
    event.preventDefault()
    const [id] = TABS[(next + TABS.length) % TABS.length]
    onTab(id)
    document.getElementById(`tab-${id}`)?.focus()
  }
  return <section className="details" aria-label="Example details">
    <div className="tabs" role="tablist" aria-label="Example details" onKeyDown={move}>
      {TABS.map(([id, label]) => <button key={id} type="button" role="tab" id={`tab-${id}`} aria-controls="tab-panel"
        aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} onClick={() => onTab(id)}>{label}</button>)}
    </div>
    <div role="tabpanel" id="tab-panel" aria-labelledby={`tab-${tab}`}>
      {tab === 'example' && <p>{example.summary}</p>}
      {tab === 'code' && <CodePanel example={example} />}
      {tab === 'api' && <ApiPanel example={example} />}
    </div>
  </section>
}

export function Playground() {
  const { example, unknown } = useSelection()
  const [theme, setTheme] = useTheme()
  const [tab, setTab] = useState<Tab>('example')
  const engineFailed = useEngineFailure()
  const depth = example.id === 'market-depth'
  const Chart = COMPONENTS[example.id]

  useEffect(() => {
    document.title = example === DEFAULT_EXAMPLE ? siteTitle : `${example.title} · Savytskyi Charts`
    // The light palette only covers Market Depth.
    if (!depth) setTheme(current => current === 'light' ? 'yellow' : current)
  }, [example, depth, setTheme])

  function showCode() {
    setTab('code')
    requestAnimationFrame(() => {
      const button = document.getElementById('tab-code')
      button?.focus({ preventScroll: true })
      button?.scrollIntoView({ block: 'start' })
    })
  }

  return <div className="playground" id="examples">
    <nav className="example-list" aria-label="Examples">
      {GROUPS.map(group => <div key={group.label}>
        <h2>{group.label}</h2>
        <ul>{group.examples.map(({ id, title }) => <li key={id}>
          <a href={`#${id}`} aria-current={id === example.id ? 'page' : undefined}>{title.replace(' · Synthetic instrument', '')}</a>
        </li>)}</ul>
      </div>)}
    </nav>
    <div className="demo">
      <label className="example-select">Example <select value={example.id} onChange={event => { location.hash = event.target.value }}>
        {GROUPS.map(group => <optgroup key={group.label} label={group.label}>
          {group.examples.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
        </optgroup>)}
      </select></label>
      {unknown !== null && <p role="status" className="notice">No example matches this link. Showing {example.title.toLowerCase()} instead.</p>}
      {engineFailed && !depth && <p role="alert" className="notice">The WebAssembly chart engine could not load, so this chart cannot be drawn. Reload the page, or read the description and code below. Market Depth does not need the engine.</p>}
      <section className="chart-example" data-example={example.id} aria-labelledby="example-title">
        <div className="example-head">
          <h2 id="example-title">{example.title}</h2>
          <div className="actions">
            <button type="button" className="action primary" onClick={showCode}>View code</button>
            <CopyButton key={example.id} text={`${location.origin}${location.pathname}#${example.id}`} label="Copy link" />
            <ThemeSelect theme={theme} onChange={setTheme} light={depth} />
          </div>
        </div>
        <p className="hint"><strong>Synthetic data.</strong> {example.hint}</p>
        {example.colors && <ul className="colors" aria-label="Color key">
          {example.colors.map(([color, label]) => <li key={label}><i aria-hidden="true" style={{ background: color }} />{label}</li>)}
          <li>Stronger color means more size. Larger circles are larger trades. The red band marks a data gap.</li>
        </ul>}
        <ExampleBoundary key={example.id}>
          <Suspense fallback={<p role="status" className="loading">Loading chart…</p>}><Chart /></Suspense>
        </ExampleBoundary>
      </section>
      <Details example={example} tab={tab} onTab={setTab} />
    </div>
  </div>
}

/** Every example on one page, in the original gallery order, for screenshots and browser checks. */
const ORDER = ['market-depth', 'linked', 'manual-axes', 'ohlc', 'line', 'stacked', 'category', 'horizontal', 'numeric', 'area',
  'matrix', 'quadrant', 'seasonality', 'heatmap', 'scatter', 'histogram', 'curve', 'spreads', 'returns']

export function AllExamples() {
  const [theme, setTheme] = useTheme()
  return <>
    <ThemeSelect theme={theme} onChange={setTheme} light />
    <Suspense>{ORDER.map(id => {
      const example = EXAMPLES.find(item => item.id === id)!
      const Chart = COMPONENTS[id]
      return <section key={id} className={example.framed ? undefined : 'chart-example'} data-example={id}>
        {!example.framed && <h2>{example.title}</h2>}
        <Chart />
      </section>
    })}</Suspense>
  </>
}
