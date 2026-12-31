/**
 * Digest: links and bookmarks marked "Digest" have their site's newest updates
 * fetched (by Claude's web fetch) into the project feed. Only each update's
 * title, link, date and a short summary are kept, never the page itself.
 */
import { newId, store } from './store'
import { runDigest, type DigestEntry } from './claude'
import type { Bookmark, FeedItem, LinkedItem } from './types'

export interface DigestSource {
  kind: 'link' | 'bookmark'
  id: string
  projectId: string
  title: string
  url: string
  checkedAt: string | null
  error: string | null
}

const MAX_PER_SOURCE = 40
const errors = new Map<string, string>()
const running = new Set<string>()
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((f) => f())
export function onDigestChange(f: () => void) {
  listeners.add(f)
  return () => {
    listeners.delete(f)
  }
}
export const isRefreshing = (id: string) => running.has(id)

export const isDigestLink = (l: LinkedItem) => l.kind === 'url' && !!l.url && !!l.meta?.digest

function fromLink(l: LinkedItem): DigestSource {
  return { kind: 'link', id: l.id, projectId: l.projectId ?? '', title: l.title || l.url, url: l.url, checkedAt: (l.meta.digestAt as string) ?? null, error: errors.get(l.id) ?? null }
}
function fromBookmark(b: Bookmark): DigestSource {
  return { kind: 'bookmark', id: b.id, projectId: b.projectId, title: b.title || b.url, url: b.url, checkedAt: b.digestAt ?? null, error: errors.get(b.id) ?? null }
}

/** Digest sources of these projects (one URL once, links first). */
export function digestSources(projectIds: string[]): DigestSource[] {
  const ids = new Set(projectIds)
  const out: DigestSource[] = []
  const seen = new Set<string>()
  for (const l of store.list('links')) {
    if (!l.projectId || !ids.has(l.projectId) || !isDigestLink(l) || seen.has(l.url)) continue
    seen.add(l.url)
    out.push(fromLink(l))
  }
  for (const b of store.list('bookmarks')) {
    if (!ids.has(b.projectId) || !b.digest || seen.has(b.url)) continue
    seen.add(b.url)
    out.push(fromBookmark(b))
  }
  return out
}

export function feedFor(projectIds: string[]): FeedItem[] {
  const ids = new Set(projectIds)
  return store
    .list('feed')
    .filter((f) => ids.has(f.projectId))
    .sort((a, b) => (b.published || b.fetchedAt).localeCompare(a.published || a.fetchedAt) || b.fetchedAt.localeCompare(a.fetchedAt))
}

/** Switch Digest on or off for a link or bookmark. Turning it off keeps past feed items. */
export function setDigest(kind: 'link' | 'bookmark', id: string, on: boolean) {
  if (kind === 'link') {
    const l = store.get('links', id)
    if (l) store.patch('links', id, { meta: { ...l.meta, digest: on } }, on ? 'Digest on' : 'Digest off')
  } else store.patch('bookmarks', id, { digest: on }, on ? 'Digest on' : 'Digest off')
}

function mockEntries(src: DigestSource): DigestEntry[] {
  const host = src.url.replace(/^https?:\/\//, '').split('/')[0]
  const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10)
  return [
    { title: `${host}: new release notes`, url: `${src.url.replace(/\/$/, '')}/news/1`, published: day(1), summary: 'Sample update: a new version with faster search and a refreshed dashboard.' },
    { title: `${host}: pricing change announced`, url: `${src.url.replace(/\/$/, '')}/news/2`, published: day(4), summary: 'Sample update: plans change next month; existing customers keep their price for a year.' },
  ]
}

/** Fetch one source's newest updates and add the new ones to the feed. Returns how many were new. */
export async function refreshSource(src: DigestSource, signal?: AbortSignal): Promise<number> {
  if (running.has(src.id)) return 0
  running.add(src.id)
  errors.delete(src.id)
  changed()
  try {
    const mine = store.list('feed').filter((f) => f.sourceId === src.id)
    const entries =
      import.meta.env.DEV && localStorage.getItem('nexus.planner.digestMock') === '1'
        ? mockEntries(src)
        : (await runDigest({ usage: { feature: 'Page digest', label: src.title }, url: src.url, title: src.title, known: mine.slice(-40).map((f) => ({ title: f.title, url: f.url })), signal })).items
    const have = new Set(mine.flatMap((f) => [f.url && f.url !== src.url ? f.url : '', f.title.toLowerCase()]).filter(Boolean))
    const fresh = entries.filter((e) => !have.has(e.title.toLowerCase()) && !(e.url && e.url !== src.url && have.has(e.url)))
    const at = new Date().toISOString()
    store.transact(fresh.length ? `Feed: ${fresh.length} new from ${src.title}` : `Checked ${src.title}`, () => {
      for (const e of fresh) {
        store.put('feed', {
          id: newId(),
          updatedAt: at,
          projectId: src.projectId,
          sourceKind: src.kind,
          sourceId: src.id,
          sourceTitle: src.title,
          title: e.title,
          url: e.url || src.url,
          summary: e.summary,
          published: e.published,
          fetchedAt: at,
          readAt: null,
        })
      }
      // Keep the newest items of each source.
      const all = store.list('feed').filter((f) => f.sourceId === src.id).sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt))
      for (const old of all.slice(MAX_PER_SOURCE)) store.remove('feed', old.id)
      if (src.kind === 'link') {
        const l = store.get('links', src.id)
        if (l) store.patch('links', l.id, { meta: { ...l.meta, digestAt: at } })
      } else store.patch('bookmarks', src.id, { digestAt: at })
    })
    return fresh.length
  } catch (e) {
    errors.set(src.id, e instanceof Error ? e.message : String(e))
    throw e
  } finally {
    running.delete(src.id)
    changed()
  }
}

/** Refresh several sources one after another; errors stay on each source. */
export async function refreshAll(srcs: DigestSource[], onStep?: (done: number, total: number) => void): Promise<{ added: number; failed: number }> {
  let added = 0
  let failed = 0
  for (let i = 0; i < srcs.length; i++) {
    onStep?.(i, srcs.length)
    try {
      added += await refreshSource(srcs[i])
    } catch {
      failed++
    }
  }
  onStep?.(srcs.length, srcs.length)
  return { added, failed }
}

const DAY = 86400000
export const isStale = (s: DigestSource) => !s.checkedAt || Date.now() - new Date(s.checkedAt).getTime() > DAY

const AUTO_KEY = (pid: string) => `nexus.planner.feedAuto.${pid}`
export const feedAuto = (pid: string) => localStorage.getItem(AUTO_KEY(pid)) === '1'
export const setFeedAuto = (pid: string, on: boolean) => (on ? localStorage.setItem(AUTO_KEY(pid), '1') : localStorage.removeItem(AUTO_KEY(pid)))

export function markRead(items: FeedItem[]) {
  const at = new Date().toISOString()
  const unread = items.filter((i) => !i.readAt)
  if (!unread.length) return
  store.transact('Marked feed read', () => {
    for (const i of unread) store.patch('feed', i.id, { readAt: at })
  })
}
