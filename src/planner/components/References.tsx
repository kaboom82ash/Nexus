import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { newId, store, usePlanner } from '../store'
import { logActivity, touchTask } from '../actions'
import { useNav } from '../ui'
import { LinkRow } from './TaskPanel'
import { PreviewRow, TaskDocs, tasksWithDocs } from './WsFiles'
import { LinkFilePicker, webLink, type PickedFile } from './LinkFile'
import { ProjectFiles } from './ProjectFiles'
import { DigestToggle } from './ProjectFeed'
import { WebPromptDialog, host, normalizeUrl } from './Bookmarks'
import { NOTE_APPS, NOTE_LABEL, detectNoteApp, isNoteLink, safeNoteUrl, type NoteApp } from './NoteLinks'
import { isMediaLink } from '../media'
import type { Bookmark, LinkedItem } from '../types'

/**
 * References: one list of everything a project, workstream or task points to:
 * files and folders, web pages (links and bookmarks), and notes or recordings
 * (OneNote, Evernote, Otter). Filter by type, search, and pin or digest any
 * item. Emails stay in their own list because they need triage.
 * Only references are stored, never file contents.
 */

export type RefScope = { projectIds: string[]; workstreamId?: string; taskId?: string }
export type RefType = 'file' | 'web' | 'note'
type Filter = 'all' | 'pinned' | RefType
interface RefItem {
  key: string
  type: RefType
  title: string
  at: string
  pinned: boolean
  where: string
  /** Comes from the workstream or project above (shown, not removable here). */
  inherited: boolean
  link?: LinkedItem
  bookmark?: Bookmark
}

const TYPE_LABEL: Record<Filter, string> = { all: 'All', pinned: '📌 Pinned', file: '📎 Files & folders', web: '🔗 Web pages', note: '📓 Notes & recordings' }

function linkType(l: LinkedItem): RefType | null {
  if (l.kind === 'file') return 'file'
  if (l.kind === 'url') return isNoteLink(l) ? 'note' : 'web'
  return null
}

/** Everything in scope, newest first (pinned items first). */
export function referencesFor(scope: RefScope, only?: RefType[]): RefItem[] {
  const ids = new Set(scope.projectIds)
  const tasks = store.list('tasks')
  const task = scope.taskId ? store.get('tasks', scope.taskId) : undefined
  const wsId = scope.workstreamId ?? task?.workstreamId
  const wsTaskIds = wsId ? new Set(tasks.filter((t) => t.workstreamId === wsId).map((t) => t.id)) : null
  const name = (kind: 'tasks' | 'workstreams' | 'projects', id?: string | null) => (id ? (store.get(kind as 'tasks', id) as { title?: string; name?: string } | undefined) : undefined)
  const whereOf = (projectId: string | null, wsIdOf: string | null | undefined, taskId: string | null) => {
    const parts: string[] = []
    if (scope.projectIds.length > 1 && projectId) parts.push(name('projects', projectId)?.name ?? '')
    if (!scope.workstreamId && !scope.taskId && wsIdOf) parts.push(name('workstreams', wsIdOf)?.name ?? '')
    if (taskId && taskId !== scope.taskId) parts.push(`↳ ${name('tasks', taskId)?.title ?? 'task'}`)
    return parts.filter(Boolean).join(' › ')
  }
  const out: RefItem[] = []
  for (const l of store.list('links')) {
    const type = linkType(l)
    if (!type) continue
    // A section limited to some types leaves out the others, and videos and podcasts (Media & feeds has those).
    if (only && (!only.includes(type) || isMediaLink(l))) continue
    const lws = (l.taskId ? tasks.find((t) => t.id === l.taskId)?.workstreamId : (l.meta.workstreamId as string | undefined)) ?? null
    let inScope = false
    let inherited = false
    if (scope.taskId) {
      if (l.taskId === scope.taskId) inScope = true
      else if (!l.taskId && l.projectId === task?.projectId && (!l.meta.workstreamId || l.meta.workstreamId === wsId) && l.pinned) {
        // Pinned references of its workstream and project come along.
        inScope = inherited = true
      }
    } else if (scope.workstreamId) {
      inScope = (!l.taskId && l.meta.workstreamId === scope.workstreamId) || (!!l.taskId && !!wsTaskIds?.has(l.taskId))
    } else inScope = !!l.projectId && ids.has(l.projectId)
    if (!inScope) continue
    out.push({ key: `l:${l.id}`, type, title: l.title, at: l.updatedAt, pinned: !!l.pinned, where: inherited ? (l.meta.workstreamId ? 'From its workstream' : 'From its project') : whereOf(l.projectId, lws, l.taskId), inherited, link: l })
  }
  for (const b of only && !only.includes('web') ? [] : store.list('bookmarks')) {
    let inScope = false
    let inherited = false
    if (scope.taskId) {
      inScope = inherited = b.projectId === task?.projectId && (b.workstreamId === wsId || !b.workstreamId)
    } else if (scope.workstreamId) inScope = b.workstreamId === scope.workstreamId
    else inScope = ids.has(b.projectId)
    if (!inScope) continue
    out.push({
      key: `b:${b.id}`,
      type: 'web',
      title: b.title || host(b.url),
      at: b.updatedAt,
      pinned: !!b.pinned,
      where: inherited ? (b.workstreamId ? 'From its workstream' : 'From its project') : whereOf(b.projectId, b.workstreamId, null),
      inherited,
      bookmark: b,
    })
  }
  return out.sort((a, b) => Number(a.inherited) - Number(b.inherited) || Number(b.pinned) - Number(a.pinned) || b.at.localeCompare(a.at))
}

function BookmarkRow({ b, onRun, removable }: { b: Bookmark; onRun: () => void; removable: boolean }) {
  return (
    <div className="linkrow">
      <span className="linkrow__icon">🔖</span>
      <a className="linkrow__main" href={b.url} target="_blank" rel="noopener noreferrer" title={b.url}>
        <div className="linkrow__title">{b.title || host(b.url)}</div>
        <div className="linkrow__sub">
          {host(b.url)}
          {b.prompt ? ` · ✨ ${b.prompt.replace(/\n+/g, ' ').slice(0, 60)}` : ''}
        </div>
      </a>
      <button className={`btn btn--sm ${b.prompt ? 'btn--primary' : ''}`} onClick={onRun} title={b.prompt ? 'Run this page’s prompt with Claude' : 'Ask Claude to get something from this page'}>
        ✨ {b.prompt ? 'Run' : 'Ask'}
      </button>
      <DigestToggle kind="bookmark" id={b.id} on={!!b.digest} projectId={b.projectId} title={b.title} url={b.url} />
      <button className={`icon-btn ${b.pinned ? 'is-on' : ''}`} title={b.pinned ? 'Unpin' : 'Pin'} onClick={() => store.patch('bookmarks', b.id, { pinned: !b.pinned }, b.pinned ? 'Unpinned' : 'Pinned')}>
        📌
      </button>
      {removable && (
        <button className="icon-btn" title="Remove" aria-label={`Remove ${b.title}`} onClick={() => store.remove('bookmarks', b.id, `Removed ${b.title || 'bookmark'}`)}>
          ✕
        </button>
      )}
    </div>
  )
}

type Adding = null | 'file' | 'web' | 'note' | 'folders'

export function References({ scope, title, only }: { scope: RefScope; title?: ReactNode; /** Only these types (a Files or Bookmarks section). */ only?: RefType[] }) {
  usePlanner()
  const nav = useNav()
  const types: RefType[] = only ?? ['file', 'web', 'note']
  const key = `nexus.planner.refFilter.${scope.taskId ? 'task' : scope.workstreamId ? 'ws' : 'project'}${only ? `.${only.join('-')}` : ''}`
  const [filter, setFilterState] = useState<Filter>(() => {
    const f = (localStorage.getItem(key) as Filter) || 'all'
    return f === 'all' || f === 'pinned' || types.includes(f) ? f : 'all'
  })
  const setFilter = (f: Filter) => {
    setFilterState(f)
    localStorage.setItem(key, f)
  }
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState<Adding>(null)
  const [run, setRun] = useState<{ projectId: string; workstreamId?: string; bookmarkId?: string } | null>(null)
  const [all, setAll] = useState(false)
  const task = scope.taskId ? store.get('tasks', scope.taskId) : undefined
  const ws = scope.workstreamId ? store.get('workstreams', scope.workstreamId) : undefined
  const projectId = task?.projectId ?? ws?.projectId ?? scope.projectIds[0]

  const items = referencesFor(scope, only)
  const counts: Record<Filter, number> = { all: items.length, pinned: items.filter((i) => i.pinned).length, file: 0, web: 0, note: 0 }
  for (const i of items) counts[i.type]++
  const term = q.trim().toLowerCase()
  const shown = items
    .filter((i) => filter === 'all' || (filter === 'pinned' ? i.pinned : i.type === filter))
    .filter((i) => !term || `${i.title} ${i.link?.url ?? ''} ${i.bookmark?.url ?? ''} ${i.where}`.toLowerCase().includes(term))
  const limited = all ? shown : shown.slice(0, 12)
  const docs = task || !types.includes('file') ? [] : tasksWithDocs(store.list('tasks').filter((t) => (ws ? t.workstreamId === ws.id : scope.projectIds.includes(t.projectId))))
  const folderCount = store.list('fileSources').filter((s) => scope.projectIds.includes(s.projectId)).length

  /** Save a picked file, folder, link or note at this scope. */
  const save = (f: PickedFile, what: string) => {
    store.transact(`Linked “${f.title}”`, () => {
      store.put('links', {
        ...f,
        id: newId(),
        updatedAt: new Date().toISOString(),
        taskId: task?.id ?? null,
        projectId,
        pinned: false,
        meta: { ...f.meta, ...(ws ? { workstreamId: ws.id } : {}) },
      })
      if (task) {
        logActivity(task.projectId, task.id, `Linked ${what} “${f.title}”`)
        touchTask(task.id)
      }
    })
    setAdding(null)
  }

  return (
    <div className="refs">
      {title}
      <div className="refs__bar">
        <div className="chips refs__filters" role="group" aria-label="Show">
          {(['all', 'pinned', ...(types.length > 1 ? types : [])] as Filter[]).map((f) =>
            f !== 'all' && !counts[f] && filter !== f ? null : (
              <button key={f} className={`chip chip--btn ${filter === f ? 'is-on' : ''}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {TYPE_LABEL[f]} <span className="dim">{counts[f]}</span>
              </button>
            ),
          )}
        </div>
        {items.length > 5 && <input className="refs__search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search references" />}
      </div>
      {shown.length === 0 && !(docs.length && !items.length) && (
        <p className="settings__hint">
          {items.length
            ? 'Nothing matches.'
            : only && !only.includes('web')
              ? 'No files yet. Link a file or folder below.'
              : only && !only.includes('file')
                ? 'No bookmarks yet. Add a web page, or a OneNote, Evernote or Otter link below.'
                : 'Nothing here yet. Add a file or folder, a web page, or a OneNote, Evernote or Otter link below.'}
        </p>
      )}
      {!task && (filter === 'all' || filter === 'file') && !term && (
        <div className="refs__docs">
          <TaskDocs tasks={docs} />
        </div>
      )}
      <div className="refs__list">
        {limited.map((i) => (
          <div key={i.key} className={`refs__item refs__item--${i.type} ${i.inherited ? 'is-inherited' : ''}`}>
            {i.link ? (
              i.type === 'file' || i.type === 'web' ? (
                <PreviewRow link={i.link}>
                  <LinkRow link={i.link} onRemove={i.inherited ? undefined : () => store.remove('links', i.link!.id, 'Removed reference')} />
                </PreviewRow>
              ) : (
                <LinkRow link={i.link} onRemove={i.inherited ? undefined : () => store.remove('links', i.link!.id, 'Removed reference')} />
              )
            ) : (
              <BookmarkRow b={i.bookmark!} removable={!i.inherited} onRun={() => setRun({ projectId: i.bookmark!.projectId, workstreamId: i.bookmark!.workstreamId ?? undefined, bookmarkId: i.bookmark!.id })} />
            )}
            {i.where && (
              <span className="refs__where small dim">
                {i.link?.taskId && i.link.taskId !== scope.taskId ? (
                  <button className="linkbtn small" onClick={() => nav.openTask(i.link!.taskId!)}>
                    {i.where}
                  </button>
                ) : (
                  i.where
                )}
              </span>
            )}
          </div>
        ))}
      </div>
      {shown.length > 12 && (
        <button className="linkbtn small" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${shown.length}`}
        </button>
      )}
      <div className="row wrap refs__add">
        <span className="small dim">Add</span>
        {(
          [
            ['file', '📎 File or folder'],
            ['web', '🔗 Web page'],
            ['note', '📓 Note or recording'],
            ...(!task ? [['folders', `📂 Project folders${folderCount ? ` (${folderCount})` : ''}`]] : []),
          ] as [Adding, string][]
        )
          .filter(([k]) => types.includes((k === 'folders' ? 'file' : k) as RefType))
          .map(([k, label]) => (
          <button key={k} className={`btn btn--sm ${adding === k ? 'btn--primary' : ''}`} aria-expanded={adding === k} onClick={() => setAdding(adding === k ? null : k)}>
            {label}
          </button>
        ))}
        {!task && types.includes('web') && (
          <button className="btn btn--sm" onClick={() => setRun({ projectId, workstreamId: ws?.id })} title="Ask Claude to read these pages or search the web">
            ✨ Ask Claude
          </button>
        )}
      </div>
      {adding === 'file' && <LinkFilePicker projectId={projectId} folders modes={['project', 'local', 'gdrive', 'onedrive', 'url']} onPick={(f) => save({ ...f, kind: 'file' }, f.meta.folder ? 'folder' : 'file')} />}
      {adding === 'web' && <WebAdder onAdd={(url, title) => {
        if (task) save({ ...webLink(url, title || undefined), kind: 'url' }, 'web page')
        else {
          // Pages for a project or workstream are kept as bookmarks, so Claude can run prompts on them.
          const max = store.list('bookmarks').filter((b) => b.projectId === projectId).reduce((m, b) => Math.max(m, b.sortOrder), 0)
          store.put('bookmarks', { id: newId(), updatedAt: new Date().toISOString(), projectId, workstreamId: ws?.id ?? null, title: title || host(url), url, notes: '', prompt: null, allowSearch: false, lastRunAt: null, pinned: false, sortOrder: max + 1 }, `Saved ${title || host(url)}`)
          setAdding(null)
        }
      }} />}
      {adding === 'note' && <NoteAdder fallback={task?.title ?? ws?.name ?? ''} onAdd={(f) => save(f, 'note')} />}
      {adding === 'folders' && (
        <>
          <p className="settings__hint">Connect a folder on this computer, in Google Drive or in OneDrive, then browse and open its files here.</p>
          <ProjectFiles projectId={projectId} noPinned />
        </>
      )}
      {run && createPortal(<WebPromptDialog projectId={run.projectId} workstreamId={run.workstreamId} bookmarkId={run.bookmarkId} onClose={() => setRun(null)} />, document.body)}
    </div>
  )
}

function WebAdder({ onAdd }: { onAdd: (url: string, title: string) => void }) {
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const u = normalizeUrl(url)
  const add = () => {
    if (!u) return
    onAdd(u, title.trim())
    setUrl('')
    setTitle('')
  }
  return (
    <div className="row wrap refs__form">
      <input className="grow" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} aria-label="Web address" autoFocus />
      <input placeholder="Name (optional)" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} aria-label="Name" />
      <button className="btn btn--sm btn--primary" disabled={!u} onClick={add}>
        Add
      </button>
    </div>
  )
}

function NoteAdder({ fallback, onAdd }: { fallback: string; onAdd: (f: PickedFile) => void }) {
  const [app, setApp] = useState<NoteApp>('onenote')
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const info = NOTE_APPS.find((a) => a.value === app)!
  const ok = safeNoteUrl(url)
  const add = () => {
    if (!ok) return
    const u = url.trim()
    onAdd({ kind: 'url', source: 'web', externalId: u, title: title.trim() || `${NOTE_LABEL[app]} ${fallback}`.trim(), url: u, meta: { app } })
  }
  return (
    <div className="refs__form">
      <div className="linkfile__modes" role="tablist">
        {NOTE_APPS.map((a) => (
          <button key={a.value} role="tab" aria-selected={app === a.value} className={`linkfile__mode ${app === a.value ? 'is-on' : ''}`} onClick={() => setApp(a.value)}>
            <span className="linkfile__icon">{a.icon}</span>
            {a.label}
          </button>
        ))}
      </div>
      <p className="small dim">{info.hint}</p>
      <div className="row wrap">
        <input
          className="grow"
          placeholder={info.example}
          value={url}
          onChange={(e) => {
            setUrl(e.target.value)
            const found = detectNoteApp(e.target.value)
            if (found) setApp(found)
          }}
          onKeyDown={(e) => e.key === 'Enter' && add()}
          aria-label="Link"
        />
        <input placeholder="Name (optional)" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="btn btn--sm btn--primary" disabled={!ok} onClick={add}>
          Link
        </button>
      </div>
    </div>
  )
}

/** Count of references in scope (for tile badges). */
export const referenceCount = (scope: RefScope) => referencesFor(scope).filter((i) => !i.inherited).length
