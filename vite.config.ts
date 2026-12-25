import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { resolve, relative } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Cache-bust the briefing's sidecar files.
 *
 * Vite fingerprints everything it bundles, but files under `public/` are
 * copied out verbatim — so `briefing/bridge.js` and `briefing/theme.css` keep
 * the same URL forever. GitHub Pages serves them with a positive max-age, and
 * browsers then hold a stale copy well past a deploy: the app updates, the
 * briefing's behaviour does not, and the change looks like it never shipped.
 *
 * So stamp each reference with a hash of the file's own contents. Same bytes,
 * same URL, still cached; changed bytes, new URL, fetched immediately.
 */
function briefingCacheBust(): Plugin {
  const stamp = (html: string, dir: string, file: string) => {
    const full = resolve(dir, 'briefing', file)
    if (!existsSync(full)) return html
    const hash = createHash('sha256')
      .update(readFileSync(full))
      .digest('hex')
      .slice(0, 8)
    // Match the bare path only, so re-running never stacks query strings.
    return html.replace(
      new RegExp(`(briefing/${file.replace('.', '\\.')})(?=["'])`, 'g'),
      `$1?v=${hash}`,
    )
  }

  return {
    name: 'briefing-cache-bust',
    // public/ is copied during the build, so the emitted HTML only exists
    // once writing is done.
    closeBundle() {
      const dir = resolve(process.cwd(), 'dist')
      const page = resolve(dir, 'weekly-briefing.html')
      if (!existsSync(page)) return
      let html = readFileSync(page, 'utf8')
      html = stamp(html, dir, 'theme.css')
      html = stamp(html, dir, 'bridge.js')
      writeFileSync(page, html)
    },
  }
}

/**
 * Offline copy. Writes `sw.js` listing every file of this build, so the
 * browser (or the installed app) keeps the whole app on the device and opens
 * it without a connection.
 *
 * Built so it can never pin an old version: pages are fetched from the
 * network first and the stored copy is only used when the network does not
 * answer; each build gets its own cache, and the previous one is deleted as
 * soon as the new build is stored. Nothing from other sites (Supabase,
 * Google…) is ever cached.
 */
function offlineCopy(): Plugin {
  return {
    name: 'offline-copy',
    apply: 'build',
    closeBundle() {
      const dir = resolve(process.cwd(), 'dist')
      if (!existsSync(dir)) return
      const files: string[] = []
      const walk = (d: string) => {
        for (const name of readdirSync(d)) {
          const full = resolve(d, name)
          if (statSync(full).isDirectory()) walk(full)
          else files.push(relative(dir, full).split('\\').join('/'))
        }
      }
      walk(dir)
      const list = files.filter((f) => f !== 'sw.js' && !f.endsWith('.map')).sort()
      const hash = createHash('sha256')
      for (const f of list) hash.update(f).update(readFileSync(resolve(dir, f)))
      const version = hash.digest('hex').slice(0, 12)
      const sw = `// Generated at build time by vite.config.ts (offlineCopy). Do not edit.
const VERSION = ${JSON.stringify(version)}
const CACHE = 'nexus-offline-' + VERSION
const FILES = ${JSON.stringify(['./', ...list.filter((f) => f !== 'index.html')])}

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) =>
      // One failed file must not block the rest.
      Promise.all(FILES.map((f) => c.add(new Request(f, { cache: 'reload' })).catch(() => {}))),
    ),
  )
  self.skipWaiting()
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

const scope = new URL(self.registration.scope)

async function networkFirst(req, fallbackKey) {
  const c = await caches.open(CACHE)
  try {
    const res = await fetch(req)
    if (res.ok) c.put(fallbackKey || req, res.clone())
    return res
  } catch (err) {
    const hit = (await c.match(fallbackKey || req)) || (await c.match(req, { ignoreSearch: true }))
    if (hit) return hit
    throw err
  }
}

async function cacheFirst(req) {
  const c = await caches.open(CACHE)
  const hit = await c.match(req)
  if (hit) return hit
  const res = await fetch(req)
  if (res.ok) c.put(req, res.clone())
  return res
}

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return
  if (req.mode === 'navigate') {
    e.respondWith(networkFirst(req, './'))
  } else if (url.pathname.startsWith(scope.pathname + 'assets/')) {
    // Fingerprinted: a name never changes content, so the stored copy is right.
    e.respondWith(cacheFirst(req))
  } else {
    e.respondWith(networkFirst(req))
  }
})

// Reminders sent by the push Edge Function (src/lib/push.ts).
self.addEventListener('push', (e) => {
  let m = {}
  try {
    m = e.data.json()
  } catch (err) {
    // Still show something: browsers withdraw permission for silent pushes.
  }
  e.waitUntil(
    self.registration.showNotification(m.title || 'Nexus', {
      body: m.body || '',
      tag: m.tag,
      icon: 'icon-192.png',
    }),
  )
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((all) => {
      const open = all.find((c) => !c.url.includes('popout='))
      if (!open) return self.clients.openWindow('./?open=notifications')
      open.postMessage({ type: 'nexus:open-notifications' })
      return open.focus()
    }),
  )
})
`
      writeFileSync(resolve(dir, 'sw.js'), sw)
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  plugins: [react(), briefingCacheBust(), offlineCopy()],
  // GitHub Pages serves a project site under /<repo>/, so the production
  // build needs that base path. Local `vite dev` stays at the root.
  // Override with VITE_BASE if you deploy somewhere else (custom domain, etc.).
  base:
    command === 'build' ? process.env.VITE_BASE ?? '/Nexus/' : '/',
  server: {
    port: 5173,
  },
}))
