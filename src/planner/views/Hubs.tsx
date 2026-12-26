import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { store, usePlanner } from '../store'
import { projectTree } from '../actions'
import { Empty, ProjectDot, Segmented, errorText, useNav } from '../ui'
import { allSites, layoutNetwork } from '../siteMap'
import { ProjectFilterChips, useProjectFilter } from '../components/ProjectFilter'
import { Bookmarks } from '../components/Bookmarks'
import { PinnedFiles } from '../components/PinnedFiles'
import { ProjectFiles } from '../components/ProjectFiles'
import { openLinkedLocal } from '../components/TaskPanel'
import { fileIcon } from '../files'
import type { LinkedItem, Project } from '../types'

/**
 * Pages that gather one kind of thing from every project: tagged email,
 * bookmarks and files. Each is arranged by project (and workstream) and can be
 * filtered by project and searched.
 */

function Search({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return <input className="hub__search" type="search" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} aria-label={placeholder} />
}

function ProjectBlock({ pr, count, children }: { pr: Project; count: number; children: ReactNode }) {
  const nav = useNav()
  return (
    <section className="hub__project" style={{ ['--pc' as string]: pr.color }}>
      <header className="hub__phead">
        <button className="linkbtn" onClick={() => nav.go({ name: 'project', id: pr.id })}>
          <ProjectDot project={pr} /> <b>{pr.name}</b>
        </button>
        <span className="dim small">{count}</span>
      </header>
      {children}
    </section>
  )
}

/** Projects in sidebar order, limited by the filter. */
function shownProjects(filter: string, has: (id: string) => boolean): Project[] {
  return projectTree()
    .map((x) => x.project)
    .filter((pr) => (filter ? pr.id === filter : has(pr.id)))
}

/* ---------------- Bookmarks ---------------- */

function useVisitsTick() {
  const [, set] = useState(0)
  useEffect(() => {
    const on = () => set((n) => n + 1)
    window.addEventListener('nexus-visits', on)
    window.addEventListener('storage', on)
    return () => {
      window.removeEventListener('nexus-visits', on)
      window.removeEventListener('storage', on)
    }
  }, [])
}

/** Every site linked anywhere in the planner, drawn as a network: projects as hubs, sites sized by visits. */
function SiteNetwork({ filter, term }: { filter: string; term: string }) {
  const p = usePlanner()
  const nav = useNav()
  useVisitsTick()
  const [sel, setSel] = useState<string | null>(null)
  const sites = allSites(filter).filter((s) => !term || s.site.includes(term) || s.pages.some((pg) => `${pg.title} ${pg.url}`.toLowerCase().includes(term)))
  const W = 960
  const H = Math.max(420, Math.min(760, 260 + sites.length * 16))
  const key = sites.map((s) => `${s.site}:${s.visits}:${s.projects.join(',')}`).join('|')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const net = useMemo(() => layoutNetwork(sites, W, H), [key, H])
  const pos = new Map(net.nodes.map((n) => [n.id, n]))
  const chosen = sites.find((s) => s.site === sel) ?? null
  const top = sites.slice(0, 12)
  const maxV = Math.max(1, ...top.map((s) => s.visits))
  if (!sites.length)
    return (
      <Empty icon="🕸" title="No websites yet">
        Bookmark a page on a project or workstream, or add a web link to a task; every site shows up here.
      </Empty>
    )
  const near = (id: string) => !sel || id === `s:${sel}` || (chosen?.projects.some((pid) => `p:${pid}` === id) ?? false)
  return (
    <div className="snet">
      <div className="snet__map">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Network of ${sites.length} websites across projects`} onClick={() => setSel(null)}>
          {net.edges.map(([a, b]) => {
            const A = pos.get(a)!
            const B = pos.get(b)!
            const on = sel && b === `s:${sel}`
            return <line key={a + b} x1={A.x} y1={A.y} x2={B.x} y2={B.y} className={`snet__edge ${on ? 'is-on' : ''} ${sel && !on ? 'is-dim' : ''}`} stroke={A.color} />
          })}
          {net.nodes.map((n) => (
            <g
              key={n.id}
              className={`snet__node snet__node--${n.kind} ${near(n.id) ? '' : 'is-dim'} ${n.id === `s:${sel}` ? 'is-sel' : ''}`}
              transform={`translate(${n.x},${n.y})`}
              onClick={(e) => {
                e.stopPropagation()
                if (n.kind === 'site') setSel(n.label)
                else nav.go({ name: 'project', id: n.id.slice(2) })
              }}
              tabIndex={0}
              role="button"
              aria-label={n.kind === 'site' ? `${n.label}, ${sites.find((s) => s.site === n.label)?.visits ?? 0} visits` : `Project ${n.label}`}
              onKeyDown={(e) => e.key === 'Enter' && (n.kind === 'site' ? setSel(n.label) : nav.go({ name: 'project', id: n.id.slice(2) }))}
            >
              <circle r={n.r} fill={n.kind === 'project' ? n.color : `${n.color}33`} stroke={n.color} strokeWidth={n.kind === 'project' ? 0 : 2} />
              {n.kind === 'site' && <text className="snet__count" dy="0.35em">{sites.find((s) => s.site === n.label)?.visits || ''}</text>}
              <text className="snet__label" y={n.r + 13}>
                {n.label.length > 26 ? `${n.label.slice(0, 25)}…` : n.label}
              </text>
            </g>
          ))}
        </svg>
        <div className="small dim snet__legend">Big circles are projects (click to open). Site circles grow with your visits from Nexus; the number is the visit count. Click a site to see its pages.</div>
      </div>
      <aside className="snet__side">
        {chosen ? (
          <div className="snet__detail">
            <div className="row">
              <b className="grow">🌐 {chosen.site}</b>
              <button className="icon-btn" aria-label="Close" onClick={() => setSel(null)}>
                ✕
              </button>
            </div>
            <div className="small dim">
              {chosen.visits} visit{chosen.visits === 1 ? '' : 's'}
              {chosen.lastVisit ? ` · last ${new Date(chosen.lastVisit).toLocaleDateString()}` : ''} · {chosen.pages.length} page{chosen.pages.length === 1 ? '' : 's'}
            </div>
            <ul className="snet__pages">
              {chosen.pages.map((pg, i) => {
                const pr = p.get('projects', pg.projectId)
                const ws = pg.workstreamId ? p.get('workstreams', pg.workstreamId) : undefined
                const t = pg.taskId ? p.get('tasks', pg.taskId) : undefined
                return (
                  <li key={pg.url + i}>
                    <a href={pg.url} target="_blank" rel="noreferrer">
                      {pg.kind === 'bookmark' ? '🔖' : '🔗'} {pg.title || pg.url}
                    </a>
                    <div className="small dim">
                      {pr && (
                        <button className="linkbtn" onClick={() => nav.go({ name: 'project', id: pr.id })}>
                          <ProjectDot project={pr} /> {pr.name}
                        </button>
                      )}
                      {ws && (
                        <>
                          {' › '}
                          <button className="linkbtn" onClick={() => nav.go({ name: 'workstream', id: ws.id })}>
                            {ws.name}
                          </button>
                        </>
                      )}
                      {t && (
                        <>
                          {' › '}
                          <button className="linkbtn" onClick={() => nav.openTask(t.id)}>
                            {t.title}
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        ) : (
          <div>
            <div className="panel-sub">Most visited</div>
            <ul className="snet__bars">
              {top.map((s) => (
                <li key={s.site}>
                  <button className="snet__bar" onClick={() => setSel(s.site)} title={`${s.visits} visits · ${s.pages.length} pages · ${s.projects.length} project${s.projects.length === 1 ? '' : 's'}`}>
                    <span className="snet__barname">{s.site}</span>
                    <span className="snet__bartrack">
                      <span style={{ width: `${(s.visits / maxV) * 100}%`, background: p.get('projects', s.projects[0])?.color }} />
                    </span>
                    <span className="snet__barn">{s.visits}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="small dim">{sites.length} sites · {sites.reduce((t, s) => t + s.pages.length, 0)} pages</div>
          </div>
        )}
      </aside>
    </div>
  )
}

export function BookmarksView() {
  const p = usePlanner()
  const [filter, setFilter] = useProjectFilter('bookmarks')
  const [q, setQ] = useState('')
  const [tab, setTabState] = useState<'map' | 'list'>(() => (localStorage.getItem('nexus.planner.bookmarksTab') as 'map' | 'list') || 'map')
  const setTab = (t: 'map' | 'list') => {
    setTabState(t)
    localStorage.setItem('nexus.planner.bookmarksTab', t)
  }
  const term = q.trim().toLowerCase()
  const all = p.list('bookmarks')
  const counts: Record<string, number> = {}
  for (const s of allSites()) for (const pg of s.pages) counts[pg.projectId] = (counts[pg.projectId] ?? 0) + 1
  const matches = (id: string) => all.some((b) => b.projectId === id && (!term || `${b.title} ${b.url} ${b.notes}`.toLowerCase().includes(term)))
  const projects = shownProjects(filter, matches)
  return (
    <div className="view hub">
      <div className="view__head">
        <h2>🔖 <span className="htext">Bookmarks</span></h2>
        <Search value={q} onChange={setQ} placeholder="Search sites and pages" />
      </div>
      <p className="settings__hint">Every website tagged on a project, workstream or task, as a network. Visits are counted when you open a link from Nexus.</p>
      <ProjectFilterChips value={filter} onChange={setFilter} counts={counts} />
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'map', label: '🕸 Network' },
          { value: 'list', label: '📋 By project' },
        ]}
      />
      {tab === 'map' ? (
        <SiteNetwork filter={filter} term={term} />
      ) : (
        <>
          {projects.length === 0 && (
            <Empty icon="🔖" title={all.length ? 'Nothing matches' : 'No bookmarks yet'}>
              {all.length ? 'Try another project or search.' : 'Pick a project above to add its first bookmark.'}
            </Empty>
          )}
          {projects.map((pr) => (
            <ProjectBlock key={pr.id} pr={pr} count={all.filter((b) => b.projectId === pr.id).length}>
              <Bookmarks projectId={pr.id} query={q} grouped />
            </ProjectBlock>
          ))}
        </>
      )}
    </div>
  )
}

/* ---------------- Files ---------------- */

type FileKind = 'all' | 'pinned' | 'local' | 'gdrive' | 'onedrive'
const KIND_LABEL: Record<FileKind, string> = { all: 'All', pinned: '📌 Pinned', local: '💻 Folders & computer', gdrive: '🟢 Google Drive', onedrive: '☁️ OneDrive' }
const fileDate = (l: LinkedItem) => String(l.meta?.modified ?? l.updatedAt)

export function FilesView() {
  const p = usePlanner()
  const nav = useNav()
  const [filter, setFilter] = useProjectFilter('files')
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<FileKind>('all')
  const [err, setErr] = useState<string | null>(null)
  const term = q.trim().toLowerCase()
  const all = p.list('links').filter((l) => l.kind === 'file' && l.projectId)
  const counts: Record<string, number> = {}
  for (const l of all) counts[l.projectId!] = (counts[l.projectId!] ?? 0) + 1
  const shown = all
    .filter((l) => !filter || l.projectId === filter)
    .filter((l) => kind === 'all' || (kind === 'pinned' ? l.pinned : l.source === kind))
    .filter((l) => !term || l.title.toLowerCase().includes(term))
    .sort((a, b) => fileDate(b).localeCompare(fileDate(a)))
  const pinned = shown.filter((l) => l.pinned)
  const recent = shown.slice(0, 200)
  const projects = shownProjects(filter, (id) => recent.some((l) => l.projectId === id))
  const hasFolders = !!filter && p.list('fileSources').some((s) => s.projectId === filter)
  const open = (l: LinkedItem) => {
    setErr(null)
    if (l.url) window.open(l.url, '_blank', 'noopener')
    else if (l.source === 'local') openLinkedLocal(l).catch((e) => setErr(errorText(e)))
  }

  return (
    <div className="view hub">
      <div className="view__head">
        <h2>📂 <span className="htext">Files</span></h2>
        <Search value={q} onChange={setQ} placeholder="Search file names" />
      </div>
      <p className="settings__hint">Pinned and linked files from every project, newest first. Pick a project to also browse its connected folders.</p>
      <ProjectFilterChips value={filter} onChange={setFilter} counts={counts} />
      <div className="pl-seg pl-seg--sm" role="group" aria-label="Where the file is">
        {(Object.keys(KIND_LABEL) as FileKind[]).map((k) => (
          <button key={k} className={`pl-seg__btn ${kind === k ? 'is-on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {KIND_LABEL[k]}
          </button>
        ))}
      </div>
      {err && <p className="widget__error">{err}</p>}
      {pinned.length > 0 && (
        <section className="card hub__pinned">
          <PinnedFiles links={pinned} showProject={!filter} title="📌 Pinned files" />
        </section>
      )}
      {kind !== 'pinned' && (
        <>
          <div className="panel-sub">🕘 Recent files</div>
          {projects.length === 0 && (
            <Empty icon="📂" title={all.length ? 'Nothing matches' : 'No linked files yet'}>
              {all.length ? 'Try another project, place or search.' : 'Pin files in a project’s Files tile, or link files to tasks.'}
            </Empty>
          )}
          {projects.map((pr) => {
            const mine = recent.filter((l) => l.projectId === pr.id)
            return (
              <ProjectBlock key={pr.id} pr={pr} count={mine.length}>
                {mine.map((l) => {
                  const t = l.taskId ? p.get('tasks', l.taskId) : undefined
                  const w = t ? p.get('workstreams', t.workstreamId) : undefined
                  return (
                    <div key={l.id} className="frow">
                      <span className="frow__icon">{fileIcon(l.title, !!l.meta?.folder)}</span>
                      <button className="frow__name" onClick={() => open(l)} title="Open">
                        {l.title}
                      </button>
                      {t && (
                        <button className="linkbtn small" onClick={() => nav.openTask(t.id)} title={w ? `${w.name} › ${t.title}` : t.title}>
                          ✅ {t.title}
                        </button>
                      )}
                      <span className="frow__meta">{new Date(fileDate(l)).toLocaleDateString()}</span>
                      <button
                        className={`icon-btn ${l.pinned ? 'is-on' : ''}`}
                        title={l.pinned ? 'Unpin' : 'Pin'}
                        aria-label={l.pinned ? `Unpin ${l.title}` : `Pin ${l.title}`}
                        onClick={() => store.patch('links', l.id, { pinned: !l.pinned }, l.pinned ? 'Unpinned file' : 'Pinned file')}
                      >
                        📌
                      </button>
                    </div>
                  )
                })}
              </ProjectBlock>
            )
          })}
        </>
      )}
      {hasFolders && kind !== 'pinned' && (
        <>
          <div className="panel-sub">📁 {p.get('projects', filter)?.name} folders</div>
          <section className="card">
            <ProjectFiles projectId={filter} noPinned />
          </section>
        </>
      )}
    </div>
  )
}
