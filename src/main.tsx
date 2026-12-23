import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { hydrateStore } from './lib/kv'
import './index.css'

const rootEl = document.getElementById('root')
if (!rootEl) throw new Error('Root element #root not found')

const root = createRoot(rootEl)

// App is imported only after storage is loaded: its modules read saved state
// while they initialize.
hydrateStore()
  .then(() => import('./App'))
  .then(({ default: App }) =>
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  )
  .catch((e) => {
    // Don't fall back to an empty dashboard: it would overwrite the saved one.
    console.error(e)
    root.render(
      <div className="boot-error">
        <p>Nexus couldn’t load. Your saved dashboard has not been changed.</p>
        <button className="btn" onClick={() => location.reload()}>
          Try again
        </button>
      </div>,
    )
  })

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
