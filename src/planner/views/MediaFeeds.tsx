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
  assignSub,
  isSavedHolder,
  subscriberText,
  setMuted,
  subLinks,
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
import { sortedProjects, workstreamsOf } from '../actions'
import type { MediaEpisode, MediaKind, MediaSub } from '../types'

type KindFilter = 'all' | MediaKind
type EpSort = 'newest' | 'oldest' | 'source' | 'project'
type SubSort = 'name' | 'latest' | 'unseen' | 'added' | 'project'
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


// ---- Project / workstream / task links --------------------------------------------

/** 'all', 'none' (unassigned) or an id. */
interface LinkFilter {
  project: string
  workstream: string
  task: string
}
const NO_FILTER: LinkFilter = { project: 'all', workstream: 'all', task: 'all' }

/** A filter kept in this browser, per tab. */
function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw ? { ...initial, ...JSON.parse(raw) } : initial
    } catch {
      return initial
    }
  })
  return [
    v,
    (n: T) => {
      setV(n)
      localStorage.setItem(key, JSON.stringify(n))
    },
  ]
}

function matchesLink(s: MediaSub | undefined, f: LinkFilter): boolean {
  const { project, workstream, task } = subLinks(s)
  if (f.project === 'none') return !project
  if (f.project !== 'all' && project?.id !== f.project) return false
  if (f.workstream === 'none') return !workstream
  if (f.workstream !== 'all' && workstream?.id !== f.workstream) return false
  if (f.task === 'none') return !task
  if (f.task !== 'all' && task?.id !== f.task) return false
  return true
}

/** The subscriber count of the channel an episode came from, when known. */
function epSubs(e: MediaEpisode): string {
  const s = store.get('mediaSubs', e.subId)
  if (s && !isSavedHolder(s)) return subscriberText(s.subscribers)
  // A liked video from a channel you also follow.
  const ch = store.list('mediaSubs').find((x) => x.kind === e.kind && !isSavedHolder(x) && x.title === e.channel)
  return subscriberText(ch?.subscribers)
}

function syncText(r: { followed: number; saved: number }, what: string, savedWhat: string): string {
  const parts = [r.followed ? `following ${r.followed} more ${what}${r.followed === 1 ? '' : 's'}` : `already following all your ${what}s`, r.saved ? `${r.saved} ${savedWhat}${r.saved === 1 ? '' : 's'} added to ★ Saved` : '']
  const t = parts.filter(Boolean).join(', ')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/** "Project › Workstream › Task", or '' when unassigned. */
function linkText(s: MediaSub | undefined): string {
  const { project, workstream, task } = subLinks(s)
  if (!project) return ''
  return [`${project.icon ?? ''} ${project.name}`.trim(), workstream?.name, task?.title].filter(Boolean).join(' › ')
}

/** Sort key for "by project": project name, then workstream, then task; unassigned last. */
function linkKey(s: MediaSub | undefined): string {
  const { project, workstream, task } = subLinks(s)
  return project ? [project.name, workstream?.name ?? '', task?.title ?? ''].join('\u0001').toLowerCase() : '\uffff'
}

const openTasks = (projectId: string, workstreamId: string | null) =>
  store
    .list('tasks')
    .filter((t) => t.projectId === projectId && t.status !== 'done' && (!workstreamId || t.workstreamId === workstreamId))
    .sort((a, b) => a.title.localeCompare(b.title))

/** Project, workstream and task selects for filtering. */
function LinkFilterBar({ f, onChange, subs }: { f: LinkFilter; onChange: (f: LinkFilter) => void; subs: MediaSub[] }) {
  const used = new Set(subs.map((s) => subLinks(s).project?.id).filter(Boolean))
  const projects = sortedProjects().filter((pr) => used.has(pr.id) || pr.id === f.project)
  const pid = f.project !== 'all' && f.project !== 'none' ? f.project : null
  const usedWs = new Set(subs.map((s) => subLinks(s).workstream?.id).filter(Boolean))
  const usedTasks = new Set(subs.map((s) => subLinks(s).task?.id).filter(Boolean))
  const ws = pid ? workstreamsOf(pid).filter((w) => usedWs.has(w.id) || w.id === f.workstream) : []
  const tasks = pid ? store.list('tasks').filter((t) => t.projectId === pid && (usedTasks.has(t.id) || t.id === f.task) && (f.workstream === 'all' || f.workstream === 'none' || t.workstreamId === f.workstream)) : []
  return (
    <span className="mf__linkfilter">
      <select className="input input--sm" value={f.project} onChange={(e) => onChange({ project: e.target.value, workstream: 'all', task: 'all' })} aria-label="Filter by project">
        <option value="all">All projects</option>
        <option value="none">Not assigned</option>
        {projects.map((pr) => (
          <option key={pr.id} value={pr.id}>
            {pr.icon} {pr.name}
          </option>
        ))}
      </select>
      {pid && (ws.length > 0 || f.workstream !== 'all') && (
        <select className="input input--sm" value={f.workstream} onChange={(e) => onChange({ ...f, workstream: e.target.value, task: 'all' })} aria-label="Filter by workstream">
          <option value="all">All workstreams</option>
          <option value="none">No workstream</option>
          {ws.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      )}
      {pid && (tasks.length > 0 || f.task !== 'all') && (
        <select className="input input--sm" value={f.task} onChange={(e) => onChange({ ...f, task: e.target.value })} aria-label="Filter by task">
          <option value="all">All tasks</option>
          <option value="none">No task</option>
          {tasks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </select>
      )}
      {(f.project !== 'all') && (
        <button className="linkbtn small" onClick={() => onChange(NO_FILTER)}>
          Clear
        </button>
      )}
    </span>
  )
}

/** The link chip on a followed source, which opens selects to change it. */
function AssignPicker({ sub }: { sub: MediaSub }) {
  const [open, setOpen] = useState(false)
  const { project, workstream, task } = subLinks(sub)
  const text = linkText(sub)
  const set = (projectId: string | null, workstreamId: string | null, taskId: string | null) => assignSub(sub.id, { projectId, workstreamId, taskId })
  return (
    <span className="mf__assign">
      <button className={`mf__chip ${text ? 'is-set' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open} title="Assign to a project, workstream or task">
        {text || '＋ Assign to project'}
      </button>
      {open && (
        <span className="mf__assignrow">
          <select className="input input--sm" value={project?.id ?? ''} onChange={(e) => set(e.target.value || null, null, null)} aria-label="Project">
            <option value="">No project</option>
            {sortedProjects().map((pr) => (
              <option key={pr.id} value={pr.id}>
                {pr.icon} {pr.name}
              </option>
            ))}
          </select>
          {project && (
            <select className="input input--sm" value={workstream?.id ?? ''} onChange={(e) => set(project.id, e.target.value || null, null)} aria-label="Workstream">
              <option value="">No workstream</option>
              {workstreamsOf(project.id).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          )}
          {project && (
            <select
              className="input input--sm"
              value={task?.id ?? ''}
              onChange={(e) => {
                const t = e.target.value ? store.get('tasks', e.target.value) : undefined
                set(project.id, t?.workstreamId ?? workstream?.id ?? null, t?.id ?? null)
              }}
              aria-label="Task"
            >
              <option value="">No task</option>
              {task && task.status === 'done' && <option value={task.id}>{task.title} (done)</option>}
              {openTasks(project.id, workstream?.id ?? null).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          )}
          <button className="btn btn--sm" onClick={() => setOpen(false)}>
            Done
          </button>
        </span>
      )}
    </span>
  )
}

export function NewEpisodes() {
  const p = usePlanner()
  const [kind, setKind] = useState<KindFilter>('all')
  const [show, setShow] = useState<'new' | 'all' | 'saved'>('new')
  const [link, setLink] = useStored<LinkFilter>('nexus.planner.mediaEpFilter', NO_FILTER)
  const [sort, setSort] = useStored<{ by: EpSort }>('nexus.planner.mediaEpSort', { by: 'newest' })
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
        if (!matchesLink(s, link)) return false
        if (show === 'new') return !e.readAt
        if (show === 'saved') return e.saved
        return true
      })
      .sort((a, b) => {
        const when = (b.published ?? b.foundAt).localeCompare(a.published ?? a.foundAt)
        if (sort.by === 'oldest') return -when
        if (sort.by === 'source') return a.channel.localeCompare(b.channel) || when
        if (sort.by === 'project') return linkKey(p.get('mediaSubs', a.subId)).localeCompare(linkKey(p.get('mediaSubs', b.subId))) || when
        return when
      })
  }, [p, kind, show, link, sort.by])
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
    const g =
      sort.by === 'source' ? `${KIND_ICON[e.kind]} ${e.channel || 'Unknown'}` : sort.by === 'project' ? linkText(p.get('mediaSubs', e.subId)) || 'Not assigned' : dayLabel(e.published ?? e.foundAt)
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
        <LinkFilterBar f={link} onChange={setLink} subs={subs} />
        <select className="input input--sm" value={sort.by} onChange={(e) => setSort({ by: e.target.value as EpSort })} aria-label="Sort episodes">
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="source">By channel or show</option>
          <option value="project">By project</option>
        </select>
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
                      {epSubs(e) ? ` · ${epSubs(e)}` : ''}
                      {linkText(p.get('mediaSubs', e.subId)) ? ` · ${linkText(p.get('mediaSubs', e.subId))}` : ''}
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
  const all = p.list('mediaSubs')
  const [link, setLink] = useStored<LinkFilter>('nexus.planner.mediaSubFilter', NO_FILTER)
  const [opts, setOpts] = useStored<{ by: SubSort; kind: KindFilter }>('nexus.planner.mediaSubSort', { by: 'name', kind: 'all' })
  const unseenMap = new Map<string, number>()
  for (const e of p.list('mediaEpisodes')) if (!e.readAt) unseenMap.set(e.subId, (unseenMap.get(e.subId) ?? 0) + 1)
  const unseen = (id: string) => unseenMap.get(id) ?? 0
  const subs = all
    .filter((s) => (opts.kind === 'all' || s.kind === opts.kind) && matchesLink(s, link))
    .sort((a, b) => {
      const name = a.title.localeCompare(b.title)
      if (opts.by === 'latest') return (b.latestAt ?? '').localeCompare(a.latestAt ?? '') || name
      if (opts.by === 'unseen') return unseen(b.id) - unseen(a.id) || name
      if (opts.by === 'added') return b.createdAt.localeCompare(a.createdAt) || name
      if (opts.by === 'project') return linkKey(a).localeCompare(linkKey(b)) || name
      return a.kind.localeCompare(b.kind) || name
    })
  const search = () => run('Searching…', async (i) => setFound(await searchSources(kind, q, i)))
  const sp = spotifyConnected()
  return (
    <div className="mf">
      <section className="card mf__sync">
        <h3>Sync your accounts</h3>
        <div className="mf__syncrow">
          <span>
            <b>▶ YouTube</b>
            <span className="small dim"> follows every channel your Google account subscribes to, with subscriber counts, and brings in your liked videos as ★ saved</span>
          </span>
          <button className="btn btn--sm" disabled={!!busy} onClick={() => run('Syncing YouTube…', async (i) => {
            const r = await syncYouTube(i || true)
            await refreshAll()
            return syncText(r, 'channel', 'liked video')
          })}>
            Sync subscriptions &amp; likes
          </button>
        </div>
        <div className="mf__syncrow">
          <span>
            <b>🎧 Spotify</b>
            <span className="small dim">{sp ? ' connected in this browser: follows the shows saved in your library and brings in your saved episodes as ★ saved' : ' sign in to follow the shows saved in your library and bring in your saved episodes'}</span>
          </span>
          {sp ? (
            <span className="row">
              <button className="btn btn--sm" disabled={!!busy} onClick={() => run('Syncing Spotify…', async () => {
                const r = await syncSpotify()
                await refreshAll()
                return syncText(r, 'show', 'saved episode') + (r.reconnect ? '. To bring in saved episodes too, disconnect and connect Spotify again.' : '')
              })}>
                Sync shows &amp; saved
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
              const on = all.some((s) => s.kind === c.kind && s.sourceId === c.sourceId)
              return (
                <li key={c.kind + c.sourceId} className="mf__cand">
                  <Thumb src={c.thumb} kind={c.kind} />
                  <span className="mf__epbody">
                    <span className="mf__eptitle">{c.title}</span>
                    {subscriberText(c.subscribers) && <span className="mf__subs-n small">{subscriberText(c.subscribers)}</span>}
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
        <h3>Following · {subs.length === all.length ? all.length : `${subs.length} of ${all.length}`}</h3>
        {all.length > 0 && (
          <div className="mf__bar">
            <select className="input input--sm" value={opts.kind} onChange={(e) => setOpts({ ...opts, kind: e.target.value as KindFilter })} aria-label="Filter by source">
              <option value="all">All sources</option>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_ICON[k]} {KIND_LABEL[k]}
                </option>
              ))}
            </select>
            <LinkFilterBar f={link} onChange={setLink} subs={all} />
            <select className="input input--sm" value={opts.by} onChange={(e) => setOpts({ ...opts, by: e.target.value as SubSort })} aria-label="Sort">
              <option value="name">By source, then name</option>
              <option value="latest">Latest episode first</option>
              <option value="unseen">Most new first</option>
              <option value="added">Recently followed</option>
              <option value="project">By project</option>
            </select>
          </div>
        )}
        {all.length === 0 && <p className="dim small">Nothing yet.</p>}
        {all.length > 0 && subs.length === 0 && <p className="dim small">Nothing matches these filters.</p>}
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
                  {subscriberText(s.subscribers) && <span className="mf__subs-n small">{subscriberText(s.subscribers)}</span>}
                  {isSavedHolder(s) ? (
                    <span className="small dim">
                      {s.kind === 'youtube' ? 'Videos you liked on YouTube' : 'Episodes you saved on Spotify'} · {p.list('mediaEpisodes').filter((e) => e.subId === s.id).length} under ★ Saved in New episodes
                    </span>
                  ) : (
                    <span className="small dim">
                      {KIND_LABEL[s.kind]}
                      {s.syncedFrom ? ` · synced from ${KIND_LABEL[s.syncedFrom as MediaKind] ?? s.syncedFrom}` : ''}
                      {s.latestAt ? ` · latest ${agoText(s.latestAt)}` : ''}
                      {s.checkedAt ? ` · checked ${agoText(s.checkedAt)}` : ' · not checked yet'}
                    </span>
                  )}
                  <AssignPicker sub={s} />
                </span>
                <span className="mf__epacts">
                  {!isSavedHolder(s) && (
                    <button className="mf__icon" title="Check now" aria-label={`Check ${s.title} now`} onClick={() => run(`Checking ${s.title}…`, async () => {
                      const a = await refreshSub(store.get('mediaSubs', s.id) ?? s)
                      return a ? `${a} new` : 'Nothing new'
                    })}>
                      ↻
                    </button>
                  )}
                  {!isSavedHolder(s) && (
                    <button className="mf__icon" title={s.muted ? 'Muted: click to unmute' : 'Mute: keep following, hide from New'} aria-label={s.muted ? 'Unmute' : 'Mute'} onClick={() => setMuted(s.id, !s.muted)}>
                      {s.muted ? '🔕' : '🔔'}
                    </button>
                  )}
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
