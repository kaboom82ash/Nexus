// media: lookups for summarizing YouTube videos and podcast episodes on a task.
//
//   {action:'yt-transcript', videoId}          → { transcript, language } or { transcript:null, reason }
//   {action:'spotify-search', q}               → { episodes, shows }       (needs SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET)
//   {action:'spotify-episode', id}             → { episode }
//   {action:'spotify-show', id}                → { show, episodes }
//   {action:'podcast-audio', show, title}      → { audioUrl, matched } or { audioUrl:null }
//   {action:'feed', url}                       → { title, link, thumb, items }  (any public RSS or Atom feed, YouTube channel feeds too)
//   {action:'podcast-search', q}               → { shows: [{ title, publisher, feedUrl, thumb }] }  (Apple Podcasts directory)
//   {action:'spotify-client', }                → { clientId }  (public id, for signing in to Spotify in the browser)
//   {action:'og-image', url}                   → { image }  (a public web page's share picture, for newsletter links)
//
// YouTube search itself runs in the browser with the user's Google sign-in.
// Transcripts come from the captions YouTube shows on the video, when it has
// any. Spotify gives show notes but no audio, so podcast-audio looks for the
// same episode in the show's public RSS feed (found through Apple Podcasts
// search) so it can be transcribed instead. Only signed-in planner users may call it.
import { createClient } from 'npm:@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const env = (k: string) => (Deno.env.get(k) ?? '').trim()
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

// ---- YouTube captions --------------------------------------------------------------

interface Track {
  baseUrl: string
  languageCode: string
  kind?: string
}

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))

async function tracksFromPlayer(videoId: string): Promise<Track[]> {
  const clients = [
    { clientName: 'ANDROID', clientVersion: '20.10.38', androidSdkVersion: 30 },
    { clientName: 'WEB', clientVersion: '2.20250101.00.00' },
  ]
  for (const client of clients) {
    try {
      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
        body: JSON.stringify({ context: { client: { ...client, hl: 'en' } }, videoId }),
      })
      if (!res.ok) continue
      const d = await res.json()
      const t = d?.captions?.playerCaptionsTracklistRenderer?.captionTracks as Track[] | undefined
      if (t?.length) return t
    } catch {
      /* try the next client */
    }
  }
  // Last try: the watch page's embedded player data.
  try {
    const html = await (await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' } })).text()
    const m = html.match(/"captionTracks":(\[.*?\])/)
    if (m) return JSON.parse(m[1]) as Track[]
  } catch {
    /* none */
  }
  return []
}

async function readTrack(t: Track): Promise<string> {
  const url = t.baseUrl.replace(/&fmt=[^&]*/, '')
  try {
    const r = await fetch(url + '&fmt=json3', { headers: { 'User-Agent': UA } })
    const txt = await r.text()
    if (txt.trim().startsWith('{')) {
      const d = JSON.parse(txt) as { events?: { tStartMs?: number; segs?: { utf8?: string }[] }[] }
      const lines: string[] = []
      for (const e of d.events ?? []) {
        const s = (e.segs ?? []).map((x) => x.utf8 ?? '').join('').replace(/\s+/g, ' ').trim()
        if (!s) continue
        const sec = Math.floor((e.tStartMs ?? 0) / 1000)
        lines.push(`[${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}] ${s}`)
      }
      if (lines.length) return lines.join('\n')
    }
  } catch {
    /* try XML */
  }
  const xml = await (await fetch(url, { headers: { 'User-Agent': UA } })).text()
  const out: string[] = []
  for (const m of xml.matchAll(/<text start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g)) {
    const sec = Math.floor(Number(m[1]))
    const s = decode(decode(m[2])).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    if (s) out.push(`[${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}] ${s}`)
  }
  return out.join('\n')
}

async function ytTranscript(videoId: string) {
  if (!/^[\w-]{11}$/.test(videoId)) return json({ error: 'bad-id' }, 400)
  const tracks = await tracksFromPlayer(videoId)
  if (!tracks.length) return json({ transcript: null, reason: 'This video has no captions YouTube would share.' })
  // Prefer English made by a person, then English auto-captions, then anything.
  const pick =
    tracks.find((t) => t.languageCode.startsWith('en') && t.kind !== 'asr') ??
    tracks.find((t) => t.languageCode.startsWith('en')) ??
    tracks.find((t) => t.kind !== 'asr') ??
    tracks[0]
  try {
    const transcript = await readTrack(pick)
    if (!transcript) return json({ transcript: null, reason: 'YouTube returned empty captions for this video.' })
    return json({ transcript: transcript.slice(0, 600_000), language: pick.languageCode, auto: pick.kind === 'asr' })
  } catch (e) {
    return json({ transcript: null, reason: `Could not read the captions (${e instanceof Error ? e.message : e}).` })
  }
}

// ---- Spotify -----------------------------------------------------------------------

let spToken: { value: string; until: number } | null = null
async function spotify(path: string) {
  const id = env('SPOTIFY_CLIENT_ID')
  const secret = env('SPOTIFY_CLIENT_SECRET')
  if (!id || !secret) throw Object.assign(new Error('Spotify is not set up on the server.'), { code: 'no-spotify' })
  if (!spToken || spToken.until < Date.now() + 60_000) {
    const r = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'Basic ' + btoa(`${id}:${secret}`) },
      body: 'grant_type=client_credentials',
    })
    const d = await r.json()
    if (!r.ok || !d.access_token) throw Object.assign(new Error('Spotify did not accept the client ID and secret.'), { code: 'no-spotify' })
    spToken = { value: d.access_token, until: Date.now() + Number(d.expires_in ?? 3600) * 1000 }
  }
  const r = await fetch(`https://api.spotify.com/v1${path}`, { headers: { Authorization: `Bearer ${spToken.value}` } })
  if (!r.ok) throw Object.assign(new Error(`Spotify said ${r.status}`), { code: 'provider' })
  return r.json()
}

// deno-lint-ignore no-explicit-any
const episode = (e: any, show?: any) =>
  e && {
    id: e.id,
    title: e.name,
    show: (e.show ?? show)?.name ?? '',
    publisher: (e.show ?? show)?.publisher ?? '',
    url: e.external_urls?.spotify ?? `https://open.spotify.com/episode/${e.id}`,
    thumb: e.images?.[1]?.url ?? e.images?.[0]?.url ?? '',
    published: e.release_date ?? '',
    durationSec: Math.round((e.duration_ms ?? 0) / 1000),
    description: e.description ?? '',
  }
// deno-lint-ignore no-explicit-any
const show = (s: any) =>
  s && {
    id: s.id,
    title: s.name,
    publisher: s.publisher ?? '',
    url: s.external_urls?.spotify ?? `https://open.spotify.com/show/${s.id}`,
    thumb: s.images?.[1]?.url ?? s.images?.[0]?.url ?? '',
    episodes: s.total_episodes ?? 0,
    description: s.description ?? '',
  }

// ---- Podcast audio from the public RSS feed ----------------------------------------------

const norm = (s: string) => s.toLowerCase().replace(/&amp;/g, '&').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
function likeness(a: string, b: string) {
  const A = new Set(norm(a).split(' ').filter((w) => w.length > 2))
  const B = new Set(norm(b).split(' ').filter((w) => w.length > 2))
  if (!A.size || !B.size) return 0
  let n = 0
  for (const w of A) if (B.has(w)) n++
  return n / Math.max(A.size, B.size)
}

async function podcastAudio(showName: string, title: string) {
  const it = await fetch(`https://itunes.apple.com/search?media=podcast&entity=podcast&limit=5&term=${encodeURIComponent(showName)}`)
  const found = (await it.json()) as { results?: { collectionName?: string; feedUrl?: string }[] }
  const feeds = (found.results ?? []).filter((r) => r.feedUrl).sort((x, y) => likeness(y.collectionName ?? '', showName) - likeness(x.collectionName ?? '', showName))
  for (const f of feeds.slice(0, 3)) {
    if (likeness(f.collectionName ?? '', showName) < 0.5) continue
    try {
      const res = await fetch(f.feedUrl!, { headers: { 'User-Agent': UA } })
      const xml = (await res.text()).slice(0, 8_000_000)
      let best: { score: number; url: string; title: string } | null = null
      for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/g)) {
        const item = m[0]
        const t = decode((item.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/) ?? [])[1] ?? '').trim()
        const url = decode((item.match(/<enclosure[^>]*url="([^"]+)"/) ?? [])[1] ?? '')
        if (!url) continue
        const score = norm(t) === norm(title) ? 1 : likeness(t, title)
        if (!best || score > best.score) best = { score, url, title: t }
        if (score === 1) break
      }
      if (best && best.score >= 0.6 && /^https:\/\//.test(best.url)) return json({ audioUrl: best.url, matched: best.title, feed: f.collectionName })
    } catch {
      /* next feed */
    }
  }
  return json({ audioUrl: null })
}

// ---- Any public RSS / Atom feed ----------------------------------------------------

const tag = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${name}>`))
  return m ? decode(m[1]).trim() : ''
}
const attr = (xml: string, name: string, a: string) => {
  const m = xml.match(new RegExp(`<${name}\\b[^>]*\\b${a}="([^"]+)"`))
  return m ? decode(m[1]) : ''
}
const plain = (h: string) => decode(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
const hms = (s: string) => {
  if (!s) return 0
  if (/^\d+$/.test(s)) return Number(s)
  return s.split(':').reduce((t, x) => t * 60 + Number(x || 0), 0)
}

function safeUrl(raw: string): URL | null {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    const h = u.hostname.toLowerCase()
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^[\d.]+$/.test(h) || h.includes(':')) return null
    return u
  } catch {
    return null
  }
}

async function readFeed(raw: string) {
  const u = safeUrl(raw)
  if (!u) return json({ error: 'bad-url', message: 'That is not a public web address.' }, 400)
  const res = await fetch(u.toString(), { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' }, redirect: 'follow' })
  if (!res.ok) return json({ error: 'provider', message: `The feed answered ${res.status}.` }, 502)
  const xml = (await res.text()).slice(0, 6_000_000)
  const atom = /<feed[\s>]/.test(xml.slice(0, 2000))
  const head = xml.split(atom ? /<entry[\s>]/ : /<item[\s>]/)[0]
  const title = tag(head, 'title')
  const link = atom ? attr(head, 'link', 'href') : tag(head, 'link')
  const thumb = attr(head, 'itunes:image', 'href') || tag(tag(head, 'image'), 'url') || tag(head, 'logo') || tag(head, 'icon')
  const items = []
  for (const m of xml.matchAll(atom ? /<entry[\s>][\s\S]*?<\/entry>/g : /<item[\s>][\s\S]*?<\/item>/g)) {
    const it = m[0]
    const vid = tag(it, 'yt:videoId')
    const url = atom ? attr(it, 'link', 'href') : tag(it, 'link') || attr(it, 'enclosure', 'url')
    const id = vid || tag(it, 'guid') || tag(it, 'id') || url
    if (!id) continue
    items.push({
      id: id.slice(0, 300),
      title: plain(tag(it, 'title')).slice(0, 300),
      url,
      published: tag(it, 'pubDate') || tag(it, 'published') || tag(it, 'updated') || tag(it, 'dc:date'),
      thumb: attr(it, 'media:thumbnail', 'url') || attr(it, 'itunes:image', 'href') || '',
      durationSec: hms(tag(it, 'itunes:duration')),
      blurb: plain(tag(it, 'media:description') || tag(it, 'description') || tag(it, 'summary') || tag(it, 'content')).slice(0, 400),
      author: tag(it, 'author') ? plain(tag(it, 'author')).slice(0, 120) : '',
    })
    if (items.length >= 30) break
  }
  return json({ title: plain(title), link, thumb, items })
}

async function pageImage(raw: string) {
  const u = safeUrl(raw)
  if (!u) return json({ image: '' })
  try {
    const res = await fetch(u.toString(), { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow' })
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) return json({ image: '' })
    const html = (await res.text()).slice(0, 400_000)
    const meta = (k: string) =>
      html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]*content=["']([^"']+)["']`, 'i'))?.[1] ??
      html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${k}["']`, 'i'))?.[1] ??
      ''
    let img = decode(meta('og:image') || meta('og:image:url') || meta('twitter:image') || meta('twitter:image:src'))
    if (img && !/^https?:/.test(img)) img = new URL(img, res.url || u.toString()).toString()
    return json({ image: /^https:\/\//.test(img) ? img.slice(0, 1000) : '' })
  } catch {
    return json({ image: '' })
  }
}

async function podcastSearch(q: string) {
  const r = await fetch(`https://itunes.apple.com/search?media=podcast&entity=podcast&limit=12&term=${encodeURIComponent(q)}`)
  const d = (await r.json()) as { results?: { collectionName?: string; artistName?: string; feedUrl?: string; artworkUrl100?: string; trackCount?: number }[] }
  return json({
    shows: (d.results ?? []).filter((x) => x.feedUrl).map((x) => ({ title: x.collectionName ?? '', publisher: x.artistName ?? '', feedUrl: x.feedUrl, thumb: x.artworkUrl100 ?? '', episodes: x.trackCount ?? 0 })),
  })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: who, error: whoErr } = await admin.auth.getUser(jwt)
  if (whoErr || !who?.user) return json({ error: 'signed-out' }, 401)

  let body: Record<string, unknown> = {}
  try {
    body = await req.json()
  } catch {
    return json({ error: 'bad-request' }, 400)
  }
  const str = (k: string) => String(body[k] ?? '').slice(0, 500)
  try {
    switch (body.action) {
      case 'yt-transcript':
        return await ytTranscript(str('videoId'))
      case 'spotify-search': {
        const d = await spotify(`/search?type=episode,show&market=US&limit=10&q=${encodeURIComponent(str('q'))}`)
        return json({ episodes: (d.episodes?.items ?? []).filter(Boolean).map((e: unknown) => episode(e)), shows: (d.shows?.items ?? []).filter(Boolean).map(show) })
      }
      case 'spotify-episode': {
        const e = await spotify(`/episodes/${encodeURIComponent(str('id'))}?market=US`)
        return json({ episode: episode(e) })
      }
      case 'spotify-show': {
        const s = await spotify(`/shows/${encodeURIComponent(str('id'))}?market=US`)
        const eps = await spotify(`/shows/${encodeURIComponent(str('id'))}/episodes?market=US&limit=20`)
        return json({ show: show(s), episodes: (eps.items ?? []).filter(Boolean).map((e: unknown) => episode(e, s)) })
      }
      case 'podcast-audio':
        return await podcastAudio(str('show'), str('title'))
      case 'feed':
        return await readFeed(String(body.url ?? '').slice(0, 2000))
      case 'podcast-search':
        return await podcastSearch(str('q'))
      case 'og-image':
        return await pageImage(String(body.url ?? '').slice(0, 2000))
      case 'spotify-client':
        return json({ clientId: env('SPOTIFY_CLIENT_ID') || null })
    }
    return json({ error: 'unknown-action' }, 400)
  } catch (e) {
    const code = (e as { code?: string }).code ?? 'error'
    return json({ error: code, message: e instanceof Error ? e.message : String(e) }, code === 'no-spotify' ? 400 : 502)
  }
})
