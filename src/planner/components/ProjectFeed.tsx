import { useEffect, useReducer, useRef, useState } from 'react'
import { usePlanner } from '../store'
import { hasClaudeKey } from '../claude'
import { digestSources, feedAuto, feedFor, isRefreshing, isStale, markRead, onDigestChange, refreshAll, refreshSource, setDigest, setFeedAuto, type DigestSource } from '../feed'
import { errorText } from '../ui'

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
const ago = (iso: string | null) => {
  if (!iso) return 'not checked yet'
  const h = Math.round((Date.now() - new Date(iso).getTime()) / 3600000)
  return h < 1 ? 'checked just now' : h < 24 ? `checked ${h}h ago` : `checked ${Math.round(h / 24)}d ago`
}
const canRun = () => hasClaudeKey() || (import.meta.env.DEV && localStorage.getItem('nexus.planner.digestMock') === '1')

/** Re-render when a digest starts, ends or fails. */
function useDigestTick() {
  const [, bump] = useReducer((n: number) => n + 1, 0)
  useEffect(() => onDigestChange(bump), [])
}

/**
 * The project feed: the newest updates from every link and bookmark with
 * Digest switched on, newest first, with unread dots.
 */
export function ProjectFeed({ projectId, projectIds }: { projectId: string; projectIds: string[] }) {
  usePlanner()
  useDigestTick()
  const sources = digestSources(projectIds)
  const items = feedFor(projectIds)
  const [auto, setAuto] = useState(() => feedAuto(projectId))
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [show, setShow] = useState<'unread' | 'all'>('all')
  const [srcOpen, setSrcOpen] = useState(false)
  const autoRan = useRef(false)
  const unread = items.filter((i) => !i.readAt)

  const run = async (list: DigestSource[]) => {
    if (!list.length) return
    setMsg(null)
    const r = await refreshAll(list, (d, t) => setBusy(d < t ? `Reading ${d + 1} of ${t}…` : null))
    setMsg(r.failed ? `${r.added} new · ${r.failed} site${r.failed === 1 ? '' : 's'} could not be read` : r.added ? `${r.added} new update${r.added === 1 ? '' : 's'}` : 'Nothing new.')
  }

  // Daily refresh when this project's feed is opened, if switched on.
  useEffect(() => {
    if (autoRan.current || !auto || !canRun()) return
    autoRan.current = true
    const stale = digestSources(projectIds).filter(isStale)
    if (stale.length) void run(stale)
  }, [auto]) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = show === 'unread' ? unread : items
  return (
    <div className="feed">
      <div className="feed__bar">
        <button className="btn btn--sm btn--primary" disabled={!sources.length || !!busy || !canRun()} onClick={() => run(sources)} title="Fetch the latest updates from every digested site">
          🔄 {busy ?? 'Refresh'}
        </button>
        <label className="small feed__auto" title="Refresh sites not checked in the last day when this dashboard opens">
          <input
            type="checkbox"
            checked={auto}
            onChange={(e) => {
              setFeedAuto(projectId, e.target.checked)
              setAuto(e.target.checked)
            }}
          />{' '}
          Daily
        </label>
        <div className="pl-seg pl-seg--sm">
          <button className={`pl-seg__btn ${show === 'all' ? 'is-on' : ''}`} onClick={() => setShow('all')}>All {items.length}</button>
          <button className={`pl-seg__btn ${show === 'unread' ? 'is-on' : ''}`} onClick={() => setShow('unread')}>Unread {unread.length}</button>
        </div>
        {unread.length > 0 && (
          <button className="linkbtn small" onClick={() => markRead(items)}>
            Mark all read
          </button>
        )}
      </div>
      {msg && <p className="settings__hint">{msg}</p>}
      {!canRun() && sources.length > 0 && <p className="settings__hint">Add your Claude API key in Planner → Settings to fetch updates. Claude reads each site with web fetch.</p>}
      {sources.length === 0 && (
        <p className="settings__hint">
          No sites in the feed yet. Switch on <b>📰 Digest</b> on a task’s link or a bookmark, and its site’s latest updates show up here.
        </p>
      )}
      <ul className="feed__list">
        {shown.slice(0, 60).map((i) => (
          <li key={i.id} className={`feeditem ${i.readAt ? '' : 'is-new'}`}>
            <span className="feeditem__dot" aria-label={i.readAt ? 'read' : 'unread'} />
            <div className="feeditem__main">
              <a className="feeditem__title" href={i.url} target="_blank" rel="noopener noreferrer" onClick={() => markRead([i])}>
                {i.title}
              </a>
              {i.summary && <div className="feeditem__sum small">{i.summary}</div>}
              <div className="dim small">
                {i.sourceTitle || host(i.url)}
                {i.published ? ` · ${i.published}` : ''} · fetched {new Date(i.fetchedAt).toLocaleDateString()}
              </div>
            </div>
            {!i.readAt && (
              <button className="icon-btn" title="Mark read" onClick={() => markRead([i])}>
                ✓
              </button>
            )}
          </li>
        ))}
        {sources.length > 0 && shown.length === 0 && <li className="dim small">{show === 'unread' ? 'All caught up.' : 'Nothing fetched yet. Press Refresh.'}</li>}
      </ul>
      {sources.length > 0 && (
        <>
          <button className="panel-sub panel-sub--toggle" onClick={() => setSrcOpen(!srcOpen)} aria-expanded={srcOpen}>
            📰 Digested sites {sources.length} <span className="dim">{srcOpen ? '▾' : '▸'}</span>
          </button>
          {srcOpen &&
            sources.map((s) => (
              <div key={s.id} className="feedsrc">
                <span>{s.kind === 'bookmark' ? '🔖' : '🔗'}</span>
                <div className="grow">
                  <div className="feedsrc__title">{s.title}</div>
                  <div className={`small ${s.error ? 'danger-text' : 'dim'}`}>{s.error ?? `${host(s.url)} · ${ago(s.checkedAt)}`}</div>
                </div>
                <button className="btn btn--sm" disabled={isRefreshing(s.id) || !canRun()} onClick={() => refreshSource(s).then((n) => setMsg(n ? `${n} new from ${s.title}` : `Nothing new on ${s.title}`), (e) => setMsg(errorText(e)))}>
                  {isRefreshing(s.id) ? '…' : '🔄'}
                </button>
                <button className="icon-btn" title="Stop digesting this site (its items stay)" onClick={() => setDigest(s.kind, s.id, false)}>
                  ✕
                </button>
              </div>
            ))}
        </>
      )}
    </div>
  )
}

/** The 📰 switch shown on links and bookmarks. Turning it on fetches the site once straight away. */
export function DigestToggle({ kind, id, on, projectId, title, url }: { kind: 'link' | 'bookmark'; id: string; on: boolean; projectId: string | null; title: string; url: string }) {
  useDigestTick()
  const running = isRefreshing(id)
  return (
    <button
      className={`digestbtn ${on ? 'is-on' : ''}`}
      title={on ? 'Digest on: this site’s latest updates go to the project feed. Click to stop.' : 'Digest: add this site’s latest updates to the project feed'}
      aria-pressed={on}
      onClick={() => {
        setDigest(kind, id, !on)
        if (!on && projectId && canRun()) void refreshSource({ kind, id, projectId, title: title || url, url, checkedAt: null, error: null }).catch(() => {})
      }}
    >
      📰 {running ? 'Reading…' : on ? 'Digest on' : 'Digest'}
    </button>
  )
}
