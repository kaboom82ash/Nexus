import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { AuthGate } from './components/AuthGate'
import { isNative } from './lib/native'
import { keepPushRegistered, openNotifications } from './lib/push'

const PlannerApp = lazy(() => import('./planner/PlannerApp').then((m) => ({ default: m.PlannerApp })))

// "?popout=calendar" opens one planner view on its own, for a second window beside the main one.
// Any menu screen can pop out; project, workstream and area also take "&id=".
const POPOUTS = ['home', 'today', 'now', 'week', 'master', 'calendar', 'routines', 'contacts', 'settings', 'timeline', 'exchange', 'notifications', 'triage', 'review', 'assistant', 'inbox', 'bookmarks', 'files', 'meetings', 'utilities', 'digest', 'aispend', 'project', 'workstream', 'area'] as const
const popoutParam = new URLSearchParams(location.search).get('popout')
const popout = POPOUTS.find((v) => v === popoutParam)
const popoutId = new URLSearchParams(location.search).get('id') ?? undefined

// Tapping a reminder when Nexus was closed opens it at "?open=notifications".
if (new URLSearchParams(location.search).get('open') === 'notifications') {
  openNotifications()
  history.replaceState(null, '', location.pathname + location.hash)
}
if (!popout) keepPushRegistered()

const rootEl = document.getElementById('root')
if (!rootEl) throw new Error('Root element #root not found')

// In the app, Google access comes from the server sign-in, so the dashboards
// need it even when the planner has not been opened.
if (isNative) {
  void import('./planner/googleServer').then(() => import('./planner/sync')).then((m) => m.startSync())
  void import('./planner/nativeReminders').then((m) => m.startNativeReminders())
}

createRoot(rootEl).render(
  <StrictMode>
    <AuthGate>
      {popout ? (
        // A pop-out has no Nexus bar, just a thin border; the planner adds its name and "Open in app".
        <div className="app app--popout">
          <Suspense fallback={<main className="app__main">Loading…</main>}>
            <PlannerApp popout={popout} popoutId={popoutId} />
          </Suspense>
        </div>
      ) : (
        <App />
      )}
    </AuthGate>
  </StrictMode>,
)

// Offline copy (public build only): `sw.js` keeps the app on this device so it
// opens without a connection. It fetches pages from the network first, so it
// cannot pin an old version. Anything left by an earlier, different worker is
// removed.
if ('serviceWorker' in navigator) {
  const ours = (url: string) => url.endsWith('/sw.js')
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => regs.filter((r) => !ours(r.active?.scriptURL ?? r.installing?.scriptURL ?? r.waiting?.scriptURL ?? '')).forEach((r) => r.unregister()))
    .catch(() => {})
  if (import.meta.env.PROD) {
    const register = () => navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {})
    // This file loads after main.tsx, so the page may have finished already.
    if (document.readyState === 'complete') void register()
    else window.addEventListener('load', () => void register())
  }
}
if (typeof caches !== 'undefined') {
  caches
    .keys()
    .then((keys) => keys.filter((k) => !k.startsWith('nexus-offline-')).forEach((k) => caches.delete(k)))
    .catch(() => {})
}

/**
 * A tab left open keeps running the version it loaded. Check now and then
 * whether a newer version is published, and offer a reload.
 */
if (import.meta.env.PROD && !isNative) {
  const current = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]')?.getAttribute('src') ?? ''
  let shown = false
  const check = async () => {
    if (shown || !current || document.visibilityState !== 'visible') return
    try {
      const html = await (await fetch(`${import.meta.env.BASE_URL}?v=${Date.now()}`, { cache: 'no-store' })).text()
      const latest = html.match(/<script[^>]+type="module"[^>]+src="([^"]*\/assets\/[^"]+)"/)?.[1]
      if (!latest || latest === current) return
      shown = true
      const bar = document.createElement('div')
      bar.className = 'update-bar'
      bar.setAttribute('role', 'status')
      bar.innerHTML = '<span>A new version of Nexus is ready.</span><button type="button" class="btn btn--sm btn--primary">Reload</button><button type="button" class="btn btn--sm" aria-label="Later">Later</button>'
      const [reload, later] = bar.querySelectorAll('button')
      reload.addEventListener('click', async () => {
        await navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {})
        location.reload()
      })
      later.addEventListener('click', () => bar.remove())
      document.body.appendChild(bar)
    } catch {
      /* offline: try later */
    }
  }
  window.setTimeout(check, 15_000)
  window.setInterval(check, 10 * 60_000)
  document.addEventListener('visibilitychange', () => void check())
}
