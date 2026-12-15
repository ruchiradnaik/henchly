import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Plus, Search, X } from 'lucide-react'
import { removeSkill, skillFile, type SkillInfo, connectGoogleTicket, removeSpeechKey, saveSpeechKey, createBot, createSkill, disconnectGoogle, forget, getConnections, getMemory, getSkills, testKey, updateBot, deleteBot, type Bot, type BotInput, type Provider } from './api'
import { avatarSVG, kindOf, KINDS } from './avatar'
import { Routines } from './Routines'
import { AgentSignIn, ComposioApps } from './Integrations'
import { SkillStore } from './SkillStore'

const PROVIDERS: { id: Provider; label: string; model: string }[] = [
  { id: 'anthropic', label: 'Anthropic', model: 'claude-sonnet-5-5' },
  { id: 'openai', label: 'OpenAI', model: 'gpt-5' },
  { id: 'google', label: 'Google', model: 'gemini-2.5-flash' },
  { id: 'xai', label: 'xAI', model: '' },
  { id: 'openrouter', label: 'OpenRouter', model: '' },
  { id: 'ollama', label: 'Ollama (local, no key)', model: 'qwen3' },
  { id: 'claude-code', label: 'Claude Code (your account)', model: 'sonnet' },
  { id: 'codex', label: 'Codex (your account)', model: 'default' },
]
const CLI = ['claude-code', 'codex']
const SPEECH_LABEL: Record<string, string> = { openai: 'OpenAI', google: 'Google', xai: 'xAI' }

type Draft = { name: string; description: string; instructions: string }

// Create or edit a bot. The API key field is write-only: blank keeps the saved key.
export function BotEditor({ bot, onClose, onSaved, onDeleted }: { bot: Bot | null; onClose: () => void; onSaved: (b: Bot) => void; onDeleted: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [f, setF] = useState<BotInput>(() => bot
    ? { name: bot.name, job: bot.job, provider: bot.provider, model: bot.model, baseUrl: bot.baseUrl, skills: bot.skills, connectors: bot.connectors, folders: bot.folders, isMain: bot.isMain }
    : { name: '', job: '', provider: 'anthropic', model: PROVIDERS[0].model, baseUrl: null, skills: [], connectors: [], folders: [], isMain: false })
  const [apiKey, setApiKey] = useState('')
  const [skills, setSkills] = useState<SkillInfo[]>([])
  const [store, setStore] = useState(false)
  const [skillMsg, setSkillMsg] = useState<string | null>(null)
  const [google, setGoogle] = useState<{ available: boolean; connected: boolean } | null>(null)
  const [composioSlugs, setComposioSlugs] = useState<string[]>([])
  const [desktop, setDesktop] = useState(false)
  const [speech, setSpeech] = useState<string | null>(null)
  const [folderNew, setFolderNew] = useState('')
  const [speechNew, setSpeechNew] = useState({ provider: 'openai', key: '' })
  const [facts, setFacts] = useState<{ id: number; fact: string }[]>([])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [draftErr, setDraftErr] = useState<string | null>(null)

  useEffect(() => {
    ref.current?.showModal()
    getSkills().then(setSkills).catch(() => {})
    const loadConnections = () => getConnections().then((c) => { setGoogle(c.google); setSpeech(c.speech); setDesktop(c.desktop) }).catch(() => {})
    loadConnections()
    window.addEventListener('focus', loadConnections) // back from the browser after connecting Google
    if (bot) getMemory(bot.id).then(setFacts).catch(() => {})
    return () => window.removeEventListener('focus', loadConnections)
  }, [bot])

  const set = <K extends keyof BotInput>(k: K, v: BotInput[K]) => setF((o) => ({ ...o, [k]: v }))
  const toggleSkill = (name: string) =>
    set('skills', f.skills.includes(name) ? f.skills.filter((x) => x !== name) : [...f.skills, name])

  const addFolder = () => { const p = folderNew.trim(); if (p && !f.folders.includes(p)) set('folders', [...f.folders, p]); setFolderNew('') }

  const toggleConnector = (name: string) =>
    set('connectors', f.connectors.includes(name) ? f.connectors.filter((x) => x !== name) : [...f.connectors, name])

  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setMsg(null)
    try {
      const body = { ...f, ...(apiKey.trim() && { apiKey: apiKey.trim() }) }
      const saved = bot ? await updateBot(bot.id, body) : await createBot(body)
      setApiKey('')
      onSaved(saved)
      if (!bot) onClose()
      else setMsg({ ok: true, text: 'Saved.' })
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message })
    } finally { setBusy(false) }
  }

  const [confirmDelete, setConfirmDelete] = useState(false)
  async function remove() {
    if (!bot) return
    setBusy(true); setMsg(null)
    try {
      await deleteBot(bot.id)
      onDeleted()
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message }); setConfirmDelete(false)
    } finally { setBusy(false) }
  }

  async function test() {
    if (!bot) return
    setBusy(true); setMsg({ ok: true, text: 'Testing…' })
    try { const r = await testKey(bot.id); setMsg({ ok: r.ok, text: r.ok ? `Key works. ${r.message}` : r.message }) }
    catch (err) { setMsg({ ok: false, text: (err as Error).message }) }
    finally { setBusy(false) }
  }

  function installed(s: SkillInfo) {
    setSkills((list) => [...list.filter((x) => x.name !== s.name), s].sort((a, b) => a.name.localeCompare(b.name)))
    if (!f.skills.includes(s.name)) set('skills', [...f.skills, s.name])
    setSkillMsg(`Installed ${s.name} and switched it on. Save to keep it on for this bot.`)
  }
  async function share(name: string) {
    try { await navigator.clipboard.writeText(await skillFile(name)); setSkillMsg(`Copied ${name}'s SKILL.md. Put it in a folder in a public GitHub repo and share the folder link; anyone can install it from that link.`) }
    catch (e) { setSkillMsg((e as Error).message) }
  }
  async function uninstall(name: string) {
    try { await removeSkill(name); setSkills((l) => l.filter((x) => x.name !== name)); set('skills', f.skills.filter((x) => x !== name)); setSkillMsg(`Removed ${name}.`) }
    catch (e) { setSkillMsg((e as Error).message) }
  }

  async function addSkill() {
    if (!draft) return
    setDraftErr(null)
    try {
      const s = await createSkill(draft)
      setSkills((list) => [...list, s].sort((a, b) => a.name.localeCompare(b.name)))
      set('skills', [...f.skills, s.name])
      setDraft(null)
    } catch (err) { setDraftErr((err as Error).message) }
  }

  // Same character the sidebar will show: by name for the known cast, else by id (or the typed name for a new bot).
  const nameKey = f.name.trim().toLowerCase()
  const kind = kindOf(KINDS[nameKey] ? nameKey : bot?.id ?? (f.name.trim() || 'primary'))
  const isOllama = f.provider === 'ollama'
  const isCli = CLI.includes(f.provider)
  // Built-in Gmail and Calendar, hidden when Composio has the same app; still shown while this bot uses one, so it can be switched off.
  const builtIn = [{ id: 'gmail', app: 'gmail', label: 'Gmail', note: 'Read mail and write drafts. Sending waits for your OK.' },
    { id: 'calendar', app: 'googlecalendar', label: 'Calendar', note: 'Read events and find free time. Changes wait for your OK.' }]
    .filter((x) => !composioSlugs.includes(x.app) || f.connectors.includes(x.id))

  return (
    <dialog ref={ref} className="editor" onClose={onClose} aria-labelledby="editor-title">
      <form onSubmit={save}>
        <header className="ed-top">
          <h2 id="editor-title">{bot ? `${bot.name} settings` : 'New bot'}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => ref.current?.close()}><X size={18} /></button>
        </header>

        <div className="ed-hero">
          <span className="av" data-state={f.name.trim() ? 'idle' : 'working'} style={{ '--s': '76px' } as React.CSSProperties} dangerouslySetInnerHTML={{ __html: avatarSVG(kind) }} />
          <input className="ed-name" aria-label="Name" required value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="Name your bot" />
          <input className="ed-job" aria-label="Job" value={f.job} onChange={(e) => set('job', e.target.value)} placeholder="What does it do? e.g. Bookings, orders, comparisons" />
        </div>

        <section className="ed-group">
          <h3 id="ed-model">Model</h3>
          <div className="ed-row ed-2">
            <label>Provider
              <select value={f.provider} onChange={(e) => {
                const p = PROVIDERS.find((x) => x.id === e.target.value)!
                setF((o) => ({ ...o, provider: p.id, model: o.model && bot ? o.model : p.model }))
              }}>
                {PROVIDERS.filter((p) => desktop || !CLI.includes(p.id) || p.id === f.provider).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
            <label>Model<input required pattern="\s*\S+\s*" title="A model id like claude-sonnet-5-5 or opus, not a display name like Opus 5.5" value={f.model} onChange={(e) => set('model', e.target.value)} placeholder="model id" /></label>
          </div>
          <div className="ed-row">
            {isCli
              ? <small>Runs {f.provider === 'codex' ? 'Codex' : 'Claude Code'} on this computer with your own account. Its own tools are off: it only plans, and Henchly's tools and approvals do the work. Model "default" uses the CLI's default.</small>
              : isOllama
              ? <label>Ollama URL<input value={f.baseUrl ?? ''} onChange={(e) => set('baseUrl', e.target.value || null)} placeholder="http://localhost:11434/api" /></label>
              : <label>API key
                  <input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)}
                    placeholder={bot?.hasKey ? 'Saved. Leave blank to keep it.' : 'Paste your key'} required={!bot?.hasKey} />
                  <small>Encrypted on the server. Never shown again or sent to the model.</small>
                </label>}
          </div>
        </section>

        {isCli && <section className="ed-group"><h3 id="ed-signin">Account</h3><AgentSignIn engine={f.provider as 'claude-code' | 'codex'} /></section>}

        <section className="ed-group">
          <h3 id="ed-skills">Skills</h3>
          {skills.map((s) => {
            const on = f.skills.includes(s.name)
            return (
              <label key={s.name} className="ed-row ed-skill">
                <span className="ed-skill-text"><b>{s.name}</b><small>{s.description}</small></span>
                <button type="button" className="btn ghost small" onClick={(e) => { e.preventDefault(); share(s.name) }}>Share</button>
                {s.source && <button type="button" className="btn ghost small" title={`Installed from ${s.source}`} onClick={(e) => { e.preventDefault(); uninstall(s.name) }}>Remove</button>}
                <span className={`switch${on ? ' on' : ''}`}>
                  <input type="checkbox" checked={on} onChange={() => toggleSkill(s.name)} />
                </span>
              </label>
            )
          })}
          {skillMsg && <p className="ed-row muted small" role="status">{skillMsg}</p>}
          {store ? <SkillStore onInstalled={installed} onClose={() => setStore(false)} />
            : <button type="button" className="ed-row ed-add" onClick={() => { setStore(true); setDraft(null) }}>
                <span className="ed-add-icon"><Search size={16} /></span>Browse skills
              </button>}
          {draft ? (
            <div className="ed-row ed-draft" onKeyDown={(e) => { if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); addSkill() } }}>
              <label>Skill name<input autoFocus value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="gift-ideas" /></label>
              <label>What it does<input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="Suggest gifts that fit a person and a budget." /></label>
              <label>Steps for the bot
                <textarea rows={4} value={draft.instructions} onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
                  placeholder={'1. Ask who the gift is for and the budget.\n2. Find 3 to 5 ideas and compare prices.\n3. Ask before buying anything.'} />
                <small>Saved as skills/{draft.name.trim().toLowerCase() || 'name'}/SKILL.md and switched on for this bot.</small>
              </label>
              {draftErr && <p className="error" role="alert">{draftErr}</p>}
              <div className="ed-acts">
                <button type="button" className="btn primary" onClick={addSkill} disabled={!draft.name.trim() || !draft.description.trim() || !draft.instructions.trim()}>Save skill</button>
                <button type="button" className="btn ghost" onClick={() => { setDraft(null); setDraftErr(null) }}>Cancel</button>
              </div>
            </div>
          ) : (
            <button type="button" className="ed-row ed-add" onClick={() => setDraft({ name: '', description: '', instructions: '' })}>
              <span className="ed-add-icon"><Plus size={16} /></span>New custom skill
            </button>
          )}
        </section>

        {google?.available && (builtIn.length > 0 || google.connected) && (
          <section className="ed-group">
            <h3 id="ed-connectors">{builtIn.length ? 'Gmail and Calendar' : 'Google'}</h3>
            {google.connected ? (
              <>
                {builtIn.map((x) => {
                  const on = f.connectors.includes(x.id)
                  return (
                    <label key={x.id} className="ed-row ed-skill">
                      <span className="ed-skill-text"><b>{x.label}</b><small>{x.note}</small></span>
                      <span className={`switch${on ? ' on' : ''}`}><input type="checkbox" checked={on} onChange={() => toggleConnector(x.id)} /></span>
                    </label>
                  )
                })}
                <div className="ed-row ed-fact"><span className="muted small">{builtIn.length ? 'Google is connected for all your bots.' : 'Google is still connected, but Gmail and Calendar now come from Apps below.'}</span>
                  <button type="button" className="btn ghost" onClick={() => disconnectGoogle().then(() => { setGoogle({ ...google, connected: false }); set('connectors', f.connectors.filter((c) => c !== 'gmail' && c !== 'calendar')) })}>Disconnect</button>
                </div>
              </>
            ) : (
              <div className="ed-row ed-fact">
                <span className="muted small">{desktop
                  ? 'Connect your Google account to let bots use Gmail and Calendar. Google opens in your browser; come back here when it says connected.'
                  : 'Connect your Google account to let bots use Gmail and Calendar. Save your changes first: this leaves the page.'}</span>
                {desktop
                  ? <button type="button" className="btn ghost" onClick={() => connectGoogleTicket().then((t) => location.assign(t.url)).catch((e) => setMsg({ ok: false, text: (e as Error).message }))}>Connect Google</button>
                  : <a className="btn ghost" href="/api/connect/google">Connect Google</a>}
              </div>
            )}
          </section>
        )}

        <section className="ed-group">
          <h3 id="ed-speech">Voice notes</h3>
          {speech ? (
            <div className="ed-row ed-fact"><span className="muted small">Voice notes are turned into text with your {SPEECH_LABEL[speech] ?? speech} key, for all your bots.</span>
              <button type="button" className="btn ghost" onClick={() => removeSpeechKey().then(() => setSpeech(null)).catch((e) => setMsg({ ok: false, text: (e as Error).message }))}>Remove key</button>
            </div>
          ) : (
            <>
            <div className="ed-row"><span className="muted small">Add a speech key so voice notes work with every bot, including Claude, Claude Code and Codex bots.</span></div>
            <div className="ed-row ed-fact">
              <select aria-label="Speech provider" value={speechNew.provider} onChange={(e) => setSpeechNew({ ...speechNew, provider: e.target.value })}>
                {Object.entries(SPEECH_LABEL).map(([id, l]) => <option key={id} value={id}>{l}</option>)}
              </select>
              <input type="password" aria-label="Speech API key" placeholder="API key" style={{ flex: 1, minWidth: 0 }} autoComplete="off" value={speechNew.key} onChange={(e) => setSpeechNew({ ...speechNew, key: e.target.value })} />
              <button type="button" className="btn ghost" disabled={!speechNew.key.trim()}
                onClick={() => saveSpeechKey(speechNew.provider, speechNew.key.trim()).then(() => { setSpeech(speechNew.provider); setSpeechNew({ ...speechNew, key: '' }) }).catch((e) => setMsg({ ok: false, text: (e as Error).message }))}>Save key</button>
            </div>
            </>
          )}
        </section>

        <ComposioApps connectors={f.connectors} toggle={toggleConnector} onApps={setComposioSlugs} />

        {!desktop && (
          <section className="ed-group">
            <h3 id="ed-vault">1Password</h3>
            <label className="ed-row ed-skill">
              <span className="ed-skill-text"><b>Sign in with 1Password</b><small>The bot signs in to sites with the login saved for that site in your Henchly vault. It never sees the password. Needs OP_SERVICE_ACCOUNT_TOKEN in .env.</small></span>
              <span className={`switch${f.connectors.includes('vault') ? ' on' : ''}`}><input type="checkbox" checked={f.connectors.includes('vault')} onChange={() => toggleConnector('vault')} /></span>
            </label>
          </section>
        )}

        {desktop && (
          <section className="ed-group">
            <h3 id="ed-folders">Folders on this computer</h3>
            <p className="ed-row muted small">The bot can list, make, move and rename files only inside these folders. With your Desktop folder listed, it can also sort your desktop icons. Deleting moves to the Trash (Recycle Bin on Windows) and asks you first.</p>
            {f.folders.map((p) => (
              <div key={p} className="ed-row ed-fact"><span>{p}</span>
                <button type="button" className="btn ghost" onClick={() => set('folders', f.folders.filter((x) => x !== p))}>Remove</button>
              </div>
            ))}
            <div className="ed-row ed-fact">
              <input aria-label="Folder path" value={folderNew} onChange={(e) => setFolderNew(e.target.value)} placeholder="~/Desktop or C:\Users\you\Downloads"
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addFolder() } }} />
              <button type="button" className="btn ghost" disabled={!folderNew.trim()} onClick={addFolder}>Add</button>
            </div>
          </section>
        )}

        <section className="ed-group">
          <h3 id="ed-team">Team</h3>
          <label className="ed-row ed-skill">
            <span className="ed-skill-text"><b>Main bot</b><small>Messages from Telegram, Slack, Teams and email go here first. It can hand tasks to your other bots and give you one answer. Only one bot is the main bot.</small></span>
            <span className={`switch${f.isMain ? ' on' : ''}`}><input type="checkbox" checked={f.isMain} onChange={() => set('isMain', !f.isMain)} /></span>
          </label>
        </section>

        {bot && <Routines botId={bot.id} connectors={bot.connectors} />}

        {bot && (
          <section className="ed-group">
            <h3 id="ed-memory">What {bot.name} remembers</h3>
            {facts.length === 0 && <p className="ed-row muted small">Nothing yet.</p>}
            {facts.map((m) => (
              <div key={m.id} className="ed-row ed-fact"><span>{m.fact}</span>
                <button type="button" className="btn ghost" onClick={() => forget(bot.id, m.id).then(() => setFacts((x) => x.filter((y) => y.id !== m.id)))}>Forget</button>
              </div>
            ))}
          </section>
        )}

        {msg && <p className={msg.ok ? 'muted small' : 'error'} role="status">{msg.text}</p>}
        <footer className="ed-foot">
          {bot && (confirmDelete
            ? <span className="ed-delete" role="group" aria-label={`Delete ${bot.name}`}>
                <span className="small">Delete {bot.name}, its chats, memory and routines? This cannot be undone.</span>
                <button type="button" className="btn danger" disabled={busy} onClick={remove}>Delete</button>
                <button type="button" className="btn ghost" disabled={busy} onClick={() => setConfirmDelete(false)}>Cancel</button>
              </span>
            : <button type="button" className="btn ghost danger-text" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete bot</button>)}
          {bot && <button type="button" className="btn ghost" disabled={busy || (!bot.hasKey && !isOllama && !isCli)} onClick={test}>{isCli ? 'Test' : 'Test key'}</button>}
          <button className="btn primary" disabled={busy}>{bot ? 'Save' : 'Create bot'}</button>
        </footer>
      </form>
    </dialog>
  )
}
