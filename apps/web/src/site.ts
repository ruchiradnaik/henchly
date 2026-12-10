import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './theme'
import './base.css'
import './site.css'
import { avatarSVG, type Kind } from './avatar'
import { currentTheme, toggleTheme } from './theme'

const SUN = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
const MOON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"/></svg>'
const toggle = document.getElementById('theme-toggle')
const paint = () => {
  if (!toggle) return
  const next = currentTheme() === 'dark' ? 'light' : 'dark'
  toggle.innerHTML = next === 'light' ? SUN : MOON
  toggle.setAttribute('aria-label', `Switch to ${next} mode`)
  toggle.title = `Switch to ${next} mode`
}
paint()
toggle?.addEventListener('click', () => { toggleTheme(); paint() })

// Draw the cast into every [data-av] slot.
document.querySelectorAll<HTMLElement>('[data-av]').forEach((el, i) => {
  el.innerHTML = avatarSVG(el.dataset.av as Kind)
  el.setAttribute('aria-hidden', 'true')
  el.style.setProperty('--blink', `${(i * 0.9) % 5}s`)
})

for (const btn of document.querySelectorAll<HTMLButtonElement>('button.copy')) {
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(btn.dataset.copy ?? '')
      btn.textContent = 'Copied'
    } catch {
      btn.textContent = 'Select and copy'
    }
    setTimeout(() => (btn.textContent = 'Copy'), 1800)
  })
}

const replies = {
  approved: 'Booked. Calendar event added and invites sent to Sam, Priya and Leo. (Sample: nothing was booked.)',
  denied: 'Stopped. Nothing was booked. Want me to look for another place?',
}

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-decide]')) {
  btn.addEventListener('click', () => {
    const decision = btn.dataset.decide as keyof typeof replies
    const pill = document.getElementById('f-pill')!
    pill.textContent = decision === 'approved' ? 'Approved' : 'Denied'
    pill.className = `state ${decision === 'approved' ? 'done' : ''}`
    document.getElementById('f-card')!.classList.add('settled')
    document.getElementById('f-actions')!.remove()
    document.getElementById('f-av')!.dataset.state = 'idle'
    document.getElementById('f-reply-text')!.textContent = replies[decision]
    const reply = document.getElementById('f-reply')!
    reply.hidden = false
    reply.focus()
  })
}

// On GitHub Pages there is no API behind /app/, so the demo button points at the code instead.
if (import.meta.env.BASE_URL !== '/') {
  const demo = document.getElementById('demo-link') as HTMLAnchorElement | null
  if (demo) { demo.href = 'https://github.com/ruchiradnaik/henchly'; demo.textContent = 'View the code' }
}
