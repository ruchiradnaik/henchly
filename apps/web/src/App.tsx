import Markdown from 'react-markdown'
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowUp, Brain, Check, FileText, Globe, History, Loader, Mail, Menu, Mic, Users, MessageSquarePlus, MonitorUp, Moon, PanelLeftClose, PanelLeftOpen, Plus, Settings, Square, Sun, X, LogOut } from 'lucide-react'
import { currentTheme, toggleTheme } from './theme'
import { decide, getBots, getChats, getThread, handBack, newChat, openChat, sendMessage, sendVoice, stopBot, type Chat, type Bot, type Item, type RunEvent } from './api'
import { BotEditor } from './BotEditor'
import { Board } from './Board'
import { signOut } from './Login'
import { avatarSVG, kindOf, KINDS } from './avatar'

type TakeoverItem = Extract<Item, { kind: 'takeover' }>
type AvState = Bot['state'] | 'thinking'

const CONNECTOR_LABEL: Record<string, string> = { gmail: 'Gmail', calendar: 'Calendar' }
const STATE_LABEL: Record<Bot['state'], string> = { idle: 'Idle', working: 'Working', 'needs-you': 'Needs you' }
const TOOL_ICON: Record<string, typeof Globe> = { browser: Globe, memory: Brain, gmail: Mail, files: FileText, skill: Brain, ask: Users }

// System notification while the app is in the background. In the desktop app, Tauri's notification plugin provides window.Notification.
function notify(title: string, body: string) {
  if (!document.hidden && document.hasFocus()) return
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  try { new Notification(title, { body }) } catch { /* not supported here */ }
}
const SCREEN_URL = import.meta.env.VITE_NOVNC_URL ?? 'http://localhost:6080/vnc.html?autoconnect=1&resize=scale&reconnect=1'

const SUGGESTIONS: Record<string, string[]> = {
  watcher: ['Tell me when flights to Lisbon in May drop under $400', 'Watch the city permit page for new slots', 'Check this jacket price every morning'],
  research: ['Compare the three best robot vacuums for pet hair', 'Summarise what changed in my lease renewal', 'Find a pediatric dentist near 5th & Pine open on Saturdays'],
}

function Avatar({ botId, name, state = 'idle', size = 40 }: { botId: string; name?: string; state?: AvState; size?: number }) {
  const blink = `${(botId.length * 0.7) % 4}s`
  return (
    <span className="av" data-state={state === 'thinking' ? 'working' : state} style={{ '--s': `${size}px`, '--blink': blink } as React.CSSProperties}
      dangerouslySetInnerHTML={{ __html: avatarSVG(kindOf(KINDS[name?.toLowerCase() ?? ''] ? name! : botId)) }} />
  )
}

export function App() {
  const [bots, setBots] = useState<Bot[] | null>(null)
  const [activeId, setActiveId] = useState(() => location.hash.slice(1))
  const [items, setItems] = useState<Item[]>([])
  const [thinking, setThinking] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [navOpen, setNavOpen] = useState(false)
  const [boardTick, setBoardTick] = useState(0)
  const [screenOpen, setScreenOpen] = useState(false)
  // Pane sizes the person dragged to, kept between visits.
  const [sideW, setSideW] = useState(() => Number(localStorage.getItem('henchly.sideW')) || 284)
  const [screenW, setScreenW] = useState(() => Number(localStorage.getItem('henchly.screenW')) || 0) // 0: default 42%
  const [sideHidden, setSideHidden] = useState(() => localStorage.getItem('henchly.sideHidden') === '1')
  useEffect(() => {
    localStorage.setItem('henchly.sideW', String(sideW))
    localStorage.setItem('henchly.screenW', String(screenW))
    localStorage.setItem('henchly.sideHidden', sideHidden ? '1' : '0')
  }, [sideW, screenW, sideHidden])
  const [editing, setEditing] = useState<Bot | 'new' | null>(null)
  const endRef = useRef<HTMLLIElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const [recording, setRecording] = useState(false)
  const screenRef = useRef<HTMLElement>(null)

  const bot = bots?.find((b) => b.id === activeId)
  const takeover = items.find((i): i is TakeoverItem => i.kind === 'takeover' && i.status === 'pending')
  // A task is in progress: our own request, the bot's state, or something in the thread still open.
  const running = !!bot && (busy || !!thinking || bot.state !== 'idle'
    || items.some((i) => (i.kind === 'step' && i.status === 'run') || ((i.kind === 'approval' || i.kind === 'takeover') && i.status === 'pending')))
  const pinned = bots?.slice(0, 3) ?? []
  const rest = bots?.slice(3) ?? []

  const lastBots = useRef<Bot[] | null>(null)
  const refreshBots = () => getBots().then((next) => {
    // A bot that just started waiting on the person.
    const prev = lastBots.current
    if (prev) for (const b of next) if (b.state === 'needs-you' && prev.find((p) => p.id === b.id)?.state !== 'needs-you') notify(`${b.name} needs you`, 'Open Henchly to approve or take over.')
    lastBots.current = next
    setBots(next)
  })

  // Ask once, on the first click anywhere, so the browser shows the prompt in response to the person.
  useEffect(() => {
    if (typeof Notification === 'undefined' || Notification.permission !== 'default') return
    const ask = () => { Notification.requestPermission().catch(() => {}) }
    addEventListener('pointerdown', ask, { once: true })
    return () => removeEventListener('pointerdown', ask)
  }, [])

  // State changes of every bot (not just the open one), so the sidebar and notifications stay current.
  useEffect(() => {
    const es = new EventSource('/api/events')
    es.addEventListener('bot', (e) => {
      const ev = JSON.parse((e as MessageEvent).data) as { botId: string; event: string; name?: string; status?: string }
      if (ev.event === 'widget') { setBoardTick((t) => t + 1); return }
      if (ev.event === 'routine') notify(`Routine ${ev.name ?? ''}: ${ev.status ?? ''}`.trim(), 'Open Henchly to read it.')
      refreshBots().catch(() => {})
    })
    return () => es.close()
  }, [])

  useEffect(() => {
    refreshBots().catch(() => setError('Could not reach the Henchly server. Start it with pnpm dev.'))
  }, [])

  // Open the first bot when the link names none (or one that no longer exists); none left clears the chat.
  useEffect(() => {
    if (bots && !bots.some((b) => b.id === activeId)) setActiveId(bots[0]?.id ?? '')
  }, [bots, activeId])

  useEffect(() => {
    setItems([]); setThinking(null); setError(null); setScreenOpen(false)
    if (!activeId) return
    getThread(activeId).then((t) => setItems(t.items)).catch((e: Error) => setError(e.message))
  }, [activeId])

  // Live updates for the open bot, including runs started from Telegram. Items are keyed by id, so repeats from a chat stream are harmless.
  useEffect(() => {
    if (!activeId) return
    const es = new EventSource(`/api/bots/${encodeURIComponent(activeId)}/events`)
    es.addEventListener('item', (e) => upsert(JSON.parse((e as MessageEvent).data) as Item))
    es.addEventListener('state', () => { refreshBots().catch(() => {}) })
    return () => es.close()
  }, [activeId])

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [items, thinking])

  useEffect(() => {
    const close = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { setNavOpen(false); setScreenOpen(false) } }
    addEventListener('keydown', close)
    return () => removeEventListener('keydown', close)
  }, [])

  const upsert = (item: Item) =>
    setItems((prev) => (prev.some((i) => i.id === item.id) ? prev.map((i) => (i.id === item.id ? item : i)) : [...prev, item]))

  async function submit(e?: FormEvent) {
    e?.preventDefault()
    const text = draft.trim()
    if (!text || busy) return
    setBusy(true); setError(null); setDraft('')
    upsert({ kind: 'user', id: `local-${Date.now()}`, text, time: new Date().toTimeString().slice(0, 5) })
    try {
      await sendMessage(activeId, text, onRun)
      setItems((await getThread(activeId)).items)
      await refreshBots()
    } catch (err) {
      setError(`${(err as Error).message}. Your message was not sent.`)
      setDraft(text)
    } finally {
      setBusy(false); setThinking(null)
      inputRef.current?.focus()
    }
  }

  // Mic button: press to record, press again (or wait two minutes) to send the voice note.
  async function toggleVoice() {
    if (recorder.current) return recorder.current.stop()
    if (busy || !bot) return
    let rec: MediaRecorder
    try { rec = new MediaRecorder(await navigator.mediaDevices.getUserMedia({ audio: true })) }
    catch { return setError('Henchly cannot use the microphone. Allow it in your browser or system settings.') }
    const chunks: Blob[] = []
    const limit = setTimeout(() => rec.stop(), 120_000)
    rec.ondataavailable = (e) => chunks.push(e.data)
    rec.onstop = () => {
      clearTimeout(limit)
      rec.stream.getTracks().forEach((t) => t.stop())
      recorder.current = null; setRecording(false)
      const r = new FileReader()
      r.onload = () => void sendAudio(String(r.result))
      r.readAsDataURL(new Blob(chunks, { type: rec.mimeType }))
    }
    rec.start(); recorder.current = rec; setRecording(true); setError(null)
  }

  async function sendAudio(audio: string) {
    setBusy(true)
    try {
      await sendVoice(activeId, audio, onRun)
      setItems((await getThread(activeId)).items)
      await refreshBots()
    } catch (err) {
      setError(`${(err as Error).message}. Your voice note was not sent.`)
    } finally { setBusy(false); setThinking(null) }
  }

  function onRun(ev: RunEvent) {
    if (ev.event === 'thinking') setThinking(ev.task)
    if (ev.event === 'item') { setThinking(null); upsert(ev.item) }
    if (ev.event === 'done' && ev.error) setError(ev.error)
  }

  // Approve, deny or hand back, then follow the resumed run until it pauses or ends.
  async function resolve(run: (on: (e: RunEvent) => void) => Promise<void>) {
    if (busy) return
    setError(null); setBusy(true); setScreenOpen(false)
    try {
      await run(onRun)
      setItems((await getThread(activeId)).items)
    } catch (err) {
      setError(`${(err as Error).message}. Nothing was changed.`)
    } finally {
      setBusy(false); setThinking(null)
      await refreshBots().catch(() => {})
    }
  }

  const reloadThread = async () => { setItems((await getThread(activeId)).items); await refreshBots().catch(() => {}) }

  // Fresh chat: clears the thread and any "for this chat" approvals. Memory facts stay.
  async function startNewChat() {
    setError(null)
    try {
      await newChat(activeId)
      setItems([])
      await refreshBots()
    } catch (err) { setError((err as Error).message) }
  }

  // Ends the bot's run, including one waiting on an approval or takeover. Any open stream ends with it.
  async function stop() {
    setError(null)
    try {
      await stopBot(activeId)
      setItems((await getThread(activeId)).items)
      await refreshBots()
    } catch (err) { setError((err as Error).message) }
  }

  function openScreen() {
    setScreenOpen(true)
    requestAnimationFrame(() => screenRef.current?.focus())
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() }
  }

  const pick = (id: string) => { setActiveId(id); setNavOpen(false); history.replaceState(null, '', `#${id}`) }
  const stateOf = (b: Bot): AvState => (b.id === activeId && thinking ? 'thinking' : b.state)

  return (
    <div className={`app${takeover ? ' with-screen' : ''}${sideHidden ? ' side-hidden' : ''}`}
      style={{ '--side-w': `${sideW}px`, ...(screenW ? { '--screen-w': `${screenW}px` } : {}) } as React.CSSProperties}>
      <Resizer edge="side" value={sideW} min={200} max={440} onChange={setSideW} onReset={() => setSideW(284)} label="Resize sidebar" />
      {takeover && <Resizer edge="screen" value={screenW || 520} min={320} max={900} onChange={setScreenW} onReset={() => setScreenW(0)} label="Resize screen panel" />}
      <aside className={`side${navOpen ? ' open' : ''}`}>
        <div className="side-top">
          <a className="logo" href="/" aria-label="Henchly home"><span className="av" style={{ '--s': '26px' } as React.CSSProperties} dangerouslySetInnerHTML={{ __html: avatarSVG('logo') }} /><span>Henchly</span></a>
          <ThemeButton />
          <button className="icon-btn" aria-label="New bot" title="New bot" onClick={() => setEditing('new')}><Plus size={18} /></button>
          <button className="icon-btn" aria-label="Sign out" title="Sign out" onClick={signOut}><LogOut size={17} /></button>
          <button className="icon-btn only-narrow" aria-label={navOpen ? 'Close bot list' : 'Open bot list'} aria-expanded={navOpen} onClick={() => setNavOpen((o) => !o)}>
            {navOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
        <nav aria-label="Bots" className="bots">
          {!bots && !error && <p className="muted small">Loading bots…</p>}
          {bots?.length === 0 && <button className="btn primary" onClick={() => setEditing('new')}><Plus size={16} />Add your first bot</button>}
          <div className="pinned">
            {pinned.map((b) => (
              <button key={b.id} className={`tile${b.id === activeId ? ' on' : ''}`} aria-current={b.id === activeId ? 'page' : undefined} onClick={() => pick(b.id)}
                aria-label={`${b.name}${b.state !== 'idle' ? `, ${STATE_LABEL[b.state]}` : ''}`}>
                <Avatar botId={b.id} name={b.name} state={stateOf(b)} size={54} />
                <span className="tile-name" title={b.name}>{b.name}</span>
              </button>
            ))}
          </div>
          <ul className="list">
            {rest.map((b) => (
              <li key={b.id}>
                <button className={`row${b.id === activeId ? ' on' : ''}`} aria-current={b.id === activeId ? 'page' : undefined} onClick={() => pick(b.id)}>
                  <Avatar botId={b.id} name={b.name} state={stateOf(b)} size={34} />
                  <span className="row-text"><b>{b.name}</b><small>{b.preview || b.job || b.model}</small></span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <Board tick={boardTick} onOpenBot={pick} />
      </aside>

      <main className="thread" aria-label={bot ? `Chat with ${bot.name}` : 'Chat'}>
        <header className="thread-head">
          <div className="head-left">
            <button className="icon-btn head-btn only-wide" aria-label={sideHidden ? 'Show sidebar' : 'Hide sidebar'} title={sideHidden ? 'Show sidebar' : 'Hide sidebar'}
              aria-pressed={!sideHidden} onClick={() => setSideHidden((h) => !h)}>{sideHidden ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button>
            {bot && running && <button className="btn ghost stop" onClick={stop}><Square size={12} fill="currentColor" />Stop</button>}
          </div>
          {bot ? (
            <div className="who" title={`${bot.name} · ${bot.model}`}>
              <Avatar botId={bot.id} name={bot.name} state={stateOf(bot)} size={26} />
              <h1>{bot.name}</h1>
              <span className="model">{bot.model}</span>
            </div>
          ) : <span />}
          <div className="head-right">
            {bot && <span className={`state ${running && bot.state === 'idle' ? 'working' : bot.state}`}>{thinking ? 'Thinking' : running && bot.state === 'idle' ? 'Working' : STATE_LABEL[bot.state]}</span>}
            {bot && <ChatHistory botId={bot.id} disabled={running} onOpened={reloadThread} />}
            {bot && <button className="icon-btn head-btn" aria-label="New chat" title="New chat" disabled={running} onClick={startNewChat}><MessageSquarePlus size={17} /></button>}
            {bot && <button className="icon-btn head-btn" aria-label={`${bot.name} settings`} title="Settings" onClick={() => setEditing(bot)}><Settings size={17} /></button>}
          </div>
        </header>

        <ol className="items" aria-live="polite">
          {bot && items.length === 0 && !thinking && (
            <li className="empty">
              <Avatar botId={bot.id} name={bot.name} size={96} />
              <h2>Give {bot.name} its first errand</h2>
              {bot.job && <p className="muted">{bot.name} handles {bot.job.toLowerCase()}.</p>}
              <div className="suggest">
                {(SUGGESTIONS[bot.name.toLowerCase()] ?? ['What can you do for me?']).map((s) => (
                  <button key={s} className="chip" onClick={() => { setDraft(s); inputRef.current?.focus() }}>{s}</button>
                ))}
              </div>
            </li>
          )}
          {items.map((it) => (
            <Row key={it.id} item={it} onDecide={(id, d, forChat) => resolve((on) => decide(id, d, on, forChat))} onOpenScreen={openScreen} onOpenBot={pick} />
          ))}
          {thinking && bot && (
            <li className="planning"><Avatar botId={bot.id} name={bot.name} state="working" size={30} /><span>Planning</span></li>
          )}
          <li ref={endRef} aria-hidden="true" />
        </ol>

        <form className="composer" onSubmit={submit}>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="field">
            <label htmlFor="task" className="sr-only">Message {bot?.name}</label>
            <textarea id="task" ref={inputRef} rows={1} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey}
              placeholder={bot ? `Message ${bot.name}` : 'Message a bot'} disabled={!bot} />
            {!draft.trim() && typeof MediaRecorder !== 'undefined' && (
              <button type="button" className={`mic${recording ? ' on' : ''}`} onClick={toggleVoice} disabled={(busy && !recording) || !bot}
                aria-label={recording ? 'Stop and send voice note' : 'Record a voice note'} aria-pressed={recording}>
                {recording ? <Square size={14} /> : <Mic size={18} />}
              </button>
            )}
            <button className="send" disabled={!draft.trim() || busy || !bot} aria-label="Send">
              {busy ? <Loader size={18} className="spin" /> : <ArrowUp size={18} />}
            </button>
          </div>
          <p className="hint">{bot?.name ?? 'Bots'} ask before sending, booking, buying or deleting.</p>
        </form>
      </main>

      {takeover && (
        <section ref={screenRef} tabIndex={-1} className={`screen${screenOpen ? ' open' : ''}`} aria-label="Cloud computer">
          <header className="screen-head">
            <h2>Cloud computer</h2>
            <span className="state needs-you">You have control</span>
            <button className="icon-btn only-mid" aria-label="Close screen" onClick={() => setScreenOpen(false)}><X size={18} /></button>
          </header>
          <p className="screen-why">{bot?.name} paused and asked you to <b>{takeover.reason.toLowerCase()}</b>.</p>
          <div className="viewport">
            <div className="urlbar"><span className="url">{takeover.screen.url}</span></div>
            <iframe className="live" src={SCREEN_URL} title={`Live screen of ${bot?.name ?? 'the bot'}'s cloud computer`} allow="clipboard-read; clipboard-write" />
          </div>
          <div className="log">
            <h3>Activity</h3>
            <ol>{takeover.screen.log.map((l) => <li key={l}>{l}</li>)}</ol>
          </div>
          <footer className="screen-foot">
            <button className="btn primary" disabled={busy} onClick={() => resolve((on) => handBack(takeover.id, on))}>Hand back to {bot?.name}</button>
            <span className="muted small">{bot?.name} waits until you hand back. Bots never enter payment details.</span>
          </footer>
        </section>
      )}
      {editing && (
        <BotEditor bot={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
          onSaved={(b) => { refreshBots().catch(() => {}); if (editing === 'new') pick(b.id); else setEditing(b) }}
          onDeleted={() => { setEditing(null); refreshBots().catch(() => {}) }} />
      )}
      {(screenOpen || navOpen) && <div className="scrim" onClick={() => { setScreenOpen(false); setNavOpen(false) }} aria-hidden="true" />}
    </div>
  )
}

function ThemeButton() {
  const [theme, setTheme] = useState(currentTheme)
  const next = theme === 'dark' ? 'light' : 'dark'
  return (
    <button className="icon-btn" aria-label={`Switch to ${next} mode`} title={`Switch to ${next} mode`} onClick={() => setTheme(toggleTheme())}>
      {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  )
}

function Row({ item, onDecide, onOpenScreen, onOpenBot }: {
  item: Item; onDecide: (id: string, d: 'approved' | 'denied', forChat?: boolean) => void; onOpenScreen: () => void; onOpenBot: (id: string) => void
}) {
  if (item.kind === 'user') return <li className="msg user"><p>{item.text}</p></li>
  if (item.kind === 'bot')
    return (
      <li className="msg bot">
        {/* Markdown from the model. react-markdown renders no raw HTML, so page text echoed by the model cannot inject markup. */}
        <div className="bubble"><Markdown components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer noopener">{children}</a> }}>{item.text}</Markdown></div>
        <p className="msg-meta"><time>{item.time}</time>{item.skill && <span className="skill">{item.skill}</span>}</p>
      </li>
    )
  if (item.kind === 'step') {
    const Icon = TOOL_ICON[item.tool] ?? Globe
    return (
      <li className={`step ${item.status}`}>
        <Icon size={15} aria-hidden="true" />
        <span className="step-label"><span className="sr-only">{item.tool}: </span>
          {/* A hand-off links to the helper bot's chat, where its steps and cards are. */}
          {item.tool === 'ask' && item.botId ? <button type="button" className="link" onClick={() => onOpenBot(item.botId!)}>{item.label}</button> : item.label}
        </span>
        {item.status === 'ok' && <Check size={15} className="ok" aria-label="Done" />}
        {item.status === 'fail' && <X size={15} className="bad" aria-label="Failed" />}
        {item.status === 'run' && <Loader size={15} className="spin" aria-label="In progress" />}
      </li>
    )
  }
  if (item.kind === 'takeover')
    return (
      <li className={`card${item.status === 'pending' ? '' : ' settled'}`}>
        <div className="card-head">
          <h3 className="card-title">Take over the screen</h3>
          <span className={`state ${item.status === 'pending' ? 'needs-you' : 'done'}`}>{item.status === 'pending' ? 'Needs you' : 'Handed back'}</span>
        </div>
        <p className="card-sum">{item.reason}. <span className="url-inline">{item.screen.url}</span></p>
        {item.status === 'pending' && (
          <div className="card-actions">
            <button className="btn primary only-mid" onClick={onOpenScreen}><MonitorUp size={16} />Open screen</button>
            <span className="wide-only muted small">The screen is open on the right.</span>
          </div>
        )}
      </li>
    )
  if (item.kind !== 'approval') return null
  return (
    <li className={`card${item.status === 'pending' ? '' : ' settled'}`}>
      <div className="card-head">
        <h3 className="card-title">{item.action}</h3>
        <span className={`state ${item.status === 'pending' ? 'needs-you' : item.status === 'approved' ? 'done' : ''}`}>
          {item.status === 'pending' ? 'Needs your OK' : item.status === 'approved' ? 'Approved' : 'Denied'}
        </span>
      </div>
      <p className="card-sum">{item.summary}</p>
      <ul className="card-list">{item.details.map((d) => <li key={d}>{d}</li>)}</ul>
      {item.status === 'pending' && (
        <div className="card-actions">
          <button className="btn primary" onClick={() => onDecide(item.id, 'approved')}>Approve</button>
          {item.connector && (
            <button className="btn ghost" onClick={() => onDecide(item.id, 'approved', true)}
              title={`Approves every ${CONNECTOR_LABEL[item.connector] ?? item.connector} action until you start a new chat`}>
              Approve all {CONNECTOR_LABEL[item.connector] ?? item.connector} for this chat
            </button>
          )}
          <button className="btn ghost" onClick={() => onDecide(item.id, 'denied')}>Deny</button>
        </div>
      )}
    </li>
  )
}

// A drag handle between panes. Arrow keys move it 16px; double-click resets. "screen" grows to the left.
function Resizer({ edge, value, min, max, onChange, onReset, label }: {
  edge: 'side' | 'screen'; value: number; min: number; max: number; onChange: (v: number) => void; onReset: () => void; label: string
}) {
  const clamp = (v: number) => Math.round(Math.min(max, Math.max(min, v)))
  function down(e: React.PointerEvent<HTMLDivElement>) {
    const el = e.currentTarget
    const box = el.parentElement!.getBoundingClientRect()
    el.setPointerCapture(e.pointerId)
    el.classList.add('dragging')
    const move = (ev: PointerEvent) => onChange(clamp(edge === 'side' ? ev.clientX - box.left : box.right - ev.clientX))
    const up = () => { el.classList.remove('dragging'); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up) }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }
  const step = (d: number) => onChange(clamp(value + (edge === 'side' ? d : -d)))
  return (
    <div className={`resizer ${edge}-edge`} role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
      tabIndex={0} onPointerDown={down} onDoubleClick={onReset}
      onKeyDown={(e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); step(-16) } if (e.key === 'ArrowRight') { e.preventDefault(); step(16) } }} />
  )
}

// Past chats with this bot. Opening one makes it the current chat again (new messages go there).
function ChatHistory({ botId, disabled, onOpened }: { botId: string; disabled: boolean; onOpened: () => void }) {
  const [open, setOpen] = useState(false)
  const [chats, setChats] = useState<Chat[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    setChats(null); setErr(null)
    getChats(botId).then(setChats).catch((e: Error) => setErr(e.message))
    const close = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false) }
    addEventListener('pointerdown', close); addEventListener('keydown', close)
    return () => { removeEventListener('pointerdown', close); removeEventListener('keydown', close) }
  }, [open, botId])
  async function pick(c: Chat) {
    if (c.current) return setOpen(false)
    try { await openChat(botId, c.id); setOpen(false); onOpened() } catch (e) { setErr((e as Error).message) }
  }
  return (
    <div className="history" ref={box}>
      <button className="icon-btn head-btn" aria-label="Chat history" title="Chat history" aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)}><History size={17} /></button>
      {open && (
        <div className="history-menu" role="menu" aria-label="Chats">
          {err && <p className="error small">{err}</p>}
          {!chats && !err && <p className="muted small">Loading…</p>}
          {chats?.length === 0 && <p className="muted small">No chats yet.</p>}
          {chats?.map((c) => (
            <button key={c.id} role="menuitem" className={`history-item${c.current ? ' on' : ''}`} onClick={() => pick(c)}>
              <span className="history-title">{c.title || 'Untitled chat'}</span>
              <small>{c.current ? 'Current' : new Date(c.updatedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
