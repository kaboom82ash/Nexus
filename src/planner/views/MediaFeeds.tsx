import { useEffect, useMemo, useState } from 'react'
import { store, usePlanner } from '../store'
import { errorText } from '../ui'
import { GoogleAuthNeeded } from '../google'
import { fmtLen } from '../media'
import { agoText } from '../freshness'
import {
  KIND_ICON,
  KIND_LABEL,
  follow,
  markRead,
  refreshAll,
  refreshSub,
  searchSources,
  setMuted,
  spotifyConnect,
  spotifyConnected,
  spotifyDisconnect,
  spotifyRedirect,
  syncSpotify,
  syncYouTube,
  toggleSaved,
  unsubscribe,
  type Candidate,
} from '../mediaFeeds'
import type { MediaEpisode, MediaKind } from '../types'

type KindFilter = 'all' | MediaKind
const KINDS: MediaKind[] = ['youtube', 'spotify', 'podcast', 'rss']

function Thumb({ src, kind }: { src: string; kind: MediaKind }) {
  return src ? <img className="mf__thumb" src={src} alt="" loading="lazy" /> : <span className={`mf__thumb mf__thumb--${kind}`}>{KIND_ICON[kind]}</span>
}

const dayLabel = (iso: string | null) => {
  if (!iso) return 'Undated'
  const d = new Date(iso)
  const t = new Date()
  t.setHours(0, 0, 0, 0)
  const diff = Math.round((t.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400_000)
  if (diff <= 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  if (diff < 7) return d.toLocaleDateString(undefined, { weekday: 'long' })
  return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })
}

/** Busy / error line shared by both tabs. */
function useGuard() {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [retry, setRetry] = useState<null | (() => void)>(null)
  const run = async (label: string, fn: (interactive: boolean) => Promise<string | void>, interactive = false) => {
    setBusy(label)
    setErr(null)
    try {
      const msg = await fn(interactive)
      setRetry(null)
      if (msg) setErr(msg)
    } catch (e) {
      if (e instanceof GoogleAuthNeeded) setRetry(() => () => void run(label, fn, true))
      else setErr(errorText(e))
    } finally {
      setBusy(null)
    }
  }
  const line = (busy || err || retry) && (
    <div className="mf__status" role="status">
      {busy && <span className="small">⏳ {busy}</span>}
      {retry && (
        <span className="small">
          YouTube needs your Google sign-in.{' '}
          <button className="btn btn--sm" onClick={retry}>
            Sign in
          </button>
        </span>
      )}
      {err && <span className="small mf__err">{err}</span>}
    </div>
  )
  return { run, line, busy }
}

export function NewEpisodes() {
  const p = usePlanner()
  const [kind, setKind] = useState<KindFilter>('all')
  const [show, setShow] = useState<'new' | 'all' | 'saved'>('new')
  const { run, line, busy } = useGuard()
  const subs = p.list('mediaSubs')
  useEffect(() => {
    if (subs.length) void run('Checking for new episodes…', async () => {
      const r = await refreshAll(false)
      if (r.failed.length) return `Could not check ${r.failed.length}: ${r.failed.slice(0, 3).join(', ')}`
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const list = useMemo(() => {
    return p
      .list('mediaEpisodes')
      .filter((e) => {
        const s = p.get('mediaSubs', e.subId)
        if (s?.muted && show !== 'saved') return false
        if (kind !== 'all' && e.kind !== kind) return false
        if (show === 'new') return !e.readAt
        if (show === 'saved') return e.saved
        return true
      })
      .sort((a, b) => (b.published ?? b.foundAt).localeCompare(a.published ?? a.foundAt))
  }, [p, kind, show])
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: 0 }
    for (const e of p.list('mediaEpisodes')) {
      if (e.readAt || p.get('mediaSubs', e.subId)?.muted) continue
      c.all++
      c[e.kind] = (c[e.kind] ?? 0) + 1
    }
    return c
  }, [p])
  const groups: [string, MediaEpisode[]][] = []
  for (const e of list.slice(0, 200)) {
    const g = dayLabel(e.published ?? e.foundAt)
    const last = groups.at(-1)
    if (last && last[0] === g) last[1].push(e)
    else groups.push([g, [e]])
  }
  if (!subs.length)
    return (
      <div className="card mf__empty">
        <h3>Nothing followed yet</h3>
        <p className="dim">Open <b>Following</b> to sync your YouTube subscriptions or Spotify shows, or search for channels, podcasts and feeds to follow. New videos and episodes then show up here.</p>
      </div>
    )
  return (
    <div className="mf">
      <div className="mf__bar">
        <div className="pl-seg pl-seg--sm" role="group" aria-label="Source">
          {(['all', ...KINDS] as KindFilter[]).map((k) => (
            <button key={k} className={`pl-seg__btn ${kind === k ? 'is-on' : ''}`} onClick={() => setKind(k)}>
              {k === 'all' ? 'All' : `${KIND_ICON[k]} ${KIND_LABEL[k]}`}
              {counts[k] ? <span className="mf__count">{counts[k]}</span> : null}
            </button>
          ))}
        </div>
        <div className="pl-seg pl-seg--sm" role="group" aria-label="Show">
          {(['new', 'all', 'saved'] as const).map((k) => (
            <button key={k} className={`pl-seg__btn ${show === k ? 'is-on' : ''}`} onClick={() => setShow(k)}>
              {k === 'new' ? 'New' : k === 'all' ? 'All' : '★ Saved'}
            </button>
          ))}
        </div>
        <span className="grow" />
        {show === 'new' && list.length > 0 && (
          <button className="btn btn--sm" onClick={() => markRead(list.map((e) => e.id))}>
            ✓ Mark all seen
          </button>
        )}
        <button className="btn btn--sm" disabled={!!busy} onClick={() => run('Checking every source…', async () => {
          const r = await refreshAll(true)
          return r.failed.length ? `Could not check ${r.failed.length}: ${r.failed.slice(0, 3).join(', ')}` : r.added ? `${r.added} new` : 'Nothing new'
        })}>
          ↻ Check now
        </button>
      </div>
      {line}
      {list.length === 0 && <p className="dim mf__none">{show === 'new' ? 'All caught up.' : show === 'saved' ? 'Star an episode to keep it here.' : 'No episodes yet.'}</p>}
      {groups.map(([g, eps]) => (
        <section key={g} className="mf__day">
          <h4 className="mf__dayhead">{g}</h4>
          <ul className="mf__list">
            {eps.map((e) => (
              <li key={e.id} className={`mf__ep ${e.readAt ? 'is-read' : ''}`}>
                <a className="mf__eplink" href={e.url || undefined} target="_blank" rel="noreferrer" onClick={() => !e.readAt && markRead([e.id])}>
                  <Thumb src={e.thumb} kind={e.kind} />
                  <span className="mf__epbody">
                    <span className="mf__eptitle">{e.title || '(untitled)'}</span>
                    <span className="mf__epmeta small dim">
                      {KIND_ICON[e.kind]} {e.channel}
                      {e.durationSec ? ` · ${fmtLen(e.durationSec)}` : ''}
                      {e.published ? ` · ${agoText(e.published)}` : ''}
                    </span>
                    {e.blurb && <span className="mf__blurb small">{e.blurb}</span>}
                  </span>
                </a>
                <span className="mf__epacts">
                  <button className={`mf__icon ${e.saved ? 'is-on' : ''}`} onClick={() => toggleSaved(e)} title={e.saved ? 'Saved: click to unsave' : 'Save for later'} aria-label={e.saved ? 'Unsave' : 'Save'}>
                    {e.saved ? '★' : '☆'}
                  </button>
                  <button className="mf__icon" onClick={() => markRead([e.id], !e.readAt)} title={e.readAt ? 'Mark as new' : 'Mark as seen'} aria-label={e.readAt ? 'Mark as new' : 'Mark as seen'}>
                    {e.readAt ? '↺' : '✓'}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

export function Following() {
  const p = usePlanner()
  const [kind, setKind] = useState<MediaKind>('youtube')
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Candidate[]>([])
  const { run, line, busy } = useGuard()
  const subs = p.list('mediaSubs').sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title))
  const unseen = (id: string) => p.list('mediaEpisodes').filter((e) => e.subId === id && !e.readAt).length
  const search = () => run('Searching…', async (i) => setFound(await searchSources(kind, q, i)))
  const sp = spotifyConnected()
  return (
    <div className="mf">
      <section className="card mf__sync">
        <h3>Sync your accounts</h3>
        <div className="mf__syncrow">
          <span>
            <b>▶ YouTube</b>
            <span className="small dim"> follows every channel your Google account subscribes to</span>
          </span>
          <button className="btn btn--sm" disabled={!!busy} onClick={() => run('Syncing YouTube…', async (i) => {
            const n = await syncYouTube(i || true)
            await refreshAll()
            return n ? `Following ${n} more channel${n === 1 ? '' : 's'}` : 'Already following all your subscriptions'
          })}>
            Sync subscriptions
          </button>
        </div>
        <div className="mf__syncrow">
          <span>
            <b>🎧 Spotify</b>
            <span className="small dim">{sp ? ' connected in this browser: follows the shows saved in your library' : ' sign in to follow the shows saved in your library'}</span>
          </span>
          {sp ? (
            <span className="row">
              <button className="btn btn--sm" disabled={!!busy} onClick={() => run('Syncing Spotify…', async () => {
                const n = await syncSpotify()
                await refreshAll()
                return n ? `Following ${n} more show${n === 1 ? '' : 's'}` : 'Already following all your saved shows'
              })}>
                Sync shows
              </button>
              <button className="btn btn--sm btn--ghost" onClick={() => { spotifyDisconnect(); setFound([...found]) }}>
                Disconnect
              </button>
            </span>
          ) : (
            <button className="btn btn--sm" disabled={!!busy} onClick={() => run('Opening Spotify…', async () => {
              await spotifyConnect()
              setFound([...found])
            })}>
              Connect Spotify
            </button>
          )}
        </div>
        {!sp && <p className="small dim mf__hint">Spotify sends you back to <code>{spotifyRedirect()}</code>: add that address under Redirect URIs in your Spotify app’s settings (developer.spotify.com) first.</p>}
      </section>

      <section className="card mf__add">
        <h3>Follow something new</h3>
        <div className="mf__searchrow">
          <div className="pl-seg pl-seg--sm" role="group" aria-label="Where to search">
            {KINDS.map((k) => (
              <button key={k} className={`pl-seg__btn ${kind === k ? 'is-on' : ''}`} onClick={() => { setKind(k); setFound([]) }}>
                {KIND_ICON[k]} {k === 'rss' ? 'RSS / blog' : KIND_LABEL[k]}
              </button>
            ))}
          </div>
          <input
            className="input mf__q"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && search()}
            placeholder={kind === 'rss' ? 'Feed or site address, e.g. https://example.com/feed' : kind === 'youtube' ? 'Search YouTube channels' : kind === 'spotify' ? 'Search Spotify shows' : 'Search podcasts (Apple Podcasts directory)'}
            aria-label="Search"
          />
          <button className="btn btn--primary btn--sm" disabled={!q.trim() || !!busy} onClick={search}>
            {kind === 'rss' ? 'Look up' : 'Search'}
          </button>
        </div>
        {line}
        {found.length > 0 && (
          <ul className="mf__found">
            {found.map((c) => {
              const on = subs.some((s) => s.kind === c.kind && s.sourceId === c.sourceId)
              return (
                <li key={c.kind + c.sourceId} className="mf__cand">
                  <Thumb src={c.thumb} kind={c.kind} />
                  <span className="mf__epbody">
                    <span className="mf__eptitle">{c.title}</span>
                    <span className="small dim">{c.sub}</span>
                  </span>
                  <button className={`btn btn--sm ${on ? '' : 'btn--primary'}`} disabled={on} onClick={() => run(`Following ${c.title}…`, async () => {
                    const s = follow(c)
                    await refreshSub(s)
                  })}>
                    {on ? '✓ Following' : '+ Follow'}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="card">
        <h3>Following · {subs.length}</h3>
        {subs.length === 0 && <p className="dim small">Nothing yet.</p>}
        <ul className="mf__subs">
          {subs.map((s) => {
            const n = unseen(s.id)
            return (
              <li key={s.id} className={`mf__sub ${s.muted ? 'is-muted' : ''}`}>
                <Thumb src={s.thumb} kind={s.kind} />
                <span className="mf__epbody">
                  <span className="mf__eptitle">
                    {s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.title}</a> : s.title}
                    {n > 0 && <span className="mf__count">{n} new</span>}
                  </span>
                  <span className="small dim">
                    {KIND_LABEL[s.kind]}
                    {s.syncedFrom ? ` · synced from ${KIND_LABEL[s.syncedFrom as MediaKind] ?? s.syncedFrom}` : ''}
                    {s.latestAt ? ` · latest ${agoText(s.latestAt)}` : ''}
                    {s.checkedAt ? ` · checked ${agoText(s.checkedAt)}` : ' · not checked yet'}
                  </span>
                </span>
                <span className="mf__epacts">
                  <button className="mf__icon" title="Check now" aria-label={`Check ${s.title} now`} onClick={() => run(`Checking ${s.title}…`, async () => {
                    const a = await refreshSub(store.get('mediaSubs', s.id) ?? s)
                    return a ? `${a} new` : 'Nothing new'
                  })}>
                    ↻
                  </button>
                  <button className="mf__icon" title={s.muted ? 'Muted: click to unmute' : 'Mute: keep following, hide from New'} aria-label={s.muted ? 'Unmute' : 'Mute'} onClick={() => setMuted(s.id, !s.muted)}>
                    {s.muted ? '🔕' : '🔔'}
                  </button>
                  <button className="mf__icon" title="Unfollow" aria-label={`Unfollow ${s.title}`} onClick={() => confirm(`Unfollow “${s.title}”?`) && unsubscribe(s.id)}>
                    ✕
                  </button>
                </span>
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}
