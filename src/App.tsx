import logo from './logo.svg'
import { openNotifications, releasePush } from './lib/push'
import { Suspense, lazy, useEffect, useState } from 'react'
import { GoogleAuthBar } from './components/GoogleAuthBar'
import { ActionsMenu } from './components/ActionsMenu'
import { HeaderTimer } from './components/HeaderTimer'
import { leaveLocalOnly } from './components/AuthGate'
import { getSupabase } from './lib/supabase'
import { GlobalSettings } from './components/GlobalSettings'
import { AuthDiagnostics } from './components/AuthDiagnostics'
// The planner (and its Supabase / Microsoft sign-in code) loads on first use.
const PlannerApp = lazy(() => import('./planner/PlannerApp').then((m) => ({ default: m.PlannerApp })))

/**
 * The app shell: header (Google, Actions) and the planner. The old Dashboards
 * tab (Weekly Briefing homepage and tile dashboards) was retired; it is kept
 * on the `old-email-triager` branch.
 */
export default function App() {
  const [showGlobalSettings, setShowGlobalSettings] = useState(false)
  const [account, setAccount] = useState<string | null>(null)
  useEffect(() => {
    const c = getSupabase()
    if (!c) return
    void c.auth.getSession().then(({ data }) => setAccount(data.session?.user.email ?? null))
    const { data: sub } = c.auth.onAuthStateChange((_e, s) => setAccount(s?.user.email ?? null))
    return () => sub.subscription.unsubscribe()
  }, [])
  const [showDiagnostics, setShowDiagnostics] = useState(false)
  // Why Google sign-in last failed — a sentence, so it gets its own row.
  const [authProblem, setAuthProblem] = useState('')

  useEffect(() => {
    // The old two-mode switch remembered its tab; nothing reads it now.
    localStorage.removeItem('nexus.mode')
    // A tapped reminder, while the app is open behind it (see sw.js).
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'nexus:open-notifications') openNotifications()
    }
    navigator.serviceWorker?.addEventListener('message', onMessage)
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage)
  }, [])

  return (
    <div className="app">
      <header className="app__header">
        {/* Phones: opens the planner's slide-in menu, which lives in PlannerApp. */}
        <button className="menubtn" onClick={() => window.dispatchEvent(new CustomEvent('nexus:planner-menu'))} aria-label="Menu">
          ☰
        </button>
        <div className="brand">
          <img className="brand__mark" src={logo} alt="" />
          <span className="brand__name">Nexus</span>
        </div>
        <div className="grow" />
        <div className="app__meta">
          <HeaderTimer />
          <GoogleAuthBar onProblem={setAuthProblem} />
          <ActionsMenu
            onSettings={() => setShowGlobalSettings(true)}
            onDiagnostics={() => setShowDiagnostics(true)}
            account={account}
            onSignOut={() => {
              if (confirm('Sign out of Nexus on this device? Your data stays here and in your account.')) void releasePush().then(() => getSupabase()?.auth.signOut())
            }}
            onSignIn={() => {
              leaveLocalOnly()
              location.reload()
            }}
            onPlannerExchange={() => {
              localStorage.setItem('nexus.planner.view', JSON.stringify({ name: 'exchange' }))
              window.dispatchEvent(new CustomEvent('nexus:planner-go', { detail: { name: 'exchange' } }))
            }}
          />
        </div>
      </header>

      {authProblem && (
        <div className="authproblem" role="status">
          <span className="authproblem__icon" aria-hidden="true">
            ⚠️
          </span>
          <span className="authproblem__text">{authProblem}</span>
          <button className="btn btn--sm" onClick={() => setShowDiagnostics(true)}>
            Diagnostics
          </button>
          <button className="btn btn--sm" onClick={() => setAuthProblem('')}>
            Dismiss
          </button>
        </div>
      )}

      <Suspense fallback={<main className="app__main">Loading planner…</main>}>
        <PlannerApp />
      </Suspense>

      {showGlobalSettings && <GlobalSettings onClose={() => setShowGlobalSettings(false)} />}

      {showDiagnostics && <AuthDiagnostics onClose={() => setShowDiagnostics(false)} />}
    </div>
  )
}
