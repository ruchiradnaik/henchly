import { useEffect, useState } from 'react'
import { getRegistry, installSkill, previewSkill, type RegistrySkill, type SkillInfo, type SkillPreview } from './api'

// Browse the skill registry or paste a link, read the whole skill, then install it.
export function SkillStore({ onInstalled, onClose }: { onInstalled: (s: SkillInfo) => void; onClose: () => void }) {
  const [list, setList] = useState<RegistrySkill[] | null>(null)
  const [listErr, setListErr] = useState<string | null>(null)
  const [link, setLink] = useState('')
  const [preview, setPreview] = useState<SkillPreview | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { getRegistry().then(setList).catch((e: Error) => setListErr(e.message)) }, [])

  async function open(url: string) {
    setBusy(true); setErr(null)
    try { setPreview(await previewSkill(url)) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  async function install() {
    if (!preview) return
    setBusy(true); setErr(null)
    try { onInstalled(await installSkill(preview.source, preview.exists)); onClose() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  if (preview) return (
    <div className="ed-row ed-draft">
      <b>{preview.name}</b>
      <small className="muted">{preview.description}</small>
      <small className="muted">From {preview.source}</small>
      <pre className="skill-body">{preview.body}</pre>
      <small className="muted">Read the steps: your bot will follow them. It still asks you before anything that sends, books, buys or deletes.</small>
      {err && <p className="error" role="alert">{err}</p>}
      <div className="ed-acts">
        <button type="button" className="btn primary" disabled={busy} onClick={install}>{preview.exists ? 'Update skill' : 'Install skill'}</button>
        <button type="button" className="btn ghost" onClick={() => { setPreview(null); setErr(null) }}>Back</button>
      </div>
    </div>
  )

  return (
    <div className="ed-row ed-draft">
      <label>Install from a link
        <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://github.com/owner/repo/tree/main/skills/name"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (link.trim()) open(link) } }} />
      </label>
      {listErr && <small className="muted">{listErr}</small>}
      {!list && !listErr && <small className="muted">Loading the registry…</small>}
      {list?.map((s) => (
        <button key={s.url} type="button" className="ed-skill skill-pick" disabled={busy} onClick={() => open(s.url)}>
          <span className="ed-skill-text"><b>{s.name}{s.installed && <small className="muted"> · installed</small>}</b><small>{s.description}</small></span>
        </button>
      ))}
      {err && <p className="error" role="alert">{err}</p>}
      <div className="ed-acts">
        <button type="button" className="btn primary" disabled={busy || !link.trim()} onClick={() => open(link)}>Open link</button>
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      </div>
    </div>
  )
}
