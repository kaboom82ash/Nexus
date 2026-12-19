import { useState } from 'react'
import { store, newId, usePlanner } from '../store'
import {
  addTaskDependency,
  deleteTask,
  ensureContact,
  openPrereqs,
  removeTaskDependency,
  taskDependents,
  taskPrereqs,
  wsRelations,
  linkTaskRoutine,
  logActivity, touchTask,
  moveTask,
  setTaskRepeat,
  sortedProjects,
  toggleDone,
  workstreamsOf,
} from '../actions'
import { formatHours } from '../dates'
import {
  googleMock,
  GoogleAuthNeeded,
  relatedEvents,
  searchThreads,
  getThread,
  type ThreadSummary,
} from '../google'
import { scheduleSoon } from '../scheduleOps'
import { bookSlot, slotLabel } from '../slots'
import { SlotPlanner } from './SlotPlanner'
import { TaskOutputCard, hasOutputFile } from './TaskOutput'
import { TaskRoutineCard } from './TaskRoutine'
import { CADENCE_LABEL } from '../types'
import { wsColor } from './WsStyle'
import { TimerButton, stopTimerUI } from './Timer'
import { InlineText, Segmented, errorText, useAsync, useNav } from '../ui'
import { fileIcon, openLocal, openLocalFileRef } from '../files'
import { FolderPeek, LinkFilePicker, webLink, type PickedFile } from './LinkFile'
import { DigestToggle } from './ProjectFeed'
import { TaskWorkTime } from './WorkTime'
import { TaskReminders } from './Notifications'
import { NOTE_ICON, NOTE_LABEL, NotesTab, isNoteLink, type NoteApp } from './NoteLinks'
import type { LinkedItem, Task } from '../types'

type Tab = 'links' | 'notes' | 'emails' | 'files' | 'deps' | 'contacts' | 'calendar' | 'activity'
const TAB_KEY = 'nexus.planner.panelTab'
type Sec = 'all' | 'details' | 'when' | 'output' | 'routine' | 'checklist' | 'notes' | 'related'
const SEC_KEY = 'nexus.planner.panelSec'

export function composeUrl(to: string[], subject: string, body = ''): string {
  const u = new URL('https://mail.google.com/mail/')
  u.searchParams.set('view', 'cm')
  u.searchParams.set('fs', '1')
  if (to.length) u.searchParams.set('to', to.join(','))
  u.searchParams.set('su', subject)
  if (body) u.searchParams.set('body', body)
  return u.toString()
}

export function linkThread(task: Task, t: ThreadSummary) {
  store.transact(`Linked email “${t.subject}”`, () => {
    store.put('links', {
      id: newId(),
      updatedAt: new Date().toISOString(),
      taskId: task.id,
      projectId: task.projectId,
      kind: 'email',
      source: 'gmail',
      externalId: t.id,
      title: t.subject,
      url: t.url,
      meta: { from: t.from, fromEmail: t.fromEmail, date: t.date, snippet: t.snippet, attachments: t.attachments },
      pinned: false,
    })
    logActivity(task.projectId, task.id, `Linked email “${t.subject}”`)
    touchTask(task.id)
  })
}

function AuthHint({ error, retry, what }: { error: unknown; retry: () => void; what: string }) {
  if (!error) return null
  if (error instanceof GoogleAuthNeeded) {
    return (
      <p className="settings__hint">
        {what} is not connected.{' '}
        <button className="btn btn--sm btn--primary" onClick={retry}>
          Connect
        </button>
      </p>
    )
  }
  return <p className="widget__error">{errorText(error)}</p>
}

/** Open a linked file that has no web address: a file on this computer or in a connected folder. */
export async function openLinkedLocal(link: LinkedItem) {
  if (link.externalId.startsWith('f:')) return openLocalFileRef(link.externalId)
  const src = link.meta.sourceId ? store.get('fileSources', String(link.meta.sourceId)) : undefined
  if (!src) throw new Error('The folder this file was in is no longer connected.')
  await openLocal(src, { key: link.externalId, source: 'local', sourceId: src.id, name: link.title, ref: link.externalId, mimeType: String(link.meta.mimeType ?? ''), size: null, modified: null, url: null, isFolder: false })
}

const SOURCE_LABEL: Record<string, string> = { local: 'This computer', gdrive: 'Google Drive', onedrive: 'OneDrive', web: 'Web', gmail: 'Gmail', calendar: 'Calendar' }

export function LinkRow({ link, onRemove }: { link: LinkedItem; onRemove?: () => void }) {
  const [err, setErr] = useState<string | null>(null)
  const [peek, setPeek] = useState(false)
  const isFolder = link.kind === 'file' && !!link.meta.folder
  const noteApp = isNoteLink(link) ? (link.meta.app as NoteApp) : null
  const icon = noteApp
    ? NOTE_ICON[noteApp]
    : link.kind === 'email' ? '✉️' : link.kind === 'event' ? '📆' : link.kind === 'url' ? '🔗' : fileIcon(link.title, isFolder)
  const sub = noteApp
    ? `${NOTE_LABEL[noteApp]} · ${link.url.startsWith('http') ? link.url.replace(/^https?:\/\//, '').slice(0, 40) : 'opens in the app'}`
    : isFolder
    ? `Folder · ${link.meta.sourceId ? 'project folder' : SOURCE_LABEL[link.source] ?? link.source} · click to see inside`
    : link.kind === 'email'
      ? `${(link.meta.from as string) ?? ''} · ${link.meta.date ? new Date(link.meta.date as string).toLocaleDateString() : ''}`
      : link.source === 'local' && link.meta.sourceId
        ? `Project folder${link.meta.size ? ` · ${Math.max(1, Math.round(Number(link.meta.size) / 1024))} KB` : ''}`
        : SOURCE_LABEL[link.source] ?? link.source
  return (
    <>
    <div className={`linkrow ${isFolder ? 'linkrow--folder' : ''}`}>
      <span className="linkrow__icon">{icon}</span>
      <a
        className="linkrow__main"
        href={isFolder ? undefined : link.url || undefined}
        target="_blank"
        rel="noreferrer"
        aria-expanded={isFolder ? peek : undefined}
        onClick={(e) => {
          if (isFolder) {
            e.preventDefault()
            setPeek(!peek)
            return
          }
          if (link.url) return
          e.preventDefault()
          if (link.source === 'local') openLinkedLocal(link).then(() => setErr(null), (x) => setErr(errorText(x)))
        }}
      >
        <div className="linkrow__title">{link.title}</div>
        <div className="linkrow__sub">{err ?? sub}</div>
      </a>
      {link.kind === 'url' && link.url && !noteApp && <DigestToggle kind="link" id={link.id} on={!!link.meta.digest} projectId={link.projectId} title={link.title} url={link.url} />}
      <button
        className={`icon-btn ${link.pinned ? 'is-on' : ''}`}
        title={link.pinned ? 'Unpin' : 'Pin'}
        onClick={() => store.patch('links', link.id, { pinned: !link.pinned }, link.pinned ? 'Unpinned' : 'Pinned')}
      >
        📌
      </button>
      {onRemove && (
        <button className="icon-btn" title="Unlink" onClick={onRemove}>
          ✕
        </button>
      )}
    </div>
    {isFolder && peek && <FolderPeek link={link} />}
    </>
  )
}

function EmailsTab({ task }: { task: Task }) {
  const p = usePlanner()
  const links = p.list('links').filter((l) => l.taskId === task.id && l.kind === 'email')
  const contacts = task.contactIds.map((id) => p.get('contacts', id)).filter(Boolean)
  const emails = contacts.flatMap((c) => c!.emails)
  const project = p.get('projects', task.projectId)
  const words = task.title.replace(/[^\w\s]/g, ' ').split(/\s+/).filter((w) => w.length > 3).slice(0, 4)
  const defaultQ = [
    words.length ? `(${words.join(' OR ')})` : '',
    emails.length ? `{${emails.map((e) => `from:${e} to:${e}`).join(' ')}}` : '',
  ]
    .filter(Boolean)
    .join(' OR ') || project?.name || task.title
  const [q, setQ] = useState(defaultQ)
  const [interactive, setInteractive] = useState(false)
  const res = useAsync(() => searchThreads(q, 8, interactive), [q, interactive])
  const linkedIds = new Set(links.map((l) => l.externalId))

  return (
    <div>
      {links.length === 0 && <p className="settings__hint">No emails linked yet. Pick one below.</p>}
      {links.map((l) => (
        <LinkRow key={l.id} link={l} onRemove={() => store.remove('links', l.id, 'Unlinked email')} />
      ))}
      <div className="panel-sub">Suggested emails</div>
      <input
        className="grow"
        defaultValue={q}
        onKeyDown={(e) => e.key === 'Enter' && setQ((e.target as HTMLInputElement).value)}
        placeholder="Gmail search — press Enter"
      />
      {googleMock() && <p className="settings__hint">Sample emails until a Google Client ID is set.</p>}
      <AuthHint error={res.error} retry={() => setInteractive(true)} what="Gmail" />
      {res.loading && <p className="settings__hint">Searching…</p>}
      {res.data
        ?.filter((t) => !linkedIds.has(t.id))
        .map((t) => (
          <div key={t.id} className="mailrow mailrow--compact">
            <a href={t.url} target="_blank" rel="noreferrer" className="mailrow__main">
              <div className="mailrow__subject">{t.subject}</div>
              <div className="mailrow__meta">
                {t.from} · {new Date(t.date).toLocaleDateString()}
              </div>
            </a>
            <button className="btn btn--sm" onClick={() => linkThread(task, t)}>
              Link
            </button>
          </div>
        ))}
    </div>
  )
}

function ContactsTab({ task }: { task: Task }) {
  const p = usePlanner()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const contacts = task.contactIds.map((id) => p.get('contacts', id)).filter(Boolean)
  // People from linked emails, as one-click suggestions.
  const fromEmails = new Map<string, string>()
  for (const l of p.list('links')) {
    if (l.taskId === task.id && l.kind === 'email' && l.meta.fromEmail) {
      fromEmails.set(String(l.meta.fromEmail), String(l.meta.from ?? l.meta.fromEmail))
    }
  }
  const linkedEmails = new Set(contacts.flatMap((c) => c!.emails.map((e) => e.toLowerCase())))
  const add = (n: string, e?: string) => {
    if (!n.trim()) return
    store.transact(`Added ${n} to task`, () => {
      const c = ensureContact(n, e || undefined)
      if (!task.contactIds.includes(c.id)) store.patch('tasks', task.id, { contactIds: [...task.contactIds, c.id] })
    })
  }
  return (
    <div>
      {contacts.map((c) => (
        <div key={c!.id} className="contactrow">
          <div className="contactrow__avatar">{c!.name.slice(0, 1).toUpperCase()}</div>
          <div className="grow">
            <div className="contactrow__name">{c!.name}</div>
            <div className="contactrow__sub">
              {[c!.emails[0], c!.phone, c!.company].filter(Boolean).join(' · ') || 'No email yet'}
            </div>
          </div>
          {c!.emails[0] && (
            <a className="btn btn--sm" href={composeUrl(c!.emails, `Follow up: ${task.title}`)} target="_blank" rel="noreferrer">
              ✉ Draft
            </a>
          )}
          <button
            className="icon-btn"
            title="Remove from task"
            onClick={() => store.patch('tasks', task.id, { contactIds: task.contactIds.filter((x) => x !== c!.id) }, 'Removed contact')}
          >
            ✕
          </button>
        </div>
      ))}
      {[...fromEmails].filter(([e]) => !linkedEmails.has(e.toLowerCase())).length > 0 && (
        <>
          <div className="panel-sub">From linked emails</div>
          {[...fromEmails]
            .filter(([e]) => !linkedEmails.has(e.toLowerCase()))
            .map(([e, n]) => (
              <button key={e} className="chip chip--btn" onClick={() => add(n, e)}>
                + {n}
              </button>
            ))}
        </>
      )}
      <div className="panel-sub">Add a person</div>
      <div className="row">
        <input
          list="pl-contacts"
          placeholder="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              add(name, email)
              setName('')
              setEmail('')
            }
          }}
        />
        <input placeholder="Email (optional)" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button
          className="btn btn--sm"
          onClick={() => {
            add(name, email)
            setName('')
            setEmail('')
          }}
        >
          Add
        </button>
      </div>
      <datalist id="pl-contacts">
        {p.list('contacts').map((c) => (
          <option key={c.id} value={c.name} />
        ))}
      </datalist>
    </div>
  )
}

function linkToTask(task: Task, l: PickedFile, what = 'file') {
  store.transact(`Linked “${l.title}”`, () => {
    store.put('links', {
      ...l,
      id: newId(),
      updatedAt: new Date().toISOString(),
      taskId: task.id,
      projectId: task.projectId,
      pinned: false,
    })
    logActivity(task.projectId, task.id, `Linked ${what} “${l.title}”`)
    touchTask(task.id)
  })
}

function FilesTab({ task }: { task: Task }) {
  const p = usePlanner()
  const links = p.list('links').filter((l) => l.taskId === task.id && l.kind === 'file')
  const attachments = p
    .list('links')
    .filter((l) => l.taskId === task.id && l.kind === 'email')
    .flatMap((l) => ((l.meta.attachments as { name: string }[]) ?? []).map((a) => ({ ...a, url: l.url, from: l.title })))
  return (
    <div>
      {links.length === 0 && attachments.length === 0 && <p className="settings__hint">No files or folders linked yet. Link one from a project folder, this computer, Google Drive or OneDrive.</p>}
      {links.map((l) => (
        <LinkRow key={l.id} link={l} onRemove={() => store.remove('links', l.id, 'Unlinked file')} />
      ))}
      {attachments.length > 0 && (
        <>
          <div className="panel-sub">Attachments in linked emails</div>
          {attachments.map((a, i) => (
            <a key={i} className="linkrow" href={a.url} target="_blank" rel="noreferrer">
              <span className="linkrow__icon">{fileIcon(a.name, false)}</span>
              <span className="linkrow__main">
                <div className="linkrow__title">{a.name}</div>
                <div className="linkrow__sub">in “{a.from}”</div>
              </span>
            </a>
          ))}
        </>
      )}
      <div className="panel-sub">Link a file or folder</div>
      <LinkFilePicker projectId={task.projectId} folders modes={['project', 'local', 'gdrive', 'onedrive', 'url']} onPick={(f) => linkToTask(task, { ...f, kind: 'file' }, f.meta.folder ? 'folder' : 'file')} />
    </div>
  )
}

function LinksTab({ task }: { task: Task }) {
  const p = usePlanner()
  const links = p.list('links').filter((l) => l.taskId === task.id && l.kind === 'url' && !isNoteLink(l))
  const related = p
    .list('bookmarks')
    .filter((b) => b.workstreamId === task.workstreamId || (b.projectId === task.projectId && !b.workstreamId))
    .sort((a, b) => Number(!!b.workstreamId) - Number(!!a.workstreamId) || a.sortOrder - b.sortOrder)
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const add = () => {
    if (!/^https?:\/\//i.test(url.trim())) return
    linkToTask(task, { ...webLink(url.trim(), title.trim() || undefined), kind: 'url' }, 'link')
    setUrl('')
    setTitle('')
  }
  return (
    <div>
      {links.length === 0 && <p className="settings__hint">No links on this task yet.</p>}
      {links.map((l) => (
        <LinkRow key={l.id} link={l} onRemove={() => store.remove('links', l.id, 'Removed link')} />
      ))}
      <div className="panel-sub">Add a link</div>
      <div className="row wrap">
        <input className="grow" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <input placeholder="Name (optional)" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="btn btn--sm btn--primary" disabled={!/^https?:\/\//i.test(url.trim())} onClick={add}>
          Add
        </button>
      </div>
      {related.length > 0 && (
        <>
          <div className="panel-sub">Bookmarks on its workstream and project</div>
          {related.map((b) => (
            <a key={b.id} className="linkrow" href={b.url} target="_blank" rel="noreferrer">
              <span className="linkrow__icon">🔖</span>
              <span className="linkrow__main">
                <div className="linkrow__title">{b.title || b.url}</div>
                <div className="linkrow__sub">{b.workstreamId ? 'Workstream bookmark' : 'Project bookmark'} · {b.url.replace(/^https?:\/\//, '').slice(0, 50)}</div>
              </span>
            </a>
          ))}
        </>
      )}
    </div>
  )
}

function DepsTab({ task }: { task: Task }) {
  const p = usePlanner()
  const nav = useNav()
  const prereqs = taskPrereqs(task)
  const dependents = taskDependents(task.id)
  const ws = p.get('workstreams', task.workstreamId)
  const rel = ws ? wsRelations(ws.id) : null
  const [q, setQ] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const taken = new Set([task.id, ...(task.dependsOn ?? [])])
  const term = q.trim().toLowerCase()
  const candidates = term
    ? p
        .list('tasks')
        .filter((t) => !taken.has(t.id) && t.title.toLowerCase().includes(term))
        .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || Number(b.projectId === task.projectId) - Number(a.projectId === task.projectId))
        .slice(0, 8)
    : []
  const row = (t: Task, onRemove?: () => void) => {
    const w = p.get('workstreams', t.workstreamId)
    const pr = p.get('projects', t.projectId)
    return (
      <div key={t.id} className={`deprow ${t.status === 'done' ? 'is-done' : ''}`}>
        <span className="deprow__state">{t.status === 'done' ? '✅' : openPrereqs(t).length ? '⛔' : '⏳'}</span>
        <button className="deprow__main" onClick={() => nav.openTask(t.id)}>
          <div className="deprow__title">{t.title}</div>
          <div className="dim small">
            {[pr?.id !== task.projectId ? pr?.name : null, w?.name, t.status === 'done' ? 'done' : t.dueDate ? `due ${t.dueDate}` : 'open'].filter(Boolean).join(' · ')}
          </div>
        </button>
        {onRemove && (
          <button className="icon-btn" title="Remove dependency" onClick={onRemove}>
            ✕
          </button>
        )}
      </div>
    )
  }
  const open = prereqs.filter((t) => t.status !== 'done').length
  return (
    <div>
      <div className="panel-sub">⏮ Waits on {prereqs.length ? `(${open} open)` : ''}</div>
      {prereqs.length === 0 && <p className="dim small">Nothing. Add a task this one can only start after.</p>}
      {open > 0 && <p className="settings__hint">⛔ Blocked until {open === 1 ? 'this is' : `these ${open} are`} done.</p>}
      {prereqs.map((t) => row(t, () => removeTaskDependency(task.id, t.id)))}
      <div className="deps__add">
        <input className="grow" placeholder="+ Waits on… type a task name" value={q} onChange={(e) => setQ(e.target.value)} />
        {candidates.length > 0 && (
          <div className="pickerlist">
            {candidates.map((t) => (
              <button
                key={t.id}
                className="pickerlist__item"
                onClick={() => {
                  const e = addTaskDependency(task.id, t.id)
                  setErr(e)
                  if (!e) setQ('')
                }}
              >
                {t.status === 'done' ? '✅' : '☐'} {t.title}
                <span className="dim small"> · {p.get('workstreams', t.workstreamId)?.name ?? ''}</span>
              </button>
            ))}
          </div>
        )}
        {err && <p className="widget__error">{err}</p>}
      </div>
      <div className="panel-sub">⏭ Waiting on this {dependents.length ? `(${dependents.length})` : ''}</div>
      {dependents.length === 0 ? <p className="dim small">No task waits on this one.</p> : dependents.map((t) => row(t, () => removeTaskDependency(t.id, task.id)))}
      {rel && (rel.prereqs.length > 0 || rel.posts.length > 0 || rel.related.length > 0) && (
        <>
          <div className="panel-sub">Workstream links</div>
          {(
            [
              ['Before this workstream', rel.prereqs],
              ['After this workstream', rel.posts],
              ['Related', rel.related],
            ] as const
          ).map(([label, list]) =>
            list.length ? (
              <div key={label} className="row wrap small">
                <span className="dim">{label}:</span>
                {list.map((w) => (
                  <button key={w.id} className="chip chip--btn" onClick={() => nav.go({ name: 'workstream', id: w.id })}>
                    {w.name}
                  </button>
                ))}
              </div>
            ) : null,
          )}
        </>
      )}
    </div>
  )
}

function CalendarTab({ task }: { task: Task }) {
  const p = usePlanner()
  const nav = useNav()
  const blocks = p
    .list('blocks')
    .filter((b) => b.taskId === task.id)
    .sort((a, b) => a.start.localeCompare(b.start))
  const contacts = task.contactIds.map((id) => p.get('contacts', id)).filter(Boolean)
  const [interactive, setInteractive] = useState(false)
  const terms = task.title.split(/\s+/).filter((w) => w.length > 3)
  const ev = useAsync(
    () => relatedEvents(terms, contacts.flatMap((c) => c!.emails), interactive),
    [task.title, task.contactIds.join(), interactive],
  )
  return (
    <div>
      <div className="panel-sub">Work blocks</div>
      {blocks.length === 0 && <p className="settings__hint">Not scheduled yet.</p>}
      {blocks.map((b) => (
        <div key={b.id} className="linkrow">
          <span className="linkrow__icon">{b.pinned ? '📌' : '🗓'}</span>
          <span className="linkrow__main" onClick={() => nav.go({ name: 'calendar' })}>
            <div className="linkrow__title">
              {new Date(b.start).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
            </div>
            <div className="linkrow__sub">{formatHours((new Date(b.end).getTime() - new Date(b.start).getTime()) / 3600000)}</div>
          </span>
          <button className="icon-btn" title="Remove block" onClick={() => store.remove('blocks', b.id, 'Removed work block')}>
            ✕
          </button>
        </div>
      ))}
      <div className="panel-sub">Related calendar events</div>
      <AuthHint error={ev.error} retry={() => setInteractive(true)} what="Google Calendar" />
      {ev.loading && <p className="settings__hint">Loading…</p>}
      {ev.data?.length === 0 && <p className="settings__hint">No events mention this task or its people.</p>}
      {ev.data?.map((e) => (
        <a key={e.id} className="linkrow" href={e.url} target="_blank" rel="noreferrer">
          <span className="linkrow__icon">📆</span>
          <span className="linkrow__main">
            <div className="linkrow__title">{e.title}</div>
            <div className="linkrow__sub">
              {new Date(e.start).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
            </div>
          </span>
        </a>
      ))}
    </div>
  )
}

function ActivityTab({ task }: { task: Task }) {
  const p = usePlanner()
  const items = p
    .list('activity')
    .filter((a) => a.taskId === task.id)
    .sort((a, b) => b.at.localeCompare(a.at))
  return (
    <div>
      {items.map((a) => (
        <div key={a.id} className="activity">
          <span className="activity__when">{new Date(a.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
          {a.text}
        </div>
      ))}
    </div>
  )
}

export function TaskPanel({ taskId }: { taskId: string }) {
  const p = usePlanner()
  const nav = useNav()
  const task = p.get('tasks', taskId)
  const [tab, setTabState] = useState<Tab>(() => (localStorage.getItem(TAB_KEY) as Tab) || 'links')
  const setTab = (t: Tab) => {
    localStorage.setItem(TAB_KEY, t)
    setTabState(t)
  }
  const [sec, setSecState] = useState<Sec>(() => (localStorage.getItem(SEC_KEY) as Sec) || 'details')
  const setSec = (k: Sec) => {
    localStorage.setItem(SEC_KEY, k)
    setSecState(k)
  }
  const show = (k: Sec) => sec === 'all' || sec === k
  const [sub, setSub] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [when, setWhen] = useState(() => localStorage.getItem('nexus.planner.panelWhen') === '1')
  const [outOpen, setOutOpen] = useState(() => localStorage.getItem('nexus.planner.panelOutput') !== '0')
  const [routOpen, setRoutOpen] = useState(() => localStorage.getItem('nexus.planner.panelRoutine'))
  if (!task) return null
  const set = (changes: Partial<Task>, label = 'Updated task') => store.patch('tasks', task.id, changes, label)
  const ws = p.get('workstreams', task.workstreamId)
  const repeatRoutine = task.routineId ? p.get('routineItems', task.routineId) : undefined
  const contacts = task.contactIds.map((id) => p.get('contacts', id)).filter(Boolean)
  const counts = {
    emails: p.list('links').filter((l) => l.taskId === task.id && l.kind === 'email').length,
    files: p.list('links').filter((l) => l.taskId === task.id && l.kind === 'file').length,
    links: p.list('links').filter((l) => l.taskId === task.id && l.kind === 'url' && !isNoteLink(l)).length,
    notes: p.list('links').filter((l) => l.taskId === task.id && isNoteLink(l)).length,
    deps: (task.dependsOn?.length ?? 0) + taskDependents(task.id).length,
    blocked: openPrereqs(task).length,
    contacts: contacts.length,
  }

  return (
    <aside className="tpanel" onKeyDown={(e) => e.stopPropagation()}>
      <header className="tpanel__head">
        <button className={`tcheck ${task.status === 'done' ? 'is-on' : ''}`} onClick={() => (task.timerStartedAt && task.status !== 'done' ? stopTimerUI(task, 'done') : toggleDone(task))}>
          {task.status === 'done' ? '✓' : ''}
        </button>
        <InlineText className="tpanel__title" value={task.title} onSave={(v) => {
            if (!v) return
            store.transact('Renamed task', () => {
              set({ title: v }, 'Renamed task')
              if (repeatRoutine && repeatRoutine.taskId === task.id) store.patch('routineItems', repeatRoutine.id, { title: v })
            })
          }} />
        {task.status !== 'done' && <TimerButton task={task} big />}
        <button className="icon-btn" title="Close (Esc)" onClick={() => nav.openTask(null)}>
          ✕
        </button>
      </header>

      <nav className="tpanel__secs" aria-label="Task sections">
        {(
          [
            ['details', '📋', 'Details', ''],
            ['when', '🗓', 'When', task.status === 'done' ? '' : String(p.list('blocks').filter((b) => b.taskId === task.id && b.end >= new Date().toISOString()).length || '')],
            ['output', '📤', 'Output', hasOutputFile(task.output) ? '✓' : ''],
            ['routine', '🔁', 'Routine', task.recurrence !== 'none' ? CADENCE_LABEL[task.recurrence] : ''],
            ['checklist', '☑️', 'Checklist', task.subtasks.length ? `${task.subtasks.filter((x) => x.done).length}/${task.subtasks.length}` : ''],
            ['notes', '📝', 'Notes', task.notes.trim() ? '•' : ''],
            ['related', '🔗', 'Related', String(counts.links + counts.notes + counts.emails + counts.files + counts.deps + counts.contacts || '')],
            ['all', '☰', 'All', ''],
          ] as [Sec, string, string, string][]
        ).map(([k, icon, label, badge]) => (
          <button key={k} className={`tsec ${sec === k ? 'is-on' : ''} ${k === 'related' && counts.blocked ? 'tsec--warn' : ''}`} aria-pressed={sec === k} onClick={() => setSec(k)}>
            <span className="tsec__icon">{icon}</span>
            <span className="tsec__label">{label}</span>
            {badge && <span className="tsec__badge">{badge}</span>}
          </button>
        ))}
      </nav>

      <div className="tpanel__body">
        {msg && <p className="settings__hint">{msg}</p>}
        {show('details') && (<>
        <TaskWorkTime projectId={task.projectId} workstreamId={task.workstreamId} />
        <div className="fields">
          <label>
            Project
            <select
              value={task.projectId}
              onChange={(e) => {
                const ws = workstreamsOf(e.target.value)[0]
                if (ws) moveTask(task.id, ws.id)
              }}
            >
              {sortedProjects().map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Workstream
            <select value={task.workstreamId} onChange={(e) => moveTask(task.id, e.target.value)}>
              {workstreamsOf(task.projectId).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select value={task.status} onChange={(e) => set({ status: e.target.value as Task['status'], completedAt: e.target.value === 'done' ? new Date().toISOString() : null })}>
              <option value="todo">To do</option>
              <option value="doing">In progress</option>
              <option value="waiting">Waiting</option>
              <option value="done">Done</option>
            </select>
          </label>
          <label>
            Priority
            <Segmented
              value={task.priority}
              onChange={(v) => set({ priority: v })}
              options={[
                { value: 'high', label: 'High' },
                { value: 'med', label: 'Med' },
                { value: 'low', label: 'Low' },
              ]}
            />
          </label>
          <label>
            Estimate (hours)
            <input
              type="number"
              min={0}
              step={0.25}
              value={task.estimateHours}
              onChange={(e) => set({ estimateHours: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
          <label>
            Due
            <input type="date" value={task.dueDate ?? ''} onChange={(e) => set({ dueDate: e.target.value || null })} />
          </label>
          <label>
            Follow up
            <input type="date" value={task.followUpDate ?? ''} onChange={(e) => set({ followUpDate: e.target.value || null })} />
          </label>
          <label>
            🔁 Routine
            <select value={task.recurrence} onChange={(e) => setTaskRepeat(task, e.target.value as Task['recurrence'])}>
              <option value="none">No: done once</option>
              <option value="daily">Daily routine</option>
              <option value="weekly">Weekly routine</option>
              <option value="monthly">Monthly routine</option>
              <option value="quarterly">Quarterly routine</option>
              <option value="yearly">Yearly routine</option>
            </select>
          </label>
          {task.recurrence !== 'none' && (
            <div className="tp__repeat small">
              {repeatRoutine ? (
                <>
                  🔁 A {repeatRoutine.cadence} routine{ws ? ` on ${ws.name}` : ''}: it comes back each period. Ticking the task or its ring ticks both.
                </>
              ) : (
                <button className="btn btn--sm" onClick={() => linkTaskRoutine(task)}>
                  🔁 Track as a routine
                </button>
              )}
            </div>
          )}
        </div>
        <div className="row wrap">
          <button className={`btn btn--sm ${task.thisWeek ? 'btn--primary' : ''}`} onClick={() => set({ thisWeek: !task.thisWeek })}>
            {task.thisWeek ? '✓ This week' : '+ This week'}
          </button>
          <button className={`btn btn--sm ${task.starred ? 'btn--primary' : ''}`} onClick={() => set({ starred: !task.starred })}>
            ⭐ {task.starred ? 'Flagged' : 'Flag'}
          </button>
          <button
            className="btn btn--sm"
            onClick={() => {
              const when = scheduleSoon(task.id)
              setMsg(when ? `Scheduled for ${when}` : 'No free time found in the next 3 weeks')
            }}
          >
            🗓 Schedule next free slot
          </button>
          <a className="btn btn--sm" href={composeUrl(contacts.flatMap((c) => c!.emails.slice(0, 1)), task.title)} target="_blank" rel="noreferrer">
            ✉ Draft email
          </a>
          <button
            className="btn btn--sm btn--danger"
            onClick={() => {
              deleteTask(task.id)
              nav.openTask(null)
            }}
          >
            Delete
          </button>
        </div>
        </>)}

        {show('when') && (
          <>
            <div className="panel-sub">🔔 Notifications</div>
            <TaskReminders taskId={task.id} projectId={task.projectId} title={task.title} />
          </>
        )}
        {show('when') && task.status === 'done' && sec === 'when' && <p className="settings__hint">This task is done, so it needs no more time.</p>}
        {show('when') && task.status !== 'done' && (
          <>
            {sec !== 'when' && <button className="panel-sub panel-sub--toggle" onClick={() => {
                localStorage.setItem('nexus.planner.panelWhen', when ? '0' : '1')
                setWhen(!when)
              }} aria-expanded={when}>
              🗓 When it fits: next 4 weeks <span className="dim">{when ? '▾' : '▸'}</span>
            </button>}
            {sec === 'when' && <div className="panel-sub">🗓 When it fits: next 4 weeks</div>}
            {(when || sec === 'when') && (
              <>
                <SlotPlanner
                  projectId={task.projectId}
                  workstreamId={task.workstreamId}
                  hours={task.estimateHours}
                  dueDate={task.dueDate}
                  taskId={task.id}
                  color={ws ? wsColor(ws) : undefined}
                  onPick={(s) => {
                    if (!s) return
                    bookSlot(task.id, s, true)
                    setMsg(`Booked ${slotLabel(s)}. Its other future time was freed.`)
                  }}
                />
                <p className="settings__hint">Picking a slot books it on the calendar and moves any time this task already had there.</p>
              </>
            )}
          </>
        )}

        {show('output') && (
          <>
        <button className="panel-sub panel-sub--toggle" disabled={sec === 'output'} onClick={() => {
            localStorage.setItem('nexus.planner.panelOutput', outOpen ? '0' : '1')
            setOutOpen(!outOpen)
          }} aria-expanded={outOpen || sec === 'output'}>
          📤 Output{task.output?.name ? `: ${task.output.name}` : ''} {hasOutputFile(task.output) && <span className="badge">attached</span>} {sec !== 'output' && <span className="dim">{outOpen ? '▾' : '▸'}</span>}
        </button>
        {(outOpen || sec === 'output') && <TaskOutputCard task={task} />}
          </>
        )}

        {show('routine') && (() => {
          const isOpen = sec === 'routine' || (routOpen == null ? task.recurrence !== 'none' : routOpen === '1')
          return (
            <>
              <button className="panel-sub panel-sub--toggle" disabled={sec === 'routine'} onClick={() => {
                  localStorage.setItem('nexus.planner.panelRoutine', isOpen ? '0' : '1')
                  setRoutOpen(isOpen ? '0' : '1')
                }} aria-expanded={isOpen}>
                🔁 Routine{task.recurrence !== 'none' ? `: ${CADENCE_LABEL[task.recurrence]}` : ''} <span className="dim">{isOpen ? '▾' : '▸'}</span>
              </button>
              {isOpen && <TaskRoutineCard task={task} />}
            </>
          )
        })()}

        {show('checklist') && (<>
        <div className="panel-sub">Checklist</div>
        {task.subtasks.map((s) => (
          <div key={s.id} className="subtask">
            <input
              type="checkbox"
              checked={s.done}
              onChange={() => set({ subtasks: task.subtasks.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)) })}
            />
            <InlineText
              value={s.title}
              onSave={(v) =>
                set({
                  subtasks: v
                    ? task.subtasks.map((x) => (x.id === s.id ? { ...x, title: v } : x))
                    : task.subtasks.filter((x) => x.id !== s.id),
                })
              }
            />
          </div>
        ))}
        <input
          className="addrow"
          placeholder="+ Add checklist item"
          value={sub}
          onChange={(e) => setSub(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && sub.trim()) {
              set({ subtasks: [...task.subtasks, { id: newId(), title: sub.trim(), done: false }] }, 'Added checklist item')
              setSub('')
            }
          }}
        />

        </>)}

        {show('notes') && (<>
        <div className="panel-sub">Notes</div>
        <InlineText multiline className="notes" value={task.notes} placeholder="Add notes (Ctrl+Enter to save)" onSave={(v) => set({ notes: v }, 'Edited notes')} />
        </>)}

        {show('related') && (<>
        {sec === 'related' ? <div className="panel-sub">Related links, emails, files and dependencies</div> : <div className="panel-sub">Related</div>}
        <div className="tabs">
          {(
            [
              ['links', `🔗 Links${counts.links ? ` ${counts.links}` : ''}`],
              ['notes', `📓 Notes & recordings${counts.notes ? ` ${counts.notes}` : ''}`],
              ['emails', `✉️ Emails${counts.emails ? ` ${counts.emails}` : ''}`],
              ['files', `📎 Files & folders${counts.files ? ` ${counts.files}` : ''}`],
              ['deps', `${counts.blocked ? '⛔' : '⛓'} Dependencies${counts.deps ? ` ${counts.deps}` : ''}`],
              ['contacts', `👤 People${counts.contacts ? ` ${counts.contacts}` : ''}`],
              ['calendar', '📆 Calendar'],
              ['activity', '🕘 Activity'],
            ] as [Tab, string][]
          ).map(([k, label]) => (
            <button key={k} className={`tabs__btn ${tab === k ? 'is-on' : ''}`} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </div>
        <div className="tabs__body">
          {tab === 'links' && <LinksTab task={task} />}
          {tab === 'notes' && <NotesTab task={task} onLink={(l) => linkToTask(task, l, 'note')} />}
          {tab === 'emails' && <EmailsTab task={task} />}
          {tab === 'deps' && <DepsTab task={task} />}
          {tab === 'contacts' && <ContactsTab task={task} />}
          {tab === 'files' && <FilesTab task={task} />}
          {tab === 'calendar' && <CalendarTab task={task} />}
          {tab === 'activity' && <ActivityTab task={task} />}
        </div>
        </>)}
      </div>
    </aside>
  )
}

export { getThread }
