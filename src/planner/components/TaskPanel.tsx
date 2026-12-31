import { inboxesFor } from '../mailAccounts'
import { InboxBadge } from './Inboxes'
import { ReplyComposer } from './MailTools'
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
  logActivity, touchTask,
  moveTask,
  setTaskRepeat,
  sortedProjects,
  toggleDone,
  workstreamsOf,
} from '../actions'
import { addDays, formatHours, parseYmd, todayStr, ymd } from '../dates'
import {
  googleMock,
  GoogleAuthNeeded,
  relatedEvents,
  searchThreads,
  getThread,
  type ThreadSummary,
} from '../google'
import { scheduleSoon } from '../scheduleOps'
import { bookSlot, scheduleBest, slotLabel } from '../slots'
import { SlotPlanner } from './SlotPlanner'
import { TaskOutputCard, hasOutputFile, outputLabel } from './TaskOutput'
import { PreviewRow } from './WsFiles'
import { isMediaLink } from '../media'
import { checkFor, openOccurrences, periodKeyLabel, stepProgress } from '../routines'
import { RoutineSteps } from './RoutineSteps'
import { taskRoutinePeriod } from '../actions'
import { TaskRoutineCard } from './TaskRoutine'
import { recentNotificationCount, TaskObjective, TaskSteps, RecentNotifications } from './TaskpadParts'
import { RoutineSettingsBlock } from './RoutineDialog'
import { setNowPick } from '../nowPick'
export { RecentNotifications }
import { RoutineRing } from './RoutineRings'
import { isDocRoutine } from '../routineRecords'
import { MailPreview } from './MailPreview'
import { CADENCE_LABEL } from '../types'
import { wsColor } from './WsStyle'
import { wsTitle } from './Emoji'
import { TimerButton, stopTimerUI } from './Timer'
import { referencesFor } from './References'
import { ScopeSections } from './ScopeSections'
import { InlineText, ProgressBar, Segmented, errorText, useAsync, useNav } from '../ui'
import { fileIcon, openLocal, openLocalFileRef } from '../files'
import { FolderPeek } from './LinkFile'
import { DigestToggle } from './ProjectFeed'
import { TaskWorkTime } from './WorkTime'
import { TaskReminders } from './Notifications'
import { NOTE_ICON, NOTE_LABEL, isNoteLink, type NoteApp } from './NoteLinks'
import type { LinkedItem, Task } from '../types'

/** The panel's three tabs. The parts inside Do keep their own names. */
type PadTab = 'steps' | 'details' | 'notes' | 'plan' | 'output' | 'routine' | 'context' | 'alerts' | 'history'
const TAB_KEY = 'nexus.planner.padTab'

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
      meta: { from: t.from, fromEmail: t.fromEmail, date: t.date, snippet: t.snippet, attachments: t.attachments, ...(t.account ? { account: t.account } : {}) },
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
  const links = p
    .list('links')
    .filter((l) => l.taskId === task.id && l.kind === 'email')
    .sort((a, b) => String(b.meta.date ?? '').localeCompare(String(a.meta.date ?? '')))
  const [find, setFind] = useState(false)
  return (
    <div>
      {links.length === 0 && <p className="settings__hint">No emails linked yet.</p>}
      {links.map((l) => (
        <EmailCard key={l.id} link={l} />
      ))}
      <button className={`btn btn--sm ${find ? 'btn--primary' : ''}`} aria-expanded={find} onClick={() => setFind(!find)}>
        🔎 {find ? 'Hide suggestions' : 'Find emails to link'}
      </button>
      {find && <EmailSuggestions task={task} linkedIds={new Set(links.map((l) => l.externalId))} />}
    </div>
  )
}

/** A linked email: subject, sender, date and its first lines, with the full message a click away. */
export function EmailCard({ link }: { link: LinkedItem }) {
  const [open, setOpen] = useState(false)
  const m = link.meta
  const t: ThreadSummary = {
    id: link.externalId,
    subject: link.title,
    from: String(m.from ?? ''),
    fromEmail: String(m.fromEmail ?? ''),
    participants: [],
    snippet: String(m.snippet ?? ''),
    date: String(m.date ?? ''),
    url: link.url,
    attachments: (m.attachments as ThreadSummary['attachments']) ?? [],
    ...(m.account ? { account: String(m.account) } : {}),
  }
  const date = t.date ? new Date(t.date) : null
  return (
    <div className={`tctx__mail ${open ? 'is-open' : ''}`}>
      <div className="tctx__mailrow">
        <span className="tctx__mailicon">✉️</span>
        <div className="tctx__mailmain">
          <div className="tctx__mailsubj">{t.subject || '(no subject)'}</div>
          <div className="small dim">
            {t.from}
            {date && !isNaN(date.getTime()) ? ` · ${date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}
            {t.attachments.length ? ` · 📎 ${t.attachments.length}` : ''}
          </div>
          {t.snippet && !open && <div className="tctx__snippet small">{t.snippet}</div>}
        </div>
        <div className="tctx__mailbtns">
          {link.source === 'gmail' && (
            <button className={`btn btn--sm ${open ? 'btn--primary' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)} title="Read the message here">
              {open ? 'Hide' : '👁 Preview'}
            </button>
          )}
          {link.url && (
            <a className="icon-btn" href={link.url} target="_blank" rel="noreferrer" title="Open in Gmail">
              ↗
            </a>
          )}
          <button className="icon-btn" title="Unlink this email" onClick={() => store.remove('links', link.id, 'Unlinked email')}>
            ✕
          </button>
        </div>
      </div>
      {open && <MailPreview t={t} />}
    </div>
  )
}

function EmailSuggestions({ task, linkedIds }: { task: Task; linkedIds: Set<string> }) {
  const p = usePlanner()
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
  const inboxes = inboxesFor(task.projectId)
  const res = useAsync(() => searchThreads(q, 8, interactive, inboxes), [q, interactive, inboxes.join(',')])
  return (
    <>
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
              <div className="mailrow__subject">
                {t.subject}
                <InboxBadge account={t.account} />
              </div>
              <div className="mailrow__meta">
                {t.from} · {new Date(t.date).toLocaleDateString()}
              </div>
            </a>
            <button className="btn btn--sm" onClick={() => linkThread(task, t)}>
              Link
            </button>
          </div>
        ))}
    </>
  )
}

/** A collapsible part of the Context links section; remembers whether it was open. */
function CtxPart({ id, icon, label, count, preview, warn, defaultOpen, children }: {
  id: string
  icon: string
  label: string
  count: number
  preview?: string[]
  warn?: boolean
  defaultOpen: boolean
  children: React.ReactNode
}) {
  const key = `nexus.planner.ctx.${id}`
  const [open, setOpen] = useState(() => {
    const v = localStorage.getItem(key)
    return v == null ? defaultOpen : v === '1'
  })
  const shown = (preview ?? []).filter(Boolean)
  return (
    <div className={`tctx__part ${open ? 'is-open' : ''} ${warn ? 'is-warn' : ''}`}>
      <button
        className="tctx__parthead"
        aria-expanded={open}
        onClick={() => {
          localStorage.setItem(key, open ? '0' : '1')
          setOpen(!open)
        }}
      >
        <span className="tctx__particon">{icon}</span>
        <span className="tctx__partlabel">{label}</span>
        {count > 0 && <span className="tsec__badge">{count}</span>}
        {!open && shown.length > 0 && (
          <span className="tctx__peek small dim">
            {shown.slice(0, 2).join(' · ')}
            {shown.length > 2 ? ` +${shown.length - 2}` : ''}
          </span>
        )}
        <span className="dim tctx__caret">{open ? '▾' : '▸'}</span>
      </button>
      {open && <div className="tctx__body">{children}</div>}
    </div>
  )
}

/**
 * Everything linked to the task, as one section on the task page: files,
 * pages and notes; emails; people; dependencies; calendar. Each part shows
 * its count and first items even when folded, and opens to a preview.
 */
function TaskContext({ task }: { task: Task }) {
  const p = usePlanner()
  const refs = referencesFor({ projectIds: [task.projectId], taskId: task.id })
  const own = refs.filter((r) => !r.inherited)
  const mails = p.list('links').filter((l) => l.taskId === task.id && l.kind === 'email')
  const people = task.contactIds.map((id) => p.get('contacts', id)).filter(Boolean)
  const before = (task.dependsOn ?? []).map((id) => p.get('tasks', id)).filter(Boolean)
  const after = taskDependents(task.id)
  const blocked = openPrereqs(task).length
  const blocks = p.list('blocks').filter((b) => b.taskId === task.id && b.end >= new Date().toISOString()).sort((a, b) => a.start.localeCompare(b.start))
  const mediaCount = p.list('links').filter((l) => l.taskId === task.id && isMediaLink(l)).length
  const meetingCount = p.list('meetings').filter((m) => m.taskId === task.id).length
  const total = own.length + mails.length + people.length + before.length + after.length + mediaCount + meetingCount
  return (
    <section className="tctx" aria-label="Context links">
      <div className="panel-sub tctx__title">
        🧭 Context links {total > 0 && <span className="tsec__badge">{total}</span>}
        {blocked > 0 && <span className="warn-text small"> · ⛔ waiting on {blocked}</span>}
      </div>
      <ScopeSections scope={{ projectIds: [task.projectId], taskId: task.id }} />
      <CtxPart id="emails" icon="✉️" label="Emails" count={mails.length} preview={mails.map((l) => l.title)} defaultOpen={mails.length > 0}>
        <EmailsTab task={task} />
      </CtxPart>
      <CtxPart
        id="deps"
        icon={blocked ? '⛔' : '⛓'}
        label="Dependencies"
        count={before.length + after.length}
        preview={[...before.map((t) => `after ${t!.title}`), ...after.map((t) => `before ${t.title}`)]}
        warn={blocked > 0}
        defaultOpen={blocked > 0}
      >
        <DepsTab task={task} />
      </CtxPart>
      <CtxPart
        id="calendar"
        icon="📆"
        label="Calendar"
        count={blocks.length}
        preview={blocks.map((b) => new Date(b.start).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}
        defaultOpen={false}
      >
        <CalendarTab task={task} />
      </CtxPart>
    </section>
  )
}

export function ContactsTab({ task }: { task: Task }) {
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

/** Time logged on the task, then everything that happened to it. */
function TaskHistory({ task }: { task: Task }) {
  const p = usePlanner()
  const work = p
    .list('activity')
    .filter((a) => a.taskId === task.id && a.kind === 'work')
    .sort((a, b) => b.at.localeCompare(a.at))
  const total = work.reduce((h, a) => h + (a.hours ?? 0), 0)
  const days = new Set(work.map((a) => a.at.slice(0, 10))).size
  return (
    <div className="thist">
      <div className="thist__stats">
        <span>
          <b>{formatHours(total)}</b> logged
        </span>
        <span>
          <b>{formatHours(task.estimateHours)}</b> estimated
        </span>
        <span>
          <b>{days}</b> {days === 1 ? 'day' : 'days'} worked
        </span>
        {task.completedAt && <span>✅ done {new Date(task.completedAt).toLocaleDateString()}</span>}
      </div>
      {task.estimateHours > 0 && <ProgressBar value={Math.min(1, total / task.estimateHours)} color={total > task.estimateHours ? '#ef4444' : '#22c55e'} />}
      <div className="panel-sub">🕘 Everything that happened</div>
      <ActivityTab task={task} />
      <p className="settings__hint">Time comes from ▶ Start (the timer), End of day and the work log. A routine’s past occurrences are in its Routine section on the task page.</p>
    </div>
  )
}

/** Small tabs that remember the last one picked. */
function MiniTabs({ id, tabs, initial }: { id: string; tabs: { key: string; label: string; body: () => React.ReactNode }[]; initial?: string }) {
  const k = `nexus.planner.tabs.${id}`
  const [cur, setCur] = useState(() => localStorage.getItem(k) || initial || tabs[0]?.key)
  const on = tabs.find((t) => t.key === cur) ?? tabs[0]
  return (
    <div className="mtabs">
      <div className="mtabs__bar" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={on?.key === t.key}
            className={`mtabs__btn ${on?.key === t.key ? 'is-on' : ''}`}
            onClick={() => {
              localStorage.setItem(k, t.key)
              setCur(t.key)
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="mtabs__body">{on?.body()}</div>
    </div>
  )
}

/**
 * Every file that belongs to the task in one list, each with a quick
 * preview: linked files, its output document, its routine's records, and
 * attachments on its linked emails.
 */
export function TaskAttachments({ task }: { task: Task }) {
  const p = usePlanner()
  const files = p.list('links').filter((l) => l.taskId === task.id && l.kind === 'file')
  const routine = task.routineId ? p.get('routineItems', task.routineId) : undefined
  const records = routine
    ? p
        .list('routineChecks')
        .filter((c) => c.itemId === routine.id && c.recordFile)
        .sort((a, b) => b.period.localeCompare(a.period))
    : []
  const stepFiles = routine
    ? p
        .list('routineChecks')
        .filter((c) => c.itemId === routine.id && c.stepState)
        .sort((a, b) => b.period.localeCompare(a.period))
        .flatMap((c) =>
          Object.entries(c.stepState!)
            .filter(([, st]) => st.output && st.output.ref !== c.recordFile?.ref)
            .map(([sid, st]) => ({ key: `${c.id}:${sid}`, out: st.output!, period: c.period, step: routine.steps?.find((x) => x.id === sid)?.title ?? 'step' })),
        )
    : []
  const mails = p.list('links').filter((l) => l.taskId === task.id && l.kind === 'email')
  const mailAtt = mails.flatMap((l) => ((l.meta.attachments as { name: string; mimeType: string }[] | undefined) ?? []).map((a, i) => ({ key: `${l.id}:${i}`, a, l })))
  const out = hasOutputFile(task.output) ? task.output! : null
  const n = files.length + records.length + stepFiles.length + mailAtt.length + (out ? 1 : 0)
  if (!n) return null
  return (
    <div className="tatt">
      <div className="panel-sub">📎 All attachments ({n})</div>
      {out && (
        <PreviewRow output={out}>
          <div className="tatt__row">
            <span className="tatt__icon">📤</span>
            <span className="tatt__name">{outputLabel(out)}</span>
            <span className="tatt__src small dim">output</span>
          </div>
        </PreviewRow>
      )}
      {files.map((l) => (
        <PreviewRow key={l.id} link={l}>
          <div className="tatt__row">
            <span className="tatt__icon">{fileIcon(l.title, false)}</span>
            <a className="tatt__name" href={l.url || undefined} target="_blank" rel="noreferrer" onClick={(e) => { if (!l.url) { e.preventDefault(); void openLinkedLocal(l) } }}>
              {l.title}
            </a>
            <span className="tatt__src small dim">{l.source === 'gdrive' ? 'Google Drive' : l.source === 'onedrive' ? 'OneDrive' : l.source === 'local' ? 'folder' : 'file'}</span>
          </div>
        </PreviewRow>
      ))}
      {records.map((c) => (
        <PreviewRow key={c.id} output={c.recordFile!}>
          <div className="tatt__row">
            <span className="tatt__icon">📗</span>
            <span className="tatt__name">{c.recordFile!.name || 'Record'}</span>
            <span className="tatt__src small dim">record · {periodKeyLabel(c.period)}</span>
          </div>
        </PreviewRow>
      ))}
      {stepFiles.map((f) => (
        <PreviewRow key={f.key} output={f.out}>
          <div className="tatt__row">
            <span className="tatt__icon">{fileIcon(f.out.name ?? '', false)}</span>
            <span className="tatt__name">{f.out.name}</span>
            <span className="tatt__src small dim">
              step “{f.step}” · {periodKeyLabel(f.period)}
            </span>
          </div>
        </PreviewRow>
      ))}
      {mailAtt.map(({ key, a, l }) => (
        <div key={key} className="wsprev">
          <div className="wsprev__row">
            <div className="wsprev__main">
              <div className="tatt__row">
                <span className="tatt__icon">{fileIcon(a.name, false)}</span>
                <span className="tatt__name">{a.name}</span>
                <span className="tatt__src small dim">in email “{l.title}”</span>
              </div>
            </div>
            {l.url && (
              <a className="btn btn--sm" href={l.url} target="_blank" rel="noreferrer" title="Open the email to view this attachment">
                ✉️ Open
              </a>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * Planning in one place: when it gets done (next free slot or the four-week
 * planner), its routine (cadence, occurrences, records, sessions) and its
 * reminders.
 */
function TaskPlan({ task, onMsg }: { task: Task; onMsg: (m: string) => void }) {
  const p = usePlanner()
  const ws = p.get('workstreams', task.workstreamId)
  const reminders = p.list('reminders').filter((r) => r.taskId === task.id).length
  const upcoming = p.list('blocks').filter((b) => b.taskId === task.id && b.end >= new Date().toISOString()).sort((a, b) => a.start.localeCompare(b.start))
  return (
    <section className="tplan" aria-label="Plan and reminders">
      <div className="panel-sub tctx__title">
        🗓 Plan & reminders
        {upcoming[0] && <span className="small dim tplan__next">next: {slotLabel({ start: new Date(upcoming[0].start).getTime(), end: new Date(upcoming[0].end).getTime(), kind: 'free' })}</span>}
      </div>
      <div className="tctx__part is-open">
        <div className="tctx__body tplan__body">
          <MiniTabs
            id="plan"
            initial="when"
            tabs={[
              {
                key: 'when',
                label: '🗓 When',
                body: () =>
                  task.status === 'done' ? (
                    <p className="settings__hint">Done: nothing left to schedule.</p>
                  ) : (
                    <>
                      <div className="row wrap">
                        <button
                          className="btn btn--sm btn--primary"
                          onClick={() => {
                            const when = scheduleBest(task.id) ?? scheduleSoon(task.id)
                            onMsg(when ? `Scheduled for ${when}` : 'No free time found in the next 3 weeks')
                          }}
                        >
                          🗓 Book the suggested time
                        </button>
                        {upcoming.length > 0 && <span className="small dim">{upcoming.length} session{upcoming.length === 1 ? '' : 's'} booked</span>}
                      </div>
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
                          onMsg(`Booked ${slotLabel(s)}. Its other future time was freed.`)
                        }}
                      />
                      <p className="settings__hint">Picking a slot books it on the calendar and moves any time this task already had there.</p>
                    </>
                  ),
              },
              { key: 'reminders', label: `🔔 Reminders${reminders ? ` ${reminders}` : ''}`, body: () => <TaskReminders taskId={task.id} projectId={task.projectId} title={task.title} /> },
            ]}
          />
        </div>
      </div>
    </section>
  )
}

/** Quick date picks: Today, Tomorrow, Friday, Next week, or any day; ✕ clears. */
function DateChips({ value, onChange, label }: { value: string | null; onChange: (v: string | null) => void; label: string }) {
  const today = new Date(todayStr() + 'T00:00')
  const fri = addDays(today, ((5 - today.getDay() + 7) % 7) || 7)
  const picks: [string, string][] = [
    ['Today', todayStr()],
    ['Tomorrow', ymd(addDays(today, 1))],
    ['Friday', ymd(fri)],
    ['Next week', ymd(addDays(today, ((8 - today.getDay()) % 7) || 7))],
  ]
  const custom = value && !picks.some(([, d]) => d === value)
  return (
    <div className="tchips">
      {picks.map(([l, d]) => (
        <button key={l} className={`tchip ${value === d ? 'is-on' : ''}`} aria-pressed={value === d} onClick={() => onChange(value === d ? null : d)}>
          {l}
        </button>
      ))}
      <label className={`tchip tchip--date ${custom ? 'is-on' : ''}`} title="Pick a day">
        📅 {custom ? parseYmd(value!).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: parseYmd(value!).getFullYear() === today.getFullYear() ? undefined : 'numeric' }) : 'Pick'}
        <input type="date" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} aria-label={label} />
      </label>
      {value && (
        <button className="icon-btn tchip__clear" title="Clear" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onChange(null)}>
          ✕
        </button>
      )}
    </div>
  )
}

export function TaskPanel({ taskId, onCollapse }: { taskId: string; onCollapse?: () => void }) {
  return <Taskpad taskId={taskId} mode="pane" onCollapse={onCollapse} />
}

/**
 * The Taskpad: work mode for one task, the same layout wherever a task is
 * looked up (the task pane, the Now page, a routine's editor). The objective
 * and steps come first, then notes, details, plan, output and, for a routine,
 * its own section; files, feeds, media, contacts, meetings, bookmarks, emails
 * and recent notifications sit alongside ("page") or below ("pane").
 */
export function Taskpad({ taskId, mode, onCollapse, onClose, bar, top }: { taskId: string; mode: 'pane' | 'page'; onCollapse?: () => void; onClose?: () => void; bar?: React.ReactNode; top?: React.ReactNode }) {
  const p = usePlanner()
  const nav = useNav()
  const task = p.get('tasks', taskId)
  const [msg, setMsg] = useState<string | null>(null)
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [tabPick, setTabPick] = useState<PadTab>(() => (localStorage.getItem(TAB_KEY) as PadTab) || 'steps')
  const setTab = (k: PadTab) => {
    localStorage.setItem(TAB_KEY, k)
    setTabPick(k)
  }
  if (!task) return null
  const set = (changes: Partial<Task>, label = 'Updated task') => store.patch('tasks', task.id, changes, label)
  const ws = p.get('workstreams', task.workstreamId)
  const repeatRoutine = task.routineId ? p.get('routineItems', task.routineId) : undefined
  const project = p.get('projects', task.projectId)
  const contacts = task.contactIds.map((id) => p.get('contacts', id)).filter(Boolean)
  // Gmail threads linked to this task, newest first: Draft reply answers these.
  const mailLinks = p
    .list('links')
    .filter((l) => l.taskId === task.id && l.kind === 'email' && l.source === 'gmail')
    .sort((a, b) => String(b.meta.date ?? '').localeCompare(String(a.meta.date ?? '')))
  const counts = {
    emails: p.list('links').filter((l) => l.taskId === task.id && l.kind === 'email').length,
    files: p.list('links').filter((l) => l.taskId === task.id && l.kind === 'file').length,
    links: p.list('links').filter((l) => l.taskId === task.id && l.kind === 'url' && !isNoteLink(l)).length,
    notes: p.list('links').filter((l) => l.taskId === task.id && isNoteLink(l)).length,
    deps: (task.dependsOn?.length ?? 0) + taskDependents(task.id).length,
    blocked: openPrereqs(task).length,
    contacts: contacts.length,
  }
  const loggedHours = p.list('activity').filter((a) => a.taskId === task.id && a.kind === 'work').reduce((h, a) => h + (a.hours ?? 0), 0)
  const rPeriod = repeatRoutine ? taskRoutinePeriod(task, repeatRoutine.cadence) : ''
  const rProg = repeatRoutine ? stepProgress(repeatRoutine, checkFor(repeatRoutine.id, rPeriod)) : { done: 0, of: 0 }
  const stepsOf = task.subtasks.length + rProg.of
  const stepsDone = task.subtasks.filter((x) => x.done).length + rProg.done
  const nowIso = new Date().toISOString()
  const sessions = p.list('blocks').filter((b) => b.taskId === task.id && b.end >= nowIso).length
  const remCount = p.list('reminders').filter((r) => r.taskId === task.id && !r.doneAt).length
  const ctxCount =
    referencesFor({ projectIds: [task.projectId], taskId: task.id }).filter((r) => !r.inherited).length +
    counts.emails + contacts.length + (task.dependsOn?.length ?? 0) + taskDependents(task.id).length +
    p.list('meetings').filter((m) => m.taskId === task.id).length
  const alertCount = recentNotificationCount({ taskId: task.id, routineId: task.routineId ?? null, projectId: task.projectId })
  const openOcc = repeatRoutine ? openOccurrences(repeatRoutine).length : 0
  const tabs: { k: PadTab; icon: string; label: string; title: string; count?: string | number; warn?: boolean }[] = [
    { k: 'steps', icon: '☑', label: 'Steps', title: stepsOf ? `Steps: ${stepsDone} of ${stepsOf} done` : 'Steps', count: stepsOf ? `${stepsDone}/${stepsOf}` : undefined },
    { k: 'details', icon: '⚙', label: 'Details', title: `Details: ${project?.name ?? ''} › ${ws?.name ?? ''} · ${task.priority}${task.dueDate ? ` · due ${task.dueDate}` : ''}`, warn: counts.blocked > 0 },
    { k: 'notes', icon: '✎', label: 'Notes', title: task.notes.trim() ? 'Notes' : 'Notes (empty)', count: task.notes.trim() ? '•' : undefined },
    { k: 'plan', icon: '🗓', label: 'Plan', title: `Plan & reminders: ${sessions} session${sessions === 1 ? '' : 's'} booked, ${remCount} reminder${remCount === 1 ? '' : 's'}`, count: sessions + remCount || undefined },
    { k: 'output', icon: '📤', label: 'Output', title: task.output?.name ? `Output: ${task.output.name}` : 'Output', count: hasOutputFile(task.output) ? 1 : undefined },
    ...(task.recurrence !== 'none' ? [{ k: 'routine' as PadTab, icon: '🔁', label: 'Routine', title: `${CADENCE_LABEL[task.recurrence]} routine${openOcc ? `: ${openOcc} to do` : ''}`, count: openOcc || undefined }] : []),
    ...(mode === 'pane'
      ? [
          { k: 'context' as PadTab, icon: '🧭', label: 'Context', title: `Files, contacts, meetings, bookmarks, media, emails${ctxCount ? `: ${ctxCount}` : ''}`, count: ctxCount || undefined, warn: counts.blocked > 0 },
          { k: 'alerts' as PadTab, icon: '🔔', label: 'Alerts', title: `Recent notifications${alertCount ? `: ${alertCount}` : ''}`, count: alertCount || undefined },
        ]
      : []),
    { k: 'history', icon: '🕘', label: 'History', title: `History${loggedHours ? `: ${formatHours(loggedHours)} logged` : ''}`, count: loggedHours ? formatHours(loggedHours) : undefined },
  ]
  const tab: PadTab = tabs.some((t) => t.k === tabPick) ? tabPick : 'steps'

  return (
    <aside className={`tpanel tpanel--${mode}`} onKeyDown={(e) => e.stopPropagation()}>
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
        {repeatRoutine && isDocRoutine(task, repeatRoutine) && (
          <span className="docrep" title="A routine that produces a document each time" aria-label="Recurring document">
            📄<span className="docrep__loop">🔁</span>
          </span>
        )}
        {repeatRoutine && (
          <span className="tpanel__ring">
            <RoutineRing item={repeatRoutine} color={ws ? wsColor(ws) : project?.color ?? '#8b5cf6'} size={40} />
          </span>
        )}
        {task.status !== 'done' && <TimerButton task={task} big />}
        {bar}
        {mode === 'pane' && (
          <button
            className="icon-btn"
            title="Open in work mode (the Now page)"
            aria-label="Open in work mode"
            onClick={() => {
              setNowPick(`task:${task.id}`)
              nav.openTask(null)
              nav.go({ name: 'now' })
            }}
          >
            ⤢
          </button>
        )}
        {onCollapse && (
          <button className="icon-btn tpanel__fold" title="Fold the task pane" aria-label="Fold the task pane" onClick={onCollapse}>
            »
          </button>
        )}
        {(mode === 'pane' || onClose) && (
          <button className="icon-btn" title="Close (Esc)" onClick={() => (onClose ? onClose() : nav.openTask(null))}>
            ✕
          </button>
        )}
      </header>

      <div className="tpanel__body">
        {msg && <p className="settings__hint">{msg}</p>}
        {top}
        <div className={`tpad tpad--${mode}`}>
        <div className="tpad__grid">
        <div className="tpad__main">
        <TaskObjective task={task} />
        <nav className="ptabs" role="tablist" aria-label="Task sections">
          {tabs.map((t) => (
            <button
              key={t.k}
              role="tab"
              aria-selected={tab === t.k}
              className={`ptab ${tab === t.k ? 'is-on' : ''} ${t.warn ? 'ptab--warn' : ''}`}
              title={t.title}
              aria-label={t.title}
              onClick={() => setTab(t.k)}
            >
              <span className="ptab__icon" aria-hidden>
                {t.icon}
              </span>
              <span className="ptab__label">{t.label}</span>
              {t.count ? <span className="ptab__count">{t.count}</span> : null}
            </button>
          ))}
        </nav>
        <div className="ptabs__body" role="tabpanel">
        {tab === 'steps' && (
          <>
            {repeatRoutine && (
              <section className="tpad__sec">
                <RoutineSteps item={repeatRoutine} period={taskRoutinePeriod(task, repeatRoutine.cadence)} label={`Routine steps · ${periodKeyLabel(taskRoutinePeriod(task, repeatRoutine.cadence))}`} />
              </section>
            )}
            <TaskSteps task={task} />
          </>
        )}
        {tab === 'details' && (<>
        <TaskWorkTime projectId={task.projectId} workstreamId={task.workstreamId} />
        <div className="tfields">
          <div className="tfield">
            <span className="tfield__label">Project</span>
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
          </div>
          <div className="tfield">
            <span className="tfield__label">Workstream</span>
            {workstreamsOf(task.projectId).length <= 6 ? (
              <div className="tchips">
                {workstreamsOf(task.projectId).map((w) => (
                  <button key={w.id} className={`tchip ${task.workstreamId === w.id ? 'is-on' : ''}`} aria-pressed={task.workstreamId === w.id} onClick={() => moveTask(task.id, w.id)}>
                    {wsTitle(w)}
                  </button>
                ))}
              </div>
            ) : (
              <select value={task.workstreamId} onChange={(e) => moveTask(task.id, e.target.value)}>
                {workstreamsOf(task.projectId).map((w) => (
                  <option key={w.id} value={w.id}>
                    {wsTitle(w)}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="tfield">
            <span className="tfield__label">Status</span>
            <Segmented
              value={task.status}
              onChange={(v) => set({ status: v, completedAt: v === 'done' ? new Date().toISOString() : null })}
              options={[
                { value: 'todo', label: 'To do' },
                { value: 'doing', label: 'Doing' },
                { value: 'waiting', label: 'Waiting' },
                { value: 'done', label: 'Done' },
              ]}
            />
          </div>
          <div className="tfield">
            <span className="tfield__label">Priority</span>
            <Segmented
              value={task.priority}
              onChange={(v) => set({ priority: v })}
              options={[
                { value: 'high', label: 'High' },
                { value: 'med', label: 'Med' },
                { value: 'low', label: 'Low' },
              ]}
            />
          </div>
          <div className="tfield">
            <span className="tfield__label">Estimate</span>
            <div className="tslider">
              <input
                type="range"
                min={0}
                max={8}
                step={0.25}
                value={Math.min(8, task.estimateHours)}
                onChange={(e) => set({ estimateHours: Number(e.target.value) })}
                aria-label="Estimate in hours"
              />
              <b className="tslider__val">{task.estimateHours ? formatHours(task.estimateHours) : 'none'}</b>
            </div>
          </div>
          <div className="tfield">
            <span className="tfield__label">Due</span>
            <DateChips value={task.dueDate} onChange={(v) => set({ dueDate: v })} label="Due date" />
          </div>
          <div className="tfield">
            <span className="tfield__label">Follow up</span>
            <DateChips value={task.followUpDate ?? null} onChange={(v) => set({ followUpDate: v })} label="Follow-up date" />
          </div>
          {task.recurrence === 'none' && (
            <div className="tfield">
              <span className="tfield__label">🔁 Repeats</span>
              <Segmented
                value={task.recurrence}
                onChange={(v) => setTaskRepeat(task, v)}
                options={[
                  { value: 'none', label: 'Once' },
                  { value: 'daily', label: 'Daily' },
                  { value: 'weekly', label: 'Weekly' },
                  { value: 'monthly', label: 'Monthly' },
                  { value: 'quarterly', label: 'Qtr' },
                  { value: 'yearly', label: 'Yearly' },
                ]}
              />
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
          {mailLinks.length > 0 ? (
            <button className={`btn btn--sm ${replyTo ? 'btn--primary' : ''}`} aria-expanded={!!replyTo} onClick={() => setReplyTo(replyTo ? null : mailLinks[0].id)} title="Claude reads the linked email thread and drafts a reply">
              ✍ Draft reply
            </button>
          ) : (
            <a className="btn btn--sm" href={composeUrl(contacts.flatMap((c) => c!.emails.slice(0, 1)), task.title)} target="_blank" rel="noreferrer" title="No email linked to this task: opens a new Gmail message">
              ✉ Draft email
            </a>
          )}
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
        {replyTo && (() => {
          const l = mailLinks.find((x) => x.id === replyTo) ?? mailLinks[0]
          return (
            <>
              {mailLinks.length > 1 && (
                <select value={l.id} onChange={(e) => setReplyTo(e.target.value)} aria-label="Which email to reply to">
                  {mailLinks.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.title}
                    </option>
                  ))}
                </select>
              )}
              <ReplyComposer
                key={l.id}
                threadId={l.externalId}
                account={(l.meta.account as string | undefined) || undefined}
                url={l.url}
                context={[`Task: ${task.title}`, task.notes?.trim() ? `Task notes: ${task.notes.trim().slice(0, 2000)}` : ''].filter(Boolean).join('\n')}
                onClose={() => setReplyTo(null)}
              />
            </>
          )
        })()}
        </>)}
        {tab === 'notes' && (
          <section className="tpad__sec">
            <InlineText multiline className="notes" value={task.notes} placeholder="Add notes (Ctrl+Enter to save)" onSave={(v) => set({ notes: v }, 'Edited notes')} />
          </section>
        )}
        {tab === 'plan' && <TaskPlan task={task} onMsg={setMsg} />}
        {tab === 'output' && <TaskOutputCard task={task} />}
        {tab === 'routine' && task.recurrence !== 'none' && (
          <section className="tpad__sec tpad__sec--routine" aria-label="Routine">
            <div className="panel-sub">🔁 {CADENCE_LABEL[task.recurrence]} routine</div>
            <TaskRoutineCard task={task} />
            {!top && repeatRoutine && <RoutineSettingsBlock item={repeatRoutine} />}
            {!top && (
              <>
                <div className="panel-sub">🔔 Notifications</div>
                <TaskReminders taskId={task.id} projectId={task.projectId} title={task.title} />
              </>
            )}
          </section>
        )}
        {tab === 'context' && <TaskContext task={task} />}
        {tab === 'alerts' && <RecentNotifications taskId={task.id} routineId={task.routineId ?? null} projectId={task.projectId} />}
        {tab === 'history' && <TaskHistory task={task} />}
        </div>
        </div>
        {mode === 'page' && (
          <div className="tpad__side">
            <RecentNotifications taskId={task.id} routineId={task.routineId ?? null} projectId={task.projectId} />
            <TaskContext task={task} />
          </div>
        )}
        </div>
        </div>
      </div>
    </aside>
  )
}

export { getThread }
