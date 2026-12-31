/**
 * Media & feeds: YouTube channels, Spotify shows, podcasts and any RSS feed
 * the user follows, and the new episodes found in them.
 *
 * Episodes keep only public metadata (title, link, date, length, the first
 * lines of the description). YouTube channels are read from their public
 * feed, so checking them costs no YouTube quota; the Google sign-in is only
 * used to search channels and to sync your subscriptions. Spotify shows are
 * read through the server, or with your Spotify sign-in once you connect it
 * (that sign-in stays in this browser).
 */
import { newId, store } from './store'
import { googleMock, youtubeChannelSearch, youtubeChannelStats, youtubeLikedVideos, youtubeMySubscriptions, type YtChannel } from './google'
import { searchSpotify, server, spotifyShowEpisodes, type MediaItem, type SpotifyShow } from './media'
import type { MediaEpisode, MediaKind, MediaSub } from './types'

export const KIND_LABEL: Record<MediaKind, string> = { youtube: 'YouTube', spotify: 'Spotify', podcast: 'Podcast', rss: 'Feed' }
export const KIND_ICON: Record<MediaKind, string> = { youtube: '▶', spotify: '🎧', podcast: '🎙', rss: '📰' }

const now = () => new Date().toISOString()
const STALE_MS = 3 * 3600_000
const KEEP_PER_SUB = 40

export const subs = () => store.list('mediaSubs').sort((a, b) => a.title.localeCompare(b.title))
export const episodes = () => store.list('mediaEpisodes').sort((a, b) => (b.published ?? b.foundAt).localeCompare(a.published ?? a.foundAt))
export const unreadCount = () => store.list('mediaEpisodes').filter((e) => !e.readAt && !store.get('mediaSubs', e.subId)?.muted).length
export const unread = () => episodes().filter((e) => !e.readAt && !store.get('mediaSubs', e.subId)?.muted)

export function findSub(kind: MediaKind, sourceId: string) {
  return store.list('mediaSubs').find((s) => s.kind === kind && s.sourceId === sourceId)
}

/** Follow a channel, show or feed (no duplicates). Returns the subscription. */
/** The holder for videos and episodes you liked or saved on YouTube or Spotify (not a feed to check). */
export const SAVED_SOURCE = 'saved'
export const isSavedHolder = (s: Pick<MediaSub, 'sourceId'> | undefined) => s?.sourceId === SAVED_SOURCE

/** "1.2M subscribers", or '' when unknown. */
export function subscriberText(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return ''
  return `${new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n)} subscriber${n === 1 ? '' : 's'}`
}

export function subscribe(kind: MediaKind, sourceId: string, info: { title: string; thumb?: string; url?: string; syncedFrom?: string; subscribers?: number | null }): MediaSub {
  const have = findSub(kind, sourceId)
  if (have) return have
  const s: MediaSub = {
    id: newId(),
    updatedAt: now(),
    kind,
    sourceId,
    title: info.title || sourceId,
    thumb: info.thumb ?? '',
    url: info.url ?? '',
    syncedFrom: info.syncedFrom ?? null,
    checkedAt: null,
    latestAt: null,
    muted: false,
    subscribers: info.subscribers ?? null,
    createdAt: now(),
  }
  store.put('mediaSubs', s)
  return s
}

/** Stop following; its episodes go too, except saved ones. */
export function unsubscribe(id: string) {
  const s = store.get('mediaSubs', id)
  if (!s) return
  store.transact(`Unfollowed “${s.title}”`, () => {
    for (const e of store.list('mediaEpisodes')) if (e.subId === id && !e.saved) store.remove('mediaEpisodes', e.id)
    store.remove('mediaSubs', id)
  })
}

/** Assign a followed source to a project, workstream or task (null clears). */
export function assignSub(id: string, a: { projectId: string | null; workstreamId: string | null; taskId: string | null }) {
  store.patch('mediaSubs', id, a, a.projectId ? 'Assigned a feed' : 'Unassigned a feed')
}

/** The project, workstream and task a source is assigned to, skipping any that were removed. */
export function subLinks(s: MediaSub | undefined) {
  const project = s?.projectId ? store.get('projects', s.projectId) : undefined
  const workstream = project && s?.workstreamId ? store.get('workstreams', s.workstreamId) : undefined
  const task = project && s?.taskId ? store.get('tasks', s.taskId) : undefined
  return { project, workstream, task }
}

export const setMuted = (id: string, muted: boolean) => store.patch('mediaSubs', id, { muted })
export const toggleSaved = (e: MediaEpisode) => store.patch('mediaEpisodes', e.id, { saved: !e.saved })

export function markRead(ids: string[], read = true) {
  if (!ids.length) return
  const at = read ? now() : null
  store.transact(read ? `Marked ${ids.length} as watched` : 'Marked as new', () => {
    for (const id of ids) store.patch('mediaEpisodes', id, { readAt: at })
  })
}

// ---- reading a source ---------------------------------------------------------------

interface FoundItem {
  id: string
  title: string
  url: string
  thumb: string
  published: string
  durationSec: number
  blurb: string
  channel?: string
}

interface FeedResult {
  title: string
  link: string
  thumb: string
  items: FoundItem[]
}

const ytFeed = (channelId: string) => `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`

function mockItems(s: Pick<MediaSub, 'kind' | 'sourceId' | 'title'>): FeedResult {
  const day = 86400_000
  const items = [0, 2, 9].map((ago, i) => ({
    id: `${s.sourceId}-mock-${i}`,
    title: `${s.title}: sample ${s.kind === 'youtube' ? 'video' : s.kind === 'rss' ? 'post' : 'episode'} ${i + 1}`,
    url: s.kind === 'youtube' ? `https://www.youtube.com/watch?v=mock${i}` : `https://example.com/${encodeURIComponent(s.sourceId)}/${i}`,
    thumb: '',
    published: new Date(Date.now() - ago * day - 3600_000).toISOString(),
    durationSec: s.kind === 'rss' ? 0 : 900 + i * 600,
    blurb: 'Sample description for testing.',
  }))
  return { title: s.title, link: '', thumb: '', items }
}

/** Read any public RSS / Atom feed through the server. */
export async function readFeed(url: string): Promise<FeedResult> {
  if (googleMock()) return mockItems({ kind: 'rss', sourceId: url, title: new URL(url).hostname })
  const d = (await server({ action: 'feed', url })) as unknown as FeedResult
  return { title: d.title ?? '', link: d.link ?? '', thumb: d.thumb ?? '', items: d.items ?? [] }
}

const fromMedia = (m: MediaItem): FoundItem => ({ id: m.id, title: m.title, url: m.url, thumb: m.thumb, published: m.published, durationSec: m.durationSec, blurb: m.description.slice(0, 400), channel: m.channel })

async function readSub(s: MediaSub): Promise<FoundItem[]> {
  if (isSavedHolder(s)) return []
  if (googleMock()) return mockItems(s).items
  if (s.kind === 'youtube') return (await readFeed(ytFeed(s.sourceId))).items
  if (s.kind === 'spotify') {
    const tok = await spotifyToken()
    if (tok) return (await spotifyUserEpisodes(s.sourceId, tok)).map(fromMedia)
    return (await spotifyShowEpisodes(s.sourceId)).map(fromMedia)
  }
  return (await readFeed(s.sourceId)).items
}

const isoOrNull = (d: string) => {
  const t = Date.parse(d)
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}

/** Check one source and add what is new. Returns how many episodes were added. */
export async function refreshSub(s: MediaSub): Promise<number> {
  const items = await readSub(s)
  const have = new Set(store.list('mediaEpisodes').filter((e) => e.kind === s.kind).map((e) => e.itemId))
  const first = !s.checkedAt
  const weekAgo = Date.now() - 7 * 86400_000
  let added = 0
  let latest = s.latestAt ?? null
  store.transact(`Checked “${s.title}”`, () => {
    items.forEach((it, i) => {
      const published = isoOrNull(it.published)
      if (published && (!latest || published > latest)) latest = published
      if (have.has(it.id)) return
      // On the first check only the last week's (at most three) count as new.
      const old = first && (i >= 3 || (published != null && Date.parse(published) < weekAgo))
      store.log('mediaEpisodes', {
        id: newId(),
        updatedAt: now(),
        subId: s.id,
        kind: s.kind,
        itemId: it.id,
        title: it.title,
        channel: it.channel || s.title,
        url: it.url,
        thumb: it.thumb || s.thumb,
        published,
        durationSec: it.durationSec || 0,
        blurb: it.blurb ?? '',
        foundAt: now(),
        readAt: old ? now() : null,
        saved: false,
      })
      added++
    })
    store.patch('mediaSubs', s.id, { checkedAt: now(), latestAt: latest })
    // Keep each source's list short: drop the oldest watched, unsaved ones.
    const mine = store
      .list('mediaEpisodes')
      .filter((e) => e.subId === s.id)
      .sort((a, b) => (b.published ?? b.foundAt).localeCompare(a.published ?? a.foundAt))
    for (const e of mine.slice(KEEP_PER_SUB)) if (e.readAt && !e.saved) store.remove('mediaEpisodes', e.id)
  })
  return added
}

let refreshing: Promise<{ added: number; failed: string[] }> | null = null
/** Check every source (only stale ones unless `all`). One run at a time. */
export function refreshAll(all = false, onStep?: (done: number, total: number) => void): Promise<{ added: number; failed: string[] }> {
  if (refreshing) return refreshing
  refreshing = (async () => {
    const list = subs().filter((s) => !s.muted && !isSavedHolder(s) && (all || !s.checkedAt || Date.now() - Date.parse(s.checkedAt) > STALE_MS))
    let added = 0
    const failed: string[] = []
    for (let i = 0; i < list.length; i++) {
      onStep?.(i, list.length)
      try {
        added += await refreshSub(store.get('mediaSubs', list[i].id) ?? list[i])
      } catch {
        failed.push(list[i].title)
      }
    }
    onStep?.(list.length, list.length)
    return { added, failed }
  })().finally(() => {
    refreshing = null
  })
  return refreshing
}

// ---- finding sources ---------------------------------------------------------------

export interface Candidate {
  kind: MediaKind
  sourceId: string
  title: string
  sub: string
  thumb: string
  url: string
  subscribers?: number | null
}

export async function searchSources(kind: MediaKind, q: string, interactive = false): Promise<Candidate[]> {
  if (!q.trim()) return []
  if (kind === 'youtube') return (await youtubeChannelSearch(q, interactive)).map(ytCand)
  if (kind === 'spotify') return (await searchSpotify(q)).shows.map(spCand)
  if (kind === 'podcast') {
    if (googleMock()) return [{ kind: 'podcast', sourceId: 'https://example.com/pod.xml', title: `${q} podcast`, sub: 'Sample', thumb: '', url: '' }]
    const d = (await server({ action: 'podcast-search', q })) as { shows?: { title: string; publisher: string; feedUrl: string; thumb: string; episodes: number }[] }
    return (d.shows ?? []).map((x) => ({ kind: 'podcast', sourceId: x.feedUrl, title: x.title, sub: `${x.publisher}${x.episodes ? ` · ${x.episodes} episodes` : ''}`, thumb: x.thumb, url: x.feedUrl }))
  }
  // rss: the search box takes the feed's address.
  const url = /^https?:\/\//i.test(q.trim()) ? q.trim() : `https://${q.trim()}`
  const f = await readFeed(url)
  return [{ kind: 'rss', sourceId: url, title: f.title || url, sub: `${f.items.length} recent item${f.items.length === 1 ? '' : 's'}`, thumb: f.thumb, url: f.link || url }]
}

const ytCand = (c: YtChannel): Candidate => ({ kind: 'youtube', sourceId: c.id, title: c.title, sub: c.description.slice(0, 90), thumb: c.thumb, url: `https://www.youtube.com/channel/${c.id}`, subscribers: c.subscribers ?? null })
const spCand = (s: SpotifyShow): Candidate => ({ kind: 'spotify', sourceId: s.id, title: s.title, sub: `${s.publisher}${s.episodes ? ` · ${s.episodes} episodes` : ''}`, thumb: s.thumb, url: s.url })

export function follow(c: Candidate, syncedFrom?: string) {
  return subscribe(c.kind, c.sourceId, { title: c.title, thumb: c.thumb, url: c.url, syncedFrom, subscribers: c.subscribers })
}

interface SavedItem {
  id: string
  title: string
  channel: string
  url: string
  thumb: string
  published: string | null
  durationSec: number
  blurb: string
}

/** Put liked or saved items in as saved (★), already seen. Returns how many were new. */
function importSaved(kind: MediaKind, holderTitle: string, url: string, items: SavedItem[]): number {
  if (!items.length) return 0
  const holder = findSub(kind, SAVED_SOURCE) ?? subscribe(kind, SAVED_SOURCE, { title: holderTitle, url, syncedFrom: 'saved' })
  const byItem = new Map(store.list('mediaEpisodes').filter((e) => e.kind === kind).map((e) => [e.itemId, e]))
  let n = 0
  for (const it of items) {
    const have = byItem.get(it.id)
    if (have) {
      if (!have.saved) store.log('mediaEpisodes', { ...have, saved: true, updatedAt: now() })
      continue
    }
    store.log('mediaEpisodes', {
      id: newId(),
      updatedAt: now(),
      subId: holder.id,
      kind,
      itemId: it.id,
      title: it.title,
      channel: it.channel,
      url: it.url,
      thumb: it.thumb,
      published: it.published,
      durationSec: it.durationSec,
      blurb: it.blurb,
      foundAt: now(),
      readAt: now(),
      saved: true,
    })
    n++
  }
  return n
}

/** Refresh subscriber counts for every followed YouTube channel. */
async function refreshYouTubeCounts(interactive: boolean) {
  const yt = store.list('mediaSubs').filter((s) => s.kind === 'youtube' && !isSavedHolder(s))
  if (!yt.length) return
  const stats = await youtubeChannelStats(
    yt.map((s) => s.sourceId),
    interactive,
  )
  for (const s of yt) {
    if (!stats.has(s.sourceId)) continue
    const n = stats.get(s.sourceId) ?? null
    if (n !== (s.subscribers ?? null)) store.log('mediaSubs', { ...s, subscribers: n, updatedAt: now() })
  }
}

/**
 * Follow every channel the Google account subscribes to, refresh subscriber
 * counts, and bring in liked videos as saved. Returns what was new.
 */
export async function syncYouTube(interactive = true): Promise<{ followed: number; saved: number }> {
  const list = await youtubeMySubscriptions(interactive)
  let followed = 0
  store.transact('Synced YouTube subscriptions', () => {
    for (const c of list) {
      if (findSub('youtube', c.id)) continue
      follow(ytCand(c), 'youtube')
      followed++
    }
  })
  try {
    await refreshYouTubeCounts(interactive)
  } catch {
    /* counts stay as they were */
  }
  const liked = await youtubeLikedVideos(200, interactive)
  let saved = 0
  store.transact('Imported liked YouTube videos', () => {
    saved = importSaved(
      'youtube',
      'Liked on YouTube',
      'https://www.youtube.com/playlist?list=LL',
      liked.map((v) => ({ id: v.id, title: v.title, channel: v.channel, url: `https://www.youtube.com/watch?v=${v.id}`, thumb: v.thumb, published: isoOrNull(v.published), durationSec: v.durationSec, blurb: v.description })),
    )
  })
  return { followed, saved }
}

// ---- Spotify sign-in (PKCE, in this browser) -----------------------------------------------

const SP_KEY = 'nexus.planner.spotifyUser'
const SP_FLOW = 'nexus.planner.spotifyFlow'
interface SpTok {
  access: string
  refresh: string
  until: number
  clientId: string
}
const spRead = (): SpTok | null => {
  try {
    return JSON.parse(localStorage.getItem(SP_KEY) ?? 'null')
  } catch {
    return null
  }
}
export const spotifyConnected = () => googleMock() ? localStorage.getItem(SP_KEY + '.mock') === '1' : !!spRead()
export function spotifyDisconnect() {
  localStorage.removeItem(SP_KEY)
  localStorage.removeItem(SP_KEY + '.mock')
}
export const spotifyRedirect = () => `${location.origin}${location.pathname}`

const b64url = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

/** Go to Spotify to sign in; it comes back to this page. */
export async function spotifyConnect() {
  if (googleMock()) {
    localStorage.setItem(SP_KEY + '.mock', '1')
    return
  }
  const d = (await server({ action: 'spotify-client' })) as { clientId?: string | null }
  if (!d.clientId) throw new Error('Spotify is not set up yet: add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in Supabase → Edge Functions → Secrets.')
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)))
  const state = b64url(crypto.getRandomValues(new Uint8Array(12)))
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  sessionStorage.setItem(SP_FLOW, JSON.stringify({ verifier, state, clientId: d.clientId }))
  const u = new URL('https://accounts.spotify.com/authorize')
  u.searchParams.set('client_id', d.clientId)
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('redirect_uri', spotifyRedirect())
  u.searchParams.set('code_challenge_method', 'S256')
  u.searchParams.set('code_challenge', challenge)
  u.searchParams.set('scope', 'user-library-read user-read-playback-position')
  u.searchParams.set('state', state)
  location.assign(u.toString())
}

async function spToken(body: Record<string, string>): Promise<SpTok | null> {
  const r = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) })
  const d = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number }
  if (!r.ok || !d.access_token) return null
  const prev = spRead()
  const t: SpTok = { access: d.access_token, refresh: d.refresh_token ?? prev?.refresh ?? '', until: Date.now() + (d.expires_in ?? 3600) * 1000, clientId: body.client_id }
  localStorage.setItem(SP_KEY, JSON.stringify(t))
  return t
}

/** On page load: finish a Spotify sign-in that just came back. True when it did. */
export async function finishSpotifyConnect(): Promise<boolean> {
  const q = new URLSearchParams(location.search)
  const code = q.get('code')
  const state = q.get('state')
  const raw = sessionStorage.getItem(SP_FLOW)
  if (!raw || !state || (!code && !q.get('error'))) return false
  const flow = JSON.parse(raw) as { verifier: string; state: string; clientId: string }
  if (flow.state !== state) return false
  sessionStorage.removeItem(SP_FLOW)
  history.replaceState(null, '', spotifyRedirect())
  if (!code) return false
  const t = await spToken({ grant_type: 'authorization_code', code, redirect_uri: spotifyRedirect(), client_id: flow.clientId, code_verifier: flow.verifier })
  return !!t
}

async function spotifyToken(): Promise<string | null> {
  const t = spRead()
  if (!t) return null
  if (t.until > Date.now() + 60_000) return t.access
  if (!t.refresh) return null
  const n = await spToken({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: t.clientId })
  if (!n) spotifyDisconnect()
  return n?.access ?? null
}

async function spGet<T>(path: string, tok: string): Promise<T> {
  const r = await fetch(`https://api.spotify.com/v1${path}`, { headers: { Authorization: `Bearer ${tok}` } })
  if (r.status === 401) {
    spotifyDisconnect()
    throw new Error('Spotify signed you out: connect it again.')
  }
  if (!r.ok) throw new Error(`Spotify said ${r.status}`)
  return r.json() as Promise<T>
}

interface SpEp {
  id: string
  name: string
  description?: string
  release_date?: string
  duration_ms?: number
  images?: { url: string }[]
  external_urls?: { spotify?: string }
}

async function spotifyUserEpisodes(showId: string, tok: string): Promise<MediaItem[]> {
  const d = await spGet<{ items?: (SpEp | null)[] }>(`/shows/${encodeURIComponent(showId)}/episodes?limit=20`, tok)
  return (d.items ?? [])
    .filter((e): e is SpEp => !!e)
    .map((e) => ({
      source: 'spotify' as const,
      id: e.id,
      title: e.name,
      channel: '',
      url: e.external_urls?.spotify ?? `https://open.spotify.com/episode/${e.id}`,
      thumb: e.images?.[1]?.url ?? e.images?.[0]?.url ?? '',
      published: e.release_date ?? '',
      durationSec: Math.round((e.duration_ms ?? 0) / 1000),
      description: e.description ?? '',
    }))
}

/** Follow every show saved in the connected Spotify account, and bring in saved episodes as saved. */
export async function syncSpotify(): Promise<{ followed: number; saved: number; reconnect?: boolean }> {
  if (googleMock()) {
    const have = findSub('spotify', 'show1')
    let saved = 0
    store.transact('Synced Spotify shows', () => {
      if (!have) subscribe('spotify', 'show1', { title: 'The Founder Hour', syncedFrom: 'spotify' })
      saved = importSaved('spotify', 'Saved on Spotify', 'https://open.spotify.com/collection/your-episodes', [
        { id: 'spSaved1', title: 'Building in public', channel: 'The Founder Hour', url: 'https://open.spotify.com/episode/spSaved1', thumb: '', published: new Date(Date.now() - 12 * 86400_000).toISOString(), durationSec: 2700, blurb: 'Sample saved episode.' },
      ])
    })
    return { followed: have ? 0 : 1, saved }
  }
  const tok = await spotifyToken()
  if (!tok) throw new Error('Connect Spotify first.')
  const shows: { id: string; name: string; publisher: string; images?: { url: string }[]; external_urls?: { spotify?: string } }[] = []
  let next: string | null = '/me/shows?limit=50'
  while (next && shows.length < 500) {
    const d: { items?: { show: (typeof shows)[number] }[]; next?: string | null } = await spGet(next, tok)
    shows.push(...(d.items ?? []).map((i) => i.show).filter(Boolean))
    next = d.next ? d.next.replace('https://api.spotify.com/v1', '') : null
  }
  // Episodes saved to "Your Episodes".
  const eps: (SpEp & { show?: { name?: string } })[] = []
  let reconnect = false
  try {
    let nextEp: string | null = '/me/episodes?limit=50'
    while (nextEp && eps.length < 200) {
      const d: { items?: { episode: (typeof eps)[number] | null }[]; next?: string | null } = await spGet(nextEp, tok)
      eps.push(...(d.items ?? []).map((i) => i.episode).filter((e): e is (typeof eps)[number] => !!e))
      nextEp = d.next ? d.next.replace('https://api.spotify.com/v1', '') : null
    }
  } catch {
    // Connections made before saved episodes were added lack that permission.
    reconnect = true
  }
  let followed = 0
  let saved = 0
  store.transact('Synced Spotify shows', () => {
    for (const s of shows) {
      if (findSub('spotify', s.id)) continue
      subscribe('spotify', s.id, { title: s.name, thumb: s.images?.[1]?.url ?? s.images?.[0]?.url ?? '', url: s.external_urls?.spotify ?? '', syncedFrom: 'spotify' })
      followed++
    }
    saved = importSaved(
      'spotify',
      'Saved on Spotify',
      'https://open.spotify.com/collection/your-episodes',
      eps.map((e) => ({
        id: e.id,
        title: e.name,
        channel: e.show?.name ?? '',
        url: e.external_urls?.spotify ?? `https://open.spotify.com/episode/${e.id}`,
        thumb: e.images?.[1]?.url ?? e.images?.[0]?.url ?? '',
        published: isoOrNull(e.release_date ?? ''),
        durationSec: Math.round((e.duration_ms ?? 0) / 1000),
        blurb: (e.description ?? '').slice(0, 400),
      })),
    )
  })
  return { followed, saved, reconnect }
}
