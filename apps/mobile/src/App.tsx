import Markdown from 'react-markdown'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowUp, Check, Loader, Moon, Plus, Settings, Square, Sun, X } from 'lucide-react'
import { avatarSVG, kindOf, KINDS } from '../../web/src/avatar.ts'
import { currentTheme, toggleTheme } from '../../web/src/theme.ts'
import { runTurn } from './agent.ts'
import { PROVIDERS } from './model.ts'
import { loadState, saveState, type Bot, type State } from './store.ts'

// On the phone, model APIs and pages go through Tauri's HTTP (no CORS) and links open the phone's own apps.
const inTauri = '__TAURI_INTERNALS__' in window
const httpFetch: typeof fetch = inTauri ? (async (...a) => (await import('@tauri-apps/plugin-http')).fetch(...a)) as typeof fetch : fetch
const openUrl = async (url: string) => { if (inTauri) await (await import('@tauri-apps/plugin-opener')).openUrl(url); else window.open(url, '_blank') }

const avatar = (b: { id: string; name: string }, size = 40) =>
  <span className="av" style={{ '--s': `${size}px` } as React.CSSProperties} dangerouslySetInnerHTML={{ __html: avatarSVG(kindOf(KINDS[b.name.toLowerCase()] ? b.name.toLowerCase() : b.id)) }} />

type Screen = { at: 'list' } | { at: 'chat'; id: string } | { at: 'edit'; id: string | null }

export function App() {
  const [state, setState] = useState<State | null>(null)
  const [screen, setScreen] = useState<Screen>({ at: 'list' })
  const live = useRef<State | null>(null)
  // The loop changes the state in place; this re-renders and saves after each change.
  const changed = () => { if (live.current) { setState({ ...live.current }); saveState(live.current).catch(() => {}) } }

  useEffect(() => { loadState().then((s) => { live.current = s; setState(s); if (s.bots.length === 1) setScreen({ at: 'chat', id: s.bots[0]!.id }) }) }, [])
  if (!state) return <p className="m-pad muted">Loading…</p>

  if (screen.at === 'edit') return <Editor state={state} id={screen.id} onDone={(id) => { changed(); setScreen(id ? { at: 'chat', id } : { at: 'list' }) }} />
  if (screen.at === 'chat') {
    const bot = state.bots.find((b) => b.id === screen.id)
    if (bot) return <ChatScreen bot={bot} state={live.current!} onChange={changed} onBack={() => setScreen({ at: 'list' })} onEdit={() => setScreen({ at: 'edit', id: bot.id })} />
  }
  return (
    <main className="m-screen">
      <header className="m-head"><h1>Henchly</h1><ThemeButton /><button className="icon-btn" aria-label="New bot" onClick={() => setScreen({ at: 'edit', id: null })}><Plus size={18} /></button></header>
      {state.bots.length === 0 && (
        <div className="m-pad m-empty">
          <p>Bots run on this phone with your own API key. They can search the web, read pages, and get calls, texts, emails and calendar events ready for you to finish.</p>
          <button className="btn primary" onClick={() => setScreen({ at: 'edit', id: null })}><Plus size={16} />Add your first bot</button>
        </div>
      )}
      <ul className="m-list">
        {state.bots.map((b) => (
          <li key={b.id}><button className="m-row" onClick={() => setScreen({ at: 'chat', id: b.id })}>
            {avatar(b)}<span className="m-row-text"><b>{b.name}</b><small>{b.job || b.model}</small></span>
          </button></li>
        ))}
      </ul>
    </main>
  )
}

// Light or dark, saved on the phone; until chosen, the phone's own setting.
function ThemeButton() {
  const [theme, setTheme] = useState(currentTheme)
  const next = theme === 'dark' ? 'light' : 'dark'
  return <button className="icon-btn" aria-label={`Switch to ${next} mode`} onClick={() => setTheme(toggleTheme())}>{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button>
}

function ChatScreen({ bot, state, onChange, onBack, onEdit }: { bot: Bot; state: State; onChange: () => void; onBack: () => void; onEdit: () => void }) {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState<AbortController | null>(null)
  const end = useRef<HTMLDivElement>(null)
  const items = state.chats[bot.id]?.items ?? []
  useEffect(() => end.current?.scrollIntoView({ block: 'end' }), [items.length, items.at(-1)?.kind])

  async function send(e: FormEvent) {
    e.preventDefault()
    const text = draft.trim()
    if (!text || busy) return
    const ctl = new AbortController()
    setDraft(''); setBusy(ctl)
    try { await runTurn(state, bot.id, text, { fetch: httpFetch, open: openUrl, onChange, signal: ctl.signal }) } finally { setBusy(null) }
  }
  const clear = () => { state.chats[bot.id] = { items: [], messages: [] }; onChange() }

  return (
    <main className="m-screen m-chat">
      <header className="m-head">
        <button className="icon-btn" aria-label="Bots" onClick={onBack}><ArrowLeft size={18} /></button>
        <span className="m-who">{avatar(bot, 26)}<h1>{bot.name}</h1></span>
        <span className="m-acts">
          {items.length > 0 && !busy && <button className="btn ghost" onClick={clear}>New chat</button>}
          <button className="icon-btn" aria-label={`${bot.name} settings`} onClick={onEdit}><Settings size={17} /></button>
        </span>
      </header>
      <section className="m-thread" aria-live="polite">
        {items.length === 0 && <p className="muted m-hint">Try: “Text Mum I’ll be 20 minutes late”, “Find a pharmacy open now near Indiranagar”, or “Remind me to pay rent on the 1st at 9am”.</p>}
        {items.map((it) => it.kind === 'step'
          ? <p key={it.id} className={`m-step ${it.status}`}>{it.status === 'run' ? <Loader size={13} className="spin" /> : it.status === 'ok' ? <Check size={13} /> : <X size={13} />}{it.label}</p>
          : <div key={it.id} className={`m-msg ${it.kind}`}>{it.kind === 'bot' ? <Markdown>{it.text}</Markdown> : it.text}</div>)}
        <div ref={end} />
      </section>
      <form className="m-compose" onSubmit={send}>
        <textarea aria-label={`Message ${bot.name}`} rows={1} value={draft} placeholder={`Ask ${bot.name}`} onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) send(e) }} />
        {busy
          ? <button type="button" className="icon-btn" aria-label="Stop" onClick={() => busy.abort()}><Square size={13} fill="currentColor" /></button>
          : <button className="icon-btn send" aria-label="Send" disabled={!draft.trim()}><ArrowUp size={18} /></button>}
      </form>
    </main>
  )
}

function Editor({ state, id, onDone }: { state: State; id: string | null; onDone: (id: string | null) => void }) {
  const bot = state.bots.find((b) => b.id === id)
  const [f, setF] = useState<Bot>(bot ?? { id: Math.random().toString(36).slice(2, 10), name: '', job: '', provider: 'anthropic', model: PROVIDERS[0]!.model, key: '' })
  const [confirm, setConfirm] = useState(false)
  const set = <K extends keyof Bot>(k: K, v: Bot[K]) => setF((o) => ({ ...o, [k]: v }))
  const facts = state.memory[f.id] ?? []

  function save(e: FormEvent) {
    e.preventDefault()
    const b = { ...f, name: f.name.trim(), job: f.job.trim(), model: f.model.trim(), key: f.key.trim() }
    if (bot) Object.assign(bot, b); else state.bots.push(b)
    onDone(b.id)
  }
  function remove() {
    state.bots = state.bots.filter((b) => b.id !== f.id)
    delete state.chats[f.id]; delete state.memory[f.id]
    onDone(null)
  }

  return (
    <main className="m-screen">
      <form onSubmit={save} className="m-form">
        <header className="m-head">
          <button type="button" className="icon-btn" aria-label="Back" onClick={() => onDone(bot?.id ?? null)}><ArrowLeft size={18} /></button>
          <h1>{bot ? `${bot.name} settings` : 'New bot'}</h1>
          <button className="btn primary" disabled={!f.name.trim() || !f.model.trim() || !f.key.trim()}>Save</button>
        </header>
        <label>Name<input required value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="Name your bot" /></label>
        <label>Job<input value={f.job} onChange={(e) => set('job', e.target.value)} placeholder="What does it do? e.g. Errands, messages, plans" /></label>
        <label>Provider
          <select value={f.provider} onChange={(e) => { const p = PROVIDERS.find((x) => x.id === e.target.value)!; setF((o) => ({ ...o, provider: p.id, model: p.model || o.model })) }}>
            {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label>Model<input required value={f.model} onChange={(e) => set('model', e.target.value)} placeholder="model id" /></label>
        <label>API key<input type="password" autoComplete="off" required value={f.key} onChange={(e) => set('key', e.target.value)} placeholder="Stays on this phone" /></label>
        {bot && (
          <section className="m-mem">
            <h2>What {bot.name} remembers</h2>
            {facts.length === 0 && <p className="muted small">Nothing yet.</p>}
            {facts.map((m) => <p key={m.id} className="m-fact"><span>{m.fact}</span><button type="button" className="btn ghost" onClick={() => { state.memory[f.id] = facts.filter((x) => x.id !== m.id); setF({ ...f }) }}>Forget</button></p>)}
          </section>
        )}
        {bot && (confirm
          ? <p className="m-fact"><span className="small">Delete {bot.name}, its chat and memory?</span><button type="button" className="btn danger" onClick={remove}>Delete</button><button type="button" className="btn ghost" onClick={() => setConfirm(false)}>Cancel</button></p>
          : <button type="button" className="btn ghost" onClick={() => setConfirm(true)}>Delete bot</button>)}
      </form>
    </main>
  )
}
