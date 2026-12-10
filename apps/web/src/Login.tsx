import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { authClient } from './auth'

type Provider = 'google' | 'apple' | 'microsoft'

const LOGOS: Record<Provider, ReactNode> = {
  google: (
    <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  ),
  apple: (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor">
      <path d="M16.4 12.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.9 1.2 1.9 2.6 3.2 2.6 1.3-.1 1.8-.8 3.3-.8s2 .8 3.4.8c1.4 0 2.3-1.3 3.1-2.5 1-1.4 1.4-2.8 1.4-2.9-.1 0-2.7-1-2.7-4.1zM13.9 5c.7-.9 1.2-2 1.1-3.2-1 0-2.3.7-3 1.6-.7.8-1.2 2-1.1 3.1 1.1.1 2.3-.6 3-1.5z" />
    </svg>
  ),
  microsoft: (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path fill="#F25022" d="M2 2h9.5v9.5H2z" /><path fill="#7FBA00" d="M12.5 2H22v9.5h-9.5z" />
      <path fill="#00A4EF" d="M2 12.5h9.5V22H2z" /><path fill="#FFB900" d="M12.5 12.5H22V22h-9.5z" />
    </svg>
  ),
}
const LABEL: Record<Provider, string> = { google: 'Google', apple: 'Apple', microsoft: 'Microsoft' }
const ALL: Provider[] = ['google', 'microsoft', 'apple']
const ENV: Record<Provider, string> = { google: 'GOOGLE_', microsoft: 'MICROSOFT_', apple: 'APPLE_' }

function Login() {
  const [providers, setProviders] = useState<Provider[]>([])
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [error, setError] = useState(() => new URLSearchParams(location.search).get('error_description') ?? new URLSearchParams(location.search).get('error'))
  const [busy, setBusy] = useState(false)
  const [desktop, setDesktop] = useState(false)
  const [waiting, setWaiting] = useState<Provider | null>(null)

  useEffect(() => {
    fetch('/api/login-options').then((r) => r.json()).then((o) => { setProviders(o.providers ?? []); setDesktop(!!o.desktop) }).catch(() => setError('Could not reach the Henchly server.'))
  }, [])

  // Desktop app: sign-in runs in the system browser, then this window claims the session.
  useEffect(() => {
    if (!waiting) return
    const nonce = sessionStorage.getItem('henchly_nonce')
    const t0 = Date.now()
    const timer = setInterval(async () => {
      const r = await fetch(`/api/desktop/claim/${nonce}`, { method: 'POST' }).then((x) => x.json()).catch(() => ({ ready: false }))
      if (r.ready) { clearInterval(timer); location.reload() }
      else if (Date.now() - t0 > 10 * 60_000) { clearInterval(timer); setWaiting(null); setBusy(false); setError('Sign-in timed out. Try again.') }
    }, 1500)
    return () => clearInterval(timer)
  }, [waiting])

  async function social(provider: Provider) {
    setBusy(true); setError(null)
    if (desktop) {
      const r = await fetch('/api/desktop/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider }) }).then((x) => x.json()).catch(() => ({ error: 'Could not reach the Henchly server.' }))
      if (r.error) { setError(r.error); setBusy(false); return }
      sessionStorage.setItem('henchly_nonce', r.nonce)
      setWaiting(provider)
      location.assign(r.url) // the app opens this in the system browser
      return
    }
    const { error } = await authClient.signIn.social({ provider, callbackURL: '/app/', errorCallbackURL: '/app/' })
    if (error) { setError(error.message ?? 'Sign-in failed'); setBusy(false) }
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    const { error } = mode === 'in'
      ? await authClient.signIn.email({ email: form.email, password: form.password })
      : await authClient.signUp.email({ email: form.email, password: form.password, name: form.name || form.email.split('@')[0]! })
    if (error) setError(error.message ?? 'Sign-in failed')
    setBusy(false)
  }

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }))
  return (
    <main className="login">
      <div className="login-card">
        <img src="/mark.svg" alt="" width={40} height={40} />
        <h1>{mode === 'in' ? 'Sign in to Henchly' : 'Create the owner account'}</h1>
        <div className="login-providers">
          {ALL.map((p) => {
            const ready = providers.includes(p)
            return (
              <button key={p} type="button" className="btn ghost login-provider" disabled={busy || !ready} onClick={() => social(p)}
                aria-describedby={ready ? undefined : 'login-setup'}>
                {LOGOS[p]}<span>Continue with {LABEL[p]}</span>{!ready && <em>Not set up</em>}
              </button>
            )
          })}
          {waiting && (
            <p className="login-setup" role="status">
              Finish signing in with {LABEL[waiting]} in your browser. This window continues on its own.{' '}
              <button type="button" className="login-switch" onClick={() => { setWaiting(null); setBusy(false) }}>Cancel</button>
            </p>
          )}
          {ALL.some((p) => !providers.includes(p)) && (
            <p className="login-setup" id="login-setup">
              To turn on {ALL.filter((p) => !providers.includes(p)).map((p) => LABEL[p]).join(', ')}, add the{' '}
              {ALL.filter((p) => !providers.includes(p)).map((p) => <code key={p}>{ENV[p]}CLIENT_*</code>).reduce<React.ReactNode[]>((a, c, i) => (i ? [...a, ', ', c] : [c]), [])}{' '}
              keys to {desktop ? <><code>henchly.env</code> in Henchly's data folder and restart Henchly.</> : <><code>.env</code> (see <code>.env.example</code>) and restart the server.</>}
            </p>
          )}
        </div>
        <p className="login-or"><span>or</span></p>
        <form onSubmit={submit}>
          {mode === 'up' && <label>Name<input autoComplete="name" value={form.name} onChange={set('name')} /></label>}
          <label>Email<input type="email" required autoComplete="email" value={form.email} onChange={set('email')} /></label>
          <label>Password<input type="password" required minLength={10} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} value={form.password} onChange={set('password')} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary" disabled={busy}>{mode === 'in' ? 'Sign in' : 'Create account'}</button>
        </form>
        <button type="button" className="login-switch" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setError(null) }}>
          {mode === 'in' ? 'First time here? Create the owner account' : 'Already have an account? Sign in'}
        </button>
      </div>
    </main>
  )
}

// Shows the login screen until there is a session.
export function AuthGate({ children }: { children: ReactNode }) {
  const { data, isPending } = authClient.useSession()
  if (isPending) return null
  return data ? <>{children}</> : <Login />
}

export const signOut = () => authClient.signOut().then(() => location.assign('/app/'))
