import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { getWidgets, removeWidget, type Widget } from './api'

// The Board: widgets the bots keep up to date. tick changes when a bot changes a widget (see the events stream in App).
export function Board({ tick, onOpenBot }: { tick: number; onOpenBot: (botId: string) => void }) {
  const [list, setList] = useState<Widget[]>([])
  useEffect(() => { getWidgets().then(setList).catch(() => {}) }, [tick])
  if (!list.length) return null
  return (
    <section className="board" aria-label="Board">
      <h2 className="board-h">Board</h2>
      {list.map((w) => (
        <article key={`${w.botId}/${w.title}`} className="widget">
          <header>
            <button type="button" className="link widget-title" onClick={() => onOpenBot(w.botId)} title={`From ${w.bot}`}>{w.title}</button>
            <button type="button" className="icon-btn widget-x" aria-label={`Remove ${w.title}`}
              onClick={() => removeWidget(w.botId, w.title).then(() => setList((l) => l.filter((x) => x !== w))).catch(() => {})}><X size={14} /></button>
          </header>
          {w.value && <p className="widget-value">{w.value}</p>}
          {w.lines.length > 0 && <ul className="widget-lines">{w.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
          <small className="muted">{w.bot} · {new Date(w.updatedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</small>
        </article>
      ))}
    </section>
  )
}
