import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { PasscodeGate } from './components/PasscodeGate'
import './index.css'
import './planner/planner.css'

const PlannerApp = lazy(() => import('./planner/PlannerApp').then((m) => ({ default: m.PlannerApp })))

// "?popout=calendar" opens one planner view on its own, for a second window beside the main one.
const POPOUTS = ['calendar', 'timeline', 'routines', 'contacts'] as const
const popoutParam = new URLSearchParams(location.search).get('popout')
const popout = POPOUTS.find((v) => v === popoutParam)

const rootEl = document.getElementById('root')
if (!rootEl) throw new Error('Root element #root not found')

createRoot(rootEl).render(
  <StrictMode>
    <PasscodeGate>
      {popout ? (
        <div className="app app--popout">
          <Suspense fallback={<main className="app__main">Loading…</main>}>
            <PlannerApp popout={popout} />
          </Suspense>
        </div>
      ) : (
        <App />
      )}
    </PasscodeGate>
  </StrictMode>,
)

// Purge any previously-installed service worker + caches. An earlier SW could
// pin stale app code or trap the app in a reload/refetch loop, so we remove it
// entirely. (The PWA still installs on desktop from the manifest alone.)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => regs.forEach((r) => r.unregister()))
    .catch(() => {})
}
if (typeof caches !== 'undefined') {
  caches
    .keys()
    .then((keys) => keys.forEach((k) => caches.delete(k)))
    .catch(() => {})
}
