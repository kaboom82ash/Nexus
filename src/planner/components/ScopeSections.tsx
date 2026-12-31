import { useState, type ReactNode } from 'react'
import { store, usePlanner } from '../store'
import { useNav } from '../ui'
import { MeetingList, openMeeting, startMeetingFor } from '../views/Meetings'
import { References, referencesFor, type RefScope } from './References'
import { ContactsTab, TaskAttachments } from './TaskPanel'
import { MediaSummaries } from './MediaSummaries'
import { isMediaLink } from '../media'
import { assignSub, isSavedHolder, subscriberText } from '../mediaFeeds'
import type { MediaSub, Task } from '../types'

/**
 * The same five sections on a task, a workstream, a project and a parent
 * project (which rolls up its sub-projects): Meetings, Bookmarks, Files,
 * Contacts, and Media & feeds. Same order, names, icons and colours
 * everywhere, so each one looks and works alike wherever it shows.
 */

export type SectionKey = 'meetings' | 'bookmarks' | 'files' | 'contacts' | 'media'
export const SECTION_KEYS: SectionKey[] = ['meetings', 'bookmarks', 'files', 'contacts', 'media']
export const SECTION_NAMES: Record<SectionKey, string> = { meetings: 'Meetings', bookmarks: 'Bookmarks', files: 'Files', contacts: 'Contacts', media: 'Media & feeds' }
export const SECTION_ICONS: Record<SectionKey, string> = { meetings: '🎙', bookmarks: '🔖', files: '📁', contacts: '👤', media: '🎬' }
export const SECTION_COLORS: Record<SectionKey, string> = { meetings: '#ef4444', bookmarks: '#06b6d4', files: '#f97316', contacts: '#22c55e', media: '#a855f7' }

export type Scope = RefScope

const level = (s: Scope) => (s.taskId ? 'task' : s.workstreamId ? 'ws' : 'project')

/** Tasks a scope covers: the task itself, a workstream's tasks, or every task of the project(s). */
function scopeTasks(s: Scope): Task[] {
  if (s.taskId) {
    const t = store.get('tasks', s.taskId)
    return t ? [t] : []
  }
  const all = store.list('tasks')
  return s.workstreamId ? all.filter((t) => t.workstreamId === s.workstreamId) : all.filter((t) => s.projectIds.includes(t.projectId))
}

function scopeMeetings(s: Scope) {
  return store
    .list('meetings')
    .filter((m) => (s.taskId ? m.taskId === s.taskId : s.workstreamId ? m.workstreamId === s.workstreamId : !!m.projectId && s.projectIds.includes(m.projectId)))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
}

/** Followed sources assigned here. A workstream also shows its tasks' sources; a project, all of its own. */
export function scopeSubs(s: Scope): MediaSub[] {
  const wsTaskIds = s.workstreamId ? new Set(scopeTasks(s).map((t) => t.id)) : null
  return store
    .list('mediaSubs')
    .filter((m) => (s.taskId ? m.taskId === s.taskId : s.workstreamId ? m.workstreamId === s.workstreamId || (!!m.taskId && !!wsTaskIds?.has(m.taskId)) : !!m.projectId && s.projectIds.includes(m.projectId)))
    .sort((a, b) => a.title.localeCompare(b.title))
}

function scopeMediaLinks(s: Scope) {
  const ids = new Set(scopeTasks(s).map((t) => t.id))
  return store.list('links').filter((l) => !!l.taskId && ids.has(l.taskId) && isMediaLink(l))
}

/** People on the scope's tasks, with how many open tasks each is on. */
function scopePeople(s: Scope) {
  const open = new Map<string, number>()
  const all = new Set<string>()
  for (const t of scopeTasks(s))
    for (const c of t.contactIds) {
      all.add(c)
      if (t.status !== 'done') open.set(c, (open.get(c) ?? 0) + 1)
    }
  return [...all]
    .map((id) => store.get('contacts', id))
    .filter((c): c is NonNullable<typeof c> => !!c)
    .sort((a, b) => (open.get(b.id) ?? 0) - (open.get(a.id) ?? 0) || a.name.localeCompare(b.name))
    .map((c) => ({ c, open: open.get(c.id) ?? 0 }))
}

/** How many items each section holds (shown on its header). */
export function sectionCount(key: SectionKey, s: Scope): number {
  switch (key) {
    case 'meetings':
      return store.settings.meetingsOn === false ? 0 : scopeMeetings(s).length
    case 'bookmarks':
      return referencesFor(s, ['web', 'note']).filter((r) => !r.inherited).length
    case 'files':
      return referencesFor(s, ['file']).filter((r) => !r.inherited).length
    case 'contacts':
      return scopePeople(s).length
    case 'media':
      return scopeSubs(s).length + scopeMediaLinks(s).length
  }
}

// ---- bodies -----------------------------------------------------------------------

function MeetingsBody({ scope }: { scope: Scope }) {
  const p = usePlanner()
  const nav = useNav()
  if (p.settings.meetingsOn === false) return <p className="settings__hint">Meetings are turned off in Settings.</p>
  const list = scopeMeetings(scope)
  const task = scope.taskId ? p.get('tasks', scope.taskId) : undefined
  const ws = scope.workstreamId ? p.get('workstreams', scope.workstreamId) : undefined
  const projectId = task?.projectId ?? ws?.projectId ?? scope.projectIds[0]
  const many = !scope.taskId && !scope.workstreamId && scope.projectIds.length > 1
  return (
    <div className="ssec__body">
      {list.length === 0 && <p className="settings__hint">No meetings yet. Notes and to-dos from meetings you record here show up in this list.</p>}
      {scope.taskId || scope.workstreamId || !many ? (
        <MeetingList taskId={scope.taskId} workstreamId={scope.taskId ? undefined : scope.workstreamId} projectId={projectId} />
      ) : (
        <div className="mtg__mini">
          {list.slice(0, 10).map((m) => (
            <button key={m.id} className="ssec__row" onClick={() => openMeeting(nav.go, m.id)}>
              <span className="grow">{m.title}</span>
              <span className="small dim">
                {p.get('projects', m.projectId ?? '')?.name ?? ''} · {new Date(m.startedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="ssec__add">
        <button className="btn btn--sm" onClick={() => startMeetingFor(nav.go, { projectId, workstreamId: task?.workstreamId ?? ws?.id ?? null, taskId: task?.id ?? null })}>
          ＋ Record or add a meeting
        </button>
      </div>
    </div>
  )
}

function ContactsBody({ scope }: { scope: Scope }) {
  const p = usePlanner()
  const nav = useNav()
  if (scope.taskId) {
    const t = p.get('tasks', scope.taskId)
    return t ? <ContactsTab task={t} /> : null
  }
  const people = scopePeople(scope)
  return (
    <div className="ssec__body">
      {people.length === 0 && <p className="settings__hint">No contacts yet. Add people to tasks (or type +name in quick add) and they show up here.</p>}
      {people.map(({ c, open }) => (
        <div key={c.id} className="contactrow" onClick={() => nav.go({ name: 'contacts' })}>
          <div className="contactrow__avatar">{c.name.slice(0, 1).toUpperCase()}</div>
          <div className="grow">
            <div className="contactrow__name">{c.name}</div>
            <div className="contactrow__sub">{[c.emails[0], c.company].filter(Boolean).join(' · ')}</div>
          </div>
          <span className="chip">{open} open</span>
        </div>
      ))}
    </div>
  )
}

const KIND_ICON = { youtube: '▶', spotify: '🎧', podcast: '🎙', rss: '📰' } as const

function MediaBody({ scope }: { scope: Scope }) {
  const p = usePlanner()
  const nav = useNav()
  const [pick, setPick] = useState('')
  const subs = scopeSubs(scope)
  const ids = new Set(subs.map((s) => s.id))
  const eps = p
    .list('mediaEpisodes')
    .filter((e) => ids.has(e.subId))
    .sort((a, b) => Number(!!a.readAt) - Number(!!b.readAt) || (b.published ?? b.foundAt).localeCompare(a.published ?? a.foundAt))
    .slice(0, 5)
  const task = scope.taskId ? p.get('tasks', scope.taskId) : undefined
  const ws = scope.workstreamId ? p.get('workstreams', scope.workstreamId) : undefined
  const projectId = task?.projectId ?? ws?.projectId ?? scope.projectIds[0]
  const others = p
    .list('mediaSubs')
    .filter((s) => !ids.has(s.id))
    .sort((a, b) => Number(!!a.projectId) - Number(!!b.projectId) || a.title.localeCompare(b.title))
  const links = scope.taskId ? [] : scopeMediaLinks(scope)
  const open = () => {
    localStorage.setItem('nexus.planner.mediaSubFilter', JSON.stringify({ project: projectId, workstream: ws?.id ?? task?.workstreamId ?? 'all', task: task?.id ?? 'all' }))
    localStorage.setItem('nexus.planner.mediaTab', 'following')
    nav.go({ name: 'utilities' })
  }
  return (
    <div className="ssec__body">
      {subs.length === 0 && <p className="settings__hint">No channels, shows or feeds here yet. Assign one you follow below.</p>}
      {subs.map((s) => {
        const unseen = p.list('mediaEpisodes').filter((e) => e.subId === s.id && !e.readAt).length
        return (
          <div key={s.id} className="ssec__row">
            <span aria-hidden>{KIND_ICON[s.kind]}</span>
            <span className="grow">
              {s.url ? (
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.title}
                </a>
              ) : (
                s.title
              )}
              {subscriberText(s.subscribers) && <span className="small dim"> · {subscriberText(s.subscribers)}</span>}
              {isSavedHolder(s) && <span className="small dim"> · ★ saved items</span>}
            </span>
            {unseen > 0 && <span className="mf__count">{unseen} new</span>}
            <button className="icon-btn" title="Remove from here (keeps following)" aria-label={`Unassign ${s.title}`} onClick={() => assignSub(s.id, { projectId: null, workstreamId: null, taskId: null })}>
              ✕
            </button>
          </div>
        )
      })}
      {eps.length > 0 && (
        <>
          <div className="panel-sub">Latest</div>
          {eps.map((e) => (
            <a key={e.id} className={`ssec__row ${e.readAt ? 'dim' : ''}`} href={e.url} target="_blank" rel="noreferrer" onClick={() => !e.readAt && store.patch('mediaEpisodes', e.id, { readAt: new Date().toISOString() })}>
              <span className="grow">{e.title}</span>
              <span className="small dim">{e.channel}</span>
            </a>
          ))}
        </>
      )}
      {links.length > 0 && (
        <>
          <div className="panel-sub">Video & podcast notes on tasks</div>
          {links.slice(0, 8).map((l) => (
            <button key={l.id} className="ssec__row" onClick={() => nav.openTask(l.taskId!)}>
              <span aria-hidden>{l.meta.media === 'spotify' ? '🎧' : '▶'}</span>
              <span className="grow">{l.title}</span>
              <span className="small dim">↳ {p.get('tasks', l.taskId!)?.title ?? 'task'}</span>
            </button>
          ))}
        </>
      )}
      <div className="ssec__add row wrap">
        {others.length > 0 && (
          <>
            <select className="input input--sm" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="A followed source to assign here">
              <option value="">Assign a followed source…</option>
              {others.map((s) => (
                <option key={s.id} value={s.id}>
                  {KIND_ICON[s.kind]} {s.title}
                  {s.projectId ? ` (in ${p.get('projects', s.projectId)?.name ?? 'another project'})` : ''}
                </option>
              ))}
            </select>
            <button
              className="btn btn--sm"
              disabled={!pick}
              onClick={() => {
                assignSub(pick, { projectId, workstreamId: task?.workstreamId ?? ws?.id ?? null, taskId: task?.id ?? null })
                setPick('')
              }}
            >
              Assign
            </button>
          </>
        )}
        <button className="btn btn--sm btn--ghost" onClick={open}>
          Open in Media & feeds
        </button>
      </div>
      {task && (
        <>
          <div className="panel-sub">Video & podcast notes</div>
          <MediaSummaries taskId={task.id} embedded />
        </>
      )}
    </div>
  )
}

/** One section's content for a scope (no header: tiles and the task panel add their own frame). */
export function SectionBody({ k, scope }: { k: SectionKey; scope: Scope }) {
  usePlanner()
  switch (k) {
    case 'meetings':
      return <MeetingsBody scope={scope} />
    case 'bookmarks':
      return <References scope={scope} only={['web', 'note']} />
    case 'files': {
      const t = scope.taskId ? store.get('tasks', scope.taskId) : undefined
      return (
        <>
          <References scope={scope} only={['file']} />
          {t && <TaskAttachments task={t} />}
        </>
      )
    }
    case 'contacts':
      return <ContactsBody scope={scope} />
    case 'media':
      return <MediaBody scope={scope} />
  }
}

/** The shared section header: tinted icon badge, name, count, and a fold toggle remembered per level. */
export function ScopeSection({ k, scope, children }: { k: SectionKey; scope: Scope; children?: ReactNode }) {
  usePlanner()
  const key = `nexus.planner.ssec.${level(scope)}.${k}`
  const n = sectionCount(k, scope)
  const [open, setOpenState] = useState(() => {
    const v = localStorage.getItem(key)
    return v === null ? n > 0 : v === '1'
  })
  const setOpen = (v: boolean) => {
    setOpenState(v)
    localStorage.setItem(key, v ? '1' : '0')
  }
  return (
    <section className={`ssec ${open ? 'is-open' : ''}`} aria-label={SECTION_NAMES[k]}>
      <button className="ssec__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <SectionIcon k={k} />
        <span className="ssec__name">{SECTION_NAMES[k]}</span>
        {n > 0 && <span className="ssec__count">{n}</span>}
        <span className="grow" />
        <span className="ssec__chev" aria-hidden>
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && <div className="ssec__content">{children ?? <SectionBody k={k} scope={scope} />}</div>}
    </section>
  )
}

export function SectionIcon({ k }: { k: SectionKey }) {
  return (
    <span className="ssec__icon" style={{ ['--ssec-c' as string]: SECTION_COLORS[k] }} aria-hidden>
      {SECTION_ICONS[k]}
    </span>
  )
}

/** All five sections, in the standard order. */
export function ScopeSections({ scope }: { scope: Scope }) {
  const p = usePlanner()
  return (
    <div className="ssecs">
      {SECTION_KEYS.filter((k) => k !== 'meetings' || p.settings.meetingsOn !== false).map((k) => (
        <ScopeSection key={k} k={k} scope={scope} />
      ))}
    </div>
  )
}
