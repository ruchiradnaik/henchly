// Bot settings: "Sign in with Claude" / "Sign in with ChatGPT" for Claude Code and Codex bots (desktop app),
// and Composio apps (Slack, Notion, GitHub…) for every bot.
import { useEffect, useState } from 'react'

type Job = { running: boolean; code: number | null; lines: string[] }
type AgentState = { installed: boolean; signedIn: boolean; job?: Job }
type Agents = { available: false } | { available: true; claude: AgentState; codex: AgentState }

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Request failed (${res.status})`)
  return data as T
}

export function AgentSignIn({ engine }: { engine: 'claude-code' | 'codex' }) {
  const who = engine === 'claude-code' ? 'claude' : 'codex'
  const label = who === 'claude' ? 'Claude' : 'ChatGPT'
  const app = who === 'claude' ? 'Claude Code' : 'Codex'
  const [s, setS] = useState<AgentState | null>(null)
  const [err, setErr] = useState('')
  const [input, setInput] = useState('')
  const [paste, setPaste] = useState('')

  const load = () => call<Agents>('GET', '/api/agents').then((a) => setS(a.available ? a[who] : null)).catch((e) => setErr((e as Error).message))
  useEffect(() => { load() }, [who])
  // Follow a running sign-in until it ends.
  useEffect(() => {
    if (!s?.job?.running) return
    const t = setInterval(load, 1500)
    return () => clearInterval(t)
  }, [s?.job?.running])

  const act = (p: Promise<unknown>) => { setErr(''); p.then(load).catch((e) => setErr((e as Error).message)) }

  if (!s) return err ? <p className="error" role="status">{err}</p> : null
  return (
    <div className="ed-row" style={{ display: 'grid', gap: 8 }}>
      {!s.installed
        ? <small>{app} is not installed on this computer. Install it ({who === 'claude' ? 'claude.ai/download' : 'npm install -g @openai/codex'}), then reopen these settings.</small>
        : <div className="ed-fact">
            <span className="muted small">{s.signedIn ? `Signed in with ${label}. All your ${app} bots use this account.` : `Sign in with your ${label} account. It opens in your browser.`}</span>
            <span style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn ghost" disabled={s.job?.running} onClick={() => act(call('POST', `/api/agents/${who}/sign-in`))}>{s.signedIn ? 'Sign in again' : `Sign in with ${label}`}</button>
              {who === 'claude' && s.signedIn && <button type="button" className="btn ghost" onClick={() => act(call('DELETE', '/api/agents/claude'))}>Sign out</button>}
            </span>
          </div>}
      {s.job && s.job.lines.length > 0 && (
        <pre aria-live="polite" style={{ margin: 0, maxHeight: 140, overflow: 'auto', fontSize: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{s.job.lines.slice(-12).join('\n')}</pre>
      )}
      {s.job?.running && (
        <div className="ed-fact">
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Paste the code from the browser page here" aria-label="Sign-in code" style={{ flex: 1 }} />
          <button type="button" className="btn ghost" disabled={!input.trim()} onClick={() => { act(call('POST', `/api/agents/${who}/input`, { text: input })); setInput('') }}>Send</button>
        </div>
      )}
      {who === 'claude' && s.installed && !s.signedIn && !s.job?.running && (
        <div className="ed-fact">
          <input type="password" autoComplete="off" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Or paste a token from claude setup-token" aria-label="Claude token" style={{ flex: 1 }} />
          <button type="button" className="btn ghost" disabled={!paste.trim()} onClick={() => { act(call('POST', '/api/agents/claude/token', { token: paste })); setPaste('') }}>Save</button>
        </div>
      )}
      {err && <p className="error" role="status">{err}</p>}
    </div>
  )
}

type Composio = { available: boolean; error?: string; apps: { slug: string; connected: boolean }[] }
const title = (slug: string) => slug.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

export function ComposioApps({ connectors, toggle }: { connectors: string[]; toggle: (id: string) => void }) {
  const [c, setC] = useState<Composio | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    const load = () => call<Composio>('GET', '/api/composio').then(setC).catch(() => {})
    load()
    window.addEventListener('focus', load) // back from the browser after connecting
    return () => window.removeEventListener('focus', load)
  }, [])
  if (!c?.available) return null
  return (
    <section className="ed-group">
      <h3 id="ed-composio">Apps</h3>
      {c.error && <p className="error" role="status">{c.error}</p>}
      {c.apps.map((a) => {
        const id = `composio:${a.slug}`
        const on = connectors.includes(id)
        return a.connected
          ? <label key={a.slug} className="ed-row ed-skill">
              <span className="ed-skill-text"><b>{title(a.slug)}</b><small>Reads run on their own. Anything that sends, changes or deletes waits for your OK.</small></span>
              <span className={`switch${on ? ' on' : ''}`}><input type="checkbox" checked={on} onChange={() => toggle(id)} /></span>
            </label>
          : <div key={a.slug} className="ed-row ed-fact">
              <span><b>{title(a.slug)}</b> <span className="muted small">Not connected</span></span>
              <button type="button" className="btn ghost" onClick={() => call<{ url: string }>('POST', `/api/composio/connect/${encodeURIComponent(a.slug)}`).then((r) => location.assign(r.url)).catch((e) => setErr((e as Error).message))}>Connect</button>
            </div>
      })}
      {err && <p className="error" role="status">{err}</p>}
      <div className="ed-row"><small className="muted">Apps connect through Composio and work for all your bots. Switch one on to let this bot use it.</small></div>
    </section>
  )
}
