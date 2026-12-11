import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { createRoutine, deleteRoutine, getRoutines, runRoutine, updateRoutine, type Routine, type RoutineInput, type Trigger } from './api'

type When = 'daily' | 'weekdays' | 'weekly' | 'custom'
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

// The schedule picker's choice as a 5-field cron.
export function toCron(when: When, time: string, day: number, custom: string) {
  if (when === 'custom') return custom.trim()
  const [h = '8', m = '0'] = time.split(':')
  return `${Number(m)} ${Number(h)} * * ${when === 'daily' ? '*' : when === 'weekdays' ? '1-5' : day}`
}

// Plain words for a routine's trigger.
function describe(r: Routine) {
  if (r.trigger === 'email') return `New email matching ${r.query}`
  if (r.trigger === 'meeting') return `${r.minutesBefore} min before each meeting`
  const m = /^(\d+) (\d+) \* \* (\*|1-5|[0-6])$/.exec(r.cron)
  if (!m) return `Cron ${r.cron} (${r.timeZone})`
  const t = `${m[2]!.padStart(2, '0')}:${m[1]!.padStart(2, '0')}`
  return `${m[3] === '*' ? 'Every day' : m[3] === '1-5' ? 'Weekdays' : `Every ${DAYS[Number(m[3])]}`} at ${t} (${r.timeZone})`
}

type Draft = { name: string; instruction: string; trigger: Trigger; when: When; time: string; day: number; custom: string; query: string; minutesBefore: number }
const blank: Draft = { name: '', instruction: '', trigger: 'schedule', when: 'daily', time: '08:00', day: 1, custom: '0 8 * * *', query: '', minutesBefore: 15 }

// Routines section of the bot editor: work the bot does on a schedule, on new email, or before meetings.
export function Routines({ botId, connectors }: { botId: string; connectors: string[] }) {
  const [list, setList] = useState<Routine[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const load = () => getRoutines(botId).then(setList).catch((e: Error) => setErr(e.message))
  useEffect(() => { load() }, [botId])

  async function act(f: () => Promise<unknown>, done?: string) {
    setErr(null); setNote(null)
    try { await f(); await load(); if (done) setNote(done) } catch (e) { setErr((e as Error).message) }
  }

  async function save() {
    if (!draft) return
    const body: RoutineInput = {
      name: draft.name, instruction: draft.instruction, trigger: draft.trigger, enabled: true, timeZone: zone(),
      cron: draft.trigger === 'schedule' ? toCron(draft.when, draft.time, draft.day, draft.custom) : '',
      query: draft.trigger === 'email' ? draft.query : '', minutesBefore: draft.minutesBefore,
    }
    await act(async () => { await createRoutine(botId, body); setDraft(null) })
  }

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => d && { ...d, [k]: v })
  const needs = draft && draft.trigger !== 'schedule' && !connectors.includes(draft.trigger === 'email' ? 'gmail' : 'calendar')

  return (
    <section className="ed-group">
      <h3 id="ed-routines">Routines</h3>
      {list.length === 0 && !draft && <p className="ed-row muted small">Nothing runs on its own yet. A routine does a task on a schedule, when an email arrives, or before a meeting.</p>}
      {list.map((r) => (
        <div key={r.id} className="ed-row ed-skill">
          <span className="ed-skill-text">
            <b>{r.name}</b>
            <small>{describe(r)}</small>
            {r.lastStatus && <small>Last: {r.lastStatus}{r.lastRunAt && ` · ${new Date(r.lastRunAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`}</small>}
          </span>
          <button type="button" className="btn ghost" onClick={() => act(() => runRoutine(r.id), `Started ${r.name}. It shows in chat history as Routine: ${r.name}.`)}>Run now</button>
          <button type="button" className="btn ghost" onClick={() => act(() => deleteRoutine(r.id), `Deleted ${r.name}.`)}>Delete</button>
          <label className={`switch${r.enabled ? ' on' : ''}`} title={r.enabled ? 'On' : 'Off'}>
            <input type="checkbox" aria-label={`${r.name} on`} checked={r.enabled} onChange={() => act(() => updateRoutine(r.id, { enabled: !r.enabled }))} />
          </label>
        </div>
      ))}
      {draft ? (
        <div className="ed-row ed-draft">
          <label>Name<input autoFocus value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder="Weather brief" /></label>
          <label>What to do
            <textarea rows={3} value={draft.instruction} onChange={(e) => set('instruction', e.target.value)} placeholder="Tell me today's weather in Pune and if I need an umbrella." />
          </label>
          <label>When
            <select value={draft.trigger} onChange={(e) => set('trigger', e.target.value as Trigger)}>
              <option value="schedule">On a schedule</option>
              <option value="email">When a new email matches a search</option>
              <option value="meeting">Before each meeting</option>
            </select>
          </label>
          {draft.trigger === 'schedule' && (
            <div className="ed-2">
              <label>Repeat
                <select value={draft.when} onChange={(e) => set('when', e.target.value as When)}>
                  <option value="daily">Every day</option><option value="weekdays">Weekdays</option><option value="weekly">Weekly</option><option value="custom">Custom (cron)</option>
                </select>
              </label>
              {draft.when === 'custom'
                ? <label>Cron<input value={draft.custom} onChange={(e) => set('custom', e.target.value)} placeholder="0 8 * * *" /></label>
                : <label>Time<input type="time" value={draft.time} onChange={(e) => set('time', e.target.value)} /></label>}
              {draft.when === 'weekly' && (
                <label>Day<select value={draft.day} onChange={(e) => set('day', Number(e.target.value))}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label>
              )}
            </div>
          )}
          {draft.trigger === 'email' && <label>Gmail search<input value={draft.query} onChange={(e) => set('query', e.target.value)} placeholder="from:landlord@example.com" /><small>Checked every 5 minutes. Mail already in your inbox does not count.</small></label>}
          {draft.trigger === 'meeting' && <label>Minutes before<input type="number" min={1} max={55} value={draft.minutesBefore} onChange={(e) => set('minutesBefore', Number(e.target.value))} /></label>}
          {needs && <p className="error small">Switch on {draft.trigger === 'email' ? 'Gmail' : 'Calendar'} for this bot and save first.</p>}
          <small className="muted">Time zone: {zone()}. Risky steps still wait for your OK on your phone or here.</small>
          <div className="ed-acts">
            <button type="button" className="btn primary" onClick={save} disabled={!draft.name.trim() || !draft.instruction.trim()}>Save routine</button>
            <button type="button" className="btn ghost" onClick={() => { setDraft(null); setErr(null) }}>Cancel</button>
          </div>
        </div>
      ) : (
        <button type="button" className="ed-row ed-add" onClick={() => setDraft(blank)}><span className="ed-add-icon"><Plus size={16} /></span>New routine</button>
      )}
      {err && <p className="error" role="alert">{err}</p>}
      {note && <p className="muted small" role="status">{note}</p>}
    </section>
  )
}
