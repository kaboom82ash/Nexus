import { useState, type ReactNode } from 'react'
import { store, usePlanner } from '../store'
import { projectTree, workstreamsOf } from '../actions'
import { Empty, ProjectDot, errorText, useNav } from '../ui'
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

/* ---------------- Email ---------------- */

const meta = (l: LinkedItem) => (l.meta ?? {}) as { from?: string; fromEmail?: string; date?: string; snippet?: string; workstreamId?: string }
const mailDate = (l: LinkedItem) => String(meta(l).date ?? l.updatedAt)

export function InboxView() {
  const p = usePlanner()
  const nav = useNav()
  const [filter, setFilter] = useProjectFilter('inbox')
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<'all' | 'project' | 'task'>('all')
  const term = q.trim().toLowerCase()
  const all = p.list('links').filter((l) => l.kind === 'email' && l.projectId)
  const counts: Record<string, number> = {}
  for (const l of all) counts[l.projectId!] = (counts[l.projectId!] ?? 0) + 1
  const shown = all
    .filter((l) => kind === 'all' || (kind === 'task' ? !!l.taskId : !l.taskId))
    .filter((l) => !term || `${l.title} ${meta(l).from ?? ''} ${meta(l).fromEmail ?? ''} ${meta(l).snippet ?? ''}`.toLowerCase().includes(term))
    .sort((a, b) => mailDate(b).localeCompare(mailDate(a)))
  const projects = shownProjects(filter, (id) => shown.some((l) => l.projectId === id))

  const row = (l: LinkedItem) => {
    const m = meta(l)
    const t = l.taskId ? p.get('tasks', l.taskId) : undefined
    return (
      <div key={l.id} className="mailrow mailrow--compact">
        <a className="mailrow__main" href={l.url} target="_blank" rel="noreferrer">
          <div className="mailrow__subject">{l.title || '(no subject)'}</div>
          <div className="mailrow__meta">
            {m.from ?? ''}
            {m.date ? ` · ${new Date(m.date).toLocaleDateString()}` : ''}
          </div>
        </a>
        {t && (
          <button className="linkbtn small" onClick={() => nav.openTask(t.id)} title="Open the task">
            ✅ {t.title}
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="view hub">
      <div className="view__head">
        <h2>📧 Email by project</h2>
        <Search value={q} onChange={setQ} placeholder="Search subject or sender" />
      </div>
      <p className="settings__hint">Emails you tagged to a project (📌 in a project’s Email tile) or linked to a task, arranged by project and workstream. Only links are kept; the mail stays in Gmail.</p>
      <ProjectFilterChips value={filter} onChange={setFilter} counts={counts} />
      <div className="pl-seg pl-seg--sm" role="group" aria-label="Which emails">
        {(
          [
            ['all', 'All'],
            ['project', '📌 Tagged to project'],
            ['task', '✅ On tasks'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} className={`pl-seg__btn ${kind === k ? 'is-on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {label}
          </button>
        ))}
      </div>
      {projects.length === 0 && (
        <Empty icon="📧" title={all.length ? 'Nothing matches' : 'No tagged email yet'}>
          {all.length ? 'Try another project or search.' : 'Open a project’s Email tile and tap 📌 on a message, or link emails to a task.'}
        </Empty>
      )}
      {projects.map((pr) => {
        const mine = shown.filter((l) => l.projectId === pr.id)
        const tagged = mine.filter((l) => !l.taskId)
        const streams = workstreamsOf(pr.id)
        const byWs = streams.map((w) => ({ w, items: mine.filter((l) => l.taskId && p.get('tasks', l.taskId)?.workstreamId === w.id) })).filter((x) => x.items.length)
        const loose = mine.filter((l) => l.taskId && !streams.some((w) => w.id === p.get('tasks', l.taskId!)?.workstreamId))
        return (
          <ProjectBlock key={pr.id} pr={pr} count={mine.length}>
            {mine.length === 0 && <p className="small dim">No emails here.</p>}
            {tagged.length > 0 && (
              <div className="hub__group">
                <div className="hub__ghead">📌 Tagged to the project <span className="dim small">{tagged.length}</span></div>
                {tagged.map(row)}
              </div>
            )}
            {byWs.map(({ w, items }) => (
              <div key={w.id} className="hub__group">
                <div className="hub__ghead">
                  <button className="linkbtn" onClick={() => nav.go({ name: 'workstream', id: w.id })}>
                    🧭 {w.name}
                  </button>{' '}
                  <span className="dim small">{items.length}</span>
                </div>
                {items.map(row)}
              </div>
            ))}
            {loose.length > 0 && (
              <div className="hub__group">
                <div className="hub__ghead">Other tasks <span className="dim small">{loose.length}</span></div>
                {loose.map(row)}
              </div>
            )}
          </ProjectBlock>
        )
      })}
    </div>
  )
}

/* ---------------- Bookmarks ---------------- */

export function BookmarksView() {
  const p = usePlanner()
  const [filter, setFilter] = useProjectFilter('bookmarks')
  const [q, setQ] = useState('')
  const term = q.trim().toLowerCase()
  const all = p.list('bookmarks')
  const counts: Record<string, number> = {}
  for (const b of all) counts[b.projectId] = (counts[b.projectId] ?? 0) + 1
  const matches = (id: string) => all.some((b) => b.projectId === id && (!term || `${b.title} ${b.url} ${b.notes}`.toLowerCase().includes(term)))
  const projects = shownProjects(filter, matches)
  return (
    <div className="view hub">
      <div className="view__head">
        <h2>🔖 Bookmarks</h2>
        <Search value={q} onChange={setQ} placeholder="Search bookmarks" />
      </div>
      <p className="settings__hint">Every saved page, arranged by project and workstream. Pick a project to add one there.</p>
      <ProjectFilterChips value={filter} onChange={setFilter} counts={counts} />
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
        <h2>📂 Files</h2>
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
