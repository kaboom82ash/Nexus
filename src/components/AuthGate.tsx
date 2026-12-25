import logo from '../logo.svg'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { getSupabase, signInWithEmail, signInWithGoogle } from '../lib/supabase'
import { isNative } from '../lib/native'
import { resetPrefsMeta, syncPrefs } from '../lib/prefsSync'
import { PasscodeGate } from './PasscodeGate'

/**
 * Sign in to Nexus with your Google account.
 *
 * Signing in (through Supabase) is what unlocks the app, and the same session
 * syncs the planner and this device's setup to your account, so any browser
 * or installed copy you sign in to opens with your projects, dashboards and
 * settings. The session renews itself, so you stay signed in.
 *
 * Offline: a device that has signed in before opens straight away with what
 * it holds locally, and syncs once it is back online.
 *
 * "Use on this device only" keeps the old passcode lock, with no account.
 */

const LAST_USER = 'nexus.auth.lastUser'
const LOCAL_ONLY = 'nexus.auth.localOnly'

const read = (k: string) => {
  try {
    return localStorage.getItem(k) ?? ''
  } catch {
    return ''
  }
}
const write = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k)
    else localStorage.setItem(k, v)
  } catch {
    /* ignore */
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))])
}

type State = 'loading' | 'in' | 'offline' | 'out' | 'local'

export function AuthGate({ children }: { children: ReactNode }) {
  const client = getSupabase()
  const [state, setState] = useState<State>(() =>
    !client || read(LOCAL_ONLY) === '1' ? 'local' : 'loading',
  )
  const [email, setEmail] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [updated, setUpdated] = useState(false)
  const userRef = useRef<string | null>(null)

  // Decide on load, then follow sign-in / sign-out.
  useEffect(() => {
    if (!client || state === 'local') return
    let alive = true
    const enter = async (s: Session) => {
      if (read(LAST_USER) && read(LAST_USER) !== s.user.id) resetPrefsMeta()
      userRef.current = s.user.id
      write(LAST_USER, s.user.id)
      // Bring this device's setup up to date before the app reads it.
      await withTimeout(syncPrefs(client, s.user.id).catch(() => []), 5000)
      if (alive) setState('in')
    }
    void (async () => {
      const { data } = await withTimeout(client.auth.getSession(), 8000).then(
        (r) => r ?? { data: { session: null } },
        () => ({ data: { session: null } }),
      )
      if (!alive) return
      if (data.session) await enter(data.session)
      else if (!navigator.onLine && read(LAST_USER)) setState('offline')
      else setState('out')
    })()
    const { data: sub } = client.auth.onAuthStateChange((event, s) => {
      if (event === 'SIGNED_OUT') {
        userRef.current = null
        setState('out')
      } else if (event === 'SIGNED_IN' && s && s.user.id !== userRef.current) {
        void enter(s)
      }
    })
    return () => {
      alive = false
      sub.subscription.unsubscribe()
    }
  }, [client]) // eslint-disable-line react-hooks/exhaustive-deps

  // While in: upload setup changes as they happen, and fetch other devices'.
  useEffect(() => {
    if (!client || state !== 'in') return
    const run = () => {
      const uid = userRef.current
      if (!uid || !navigator.onLine) return
      syncPrefs(client, uid)
        .then((keys) => {
          if (keys.length) setUpdated(true)
        })
        .catch(() => {})
    }
    const t = setInterval(run, 30_000)
    const onVis = () => run()
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('online', run)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('online', run)
    }
  }, [client, state])

  // Back online after opening offline: check the session properly.
  useEffect(() => {
    if (state !== 'offline' || !client) return
    const back = async () => {
      const { data } = await client.auth.getSession()
      if (data.session) {
        userRef.current = data.session.user.id
        setState('in')
      } else setState('out')
    }
    window.addEventListener('online', back)
    return () => window.removeEventListener('online', back)
  }, [state, client])

  if (state === 'local') return <PasscodeGate>{children}</PasscodeGate>
  if (state === 'in' || state === 'offline')
    return (
      <>
        {state === 'offline' && (
          <div className="gatebar" role="status">
            📴 Offline — working from this device. Changes sync when you are back online.
          </div>
        )}
        {updated && (
          <div className="gatebar" role="status">
            🔄 Your setup changed on another device.{' '}
            <button className="gatebar__btn" onClick={() => location.reload()}>
              Reload to see it
            </button>
            <button className="gatebar__x" aria-label="Dismiss" onClick={() => setUpdated(false)}>
              ✕
            </button>
          </div>
        )}
        {children}
      </>
    )
  if (state === 'loading')
    return (
      <div className="gate">
        <div className="gate__card gate__card--loading">
          <div className="gate__brand">
            <img className="brand__mark" src={logo} alt="" />
            <span className="brand__name">Nexus</span>
          </div>
          <p className="gate__sub">Signing you in…</p>
        </div>
      </div>
    )

  const run = (fn: () => Promise<void>, done = '') => {
    setBusy(true)
    setMsg('')
    fn()
      .then(() => done && setMsg(done))
      .catch((e) => setMsg(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }

  return (
    <div className="gate">
      <div className="gate__card">
        <div className="gate__brand">
          <img className="brand__mark" src={logo} alt="" />
          <span className="brand__name">Nexus</span>
        </div>
        <h1 className="gate__title">Sign in to Nexus</h1>
        <p className="gate__sub">
          Your projects, dashboards and settings follow your account to every device, and stay on each one for offline use.
        </p>
        <button className="btn gate__google" disabled={busy} onClick={() => run(() => signInWithGoogle())}>
          <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
            <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
            <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
            <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
            <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
          </svg>
          Continue with Google
        </button>
        {/* An emailed link would open Safari, not the app. */}
        {!isNative && (
          <>
            <div className="gate__or">or</div>
            <form
              className="gate__email"
              onSubmit={(e) => {
                e.preventDefault()
                if (email.trim()) run(() => signInWithEmail(email.trim()), 'Check your inbox for the sign-in link.')
              }}
            >
              <input
                className="gate__input"
                type="email"
                autoComplete="email"
                placeholder="Email me a sign-in link"
                aria-label="Email address"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <button className="btn" type="submit" disabled={busy || !email.trim()}>
                Send
              </button>
            </form>
          </>
        )}
        {msg && <p className="gate__error" role="status">{msg}</p>}
        <button
          type="button"
          className="gate__reset"
          onClick={() => {
            write(LOCAL_ONLY, '1')
            setState('local')
          }}
        >
          Use on this device only, without an account
        </button>
      </div>
    </div>
  )
}

/** Leave "this device only" mode and show the sign-in screen next time. */
export function leaveLocalOnly(): void {
  write(LOCAL_ONLY, null)
}
