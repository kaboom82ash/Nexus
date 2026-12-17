import { useState } from 'react'
import { store, usePlanner } from '../store'
import {
  compareUrgency,
  createTask,
  deleteProject,
  ensureContact,
  ensureWorkstream,
  isOverdue,
  projectStats,
  tasksOf,
} from '../actions'
import { formatHours, formatTime, startOfWeek } from '../dates'
import { projectWeekLoad } from '../scheduleOps'
import { relatedEvents, searchThreads, googleMock, GoogleAuthNeeded, type ThreadSummary } from '../google'
import { Board } from '../components/Board'
import { TaskRow } from '../components/TaskRow'
import { ProjectFiles } from '../components/ProjectFiles'
import { linkThread } from '../components/TaskPanel'
import { addFromLine } from '../components/QuickAdd'
import { ProjectRoutines, SessionEditor } from './Routines'
import { Gantt } from './Timeline'
import { sessionIntervals } from '../scheduler'
import { Card, Empty, InlineText, ProgressBar, errorText, useAsync, useNav } from '../ui'
import { PROJECT_COLORS, type Project } from '../types'

const TILES = ['board', 'timeline', 'focus', 'routines', 'sessions', 'files', 'emails', 'contacts', 'events', 'keyinfo', 'activity'] as const
type TileKey = (typeof TILES)[number]
const TILE_NAMES: Record<TileKey, string> = {
  board: 'Workstreams',
  timeline: 'Timeline',
  focus: 'This week & overdue',
  routines: 'Routines',
  sessions: 'Work sessions & time slots',
  files: 'Files',
  emails: 'Recent emails',
  contacts: 'People',
  events: 'Upcoming events',
  keyinfo: 'Key info',
  activity: 'Activity',
}
const LAYOUT_KEY = 'nexus.planner.layout.v1'

function loadLayout(): { order: TileKey[]; hidden: TileKey[] } {
  try {
    const raw = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}')
    const order = (raw.order ?? []).filter((k: TileKey) => TILES.includes(k))
    for (const k of TILES) if (!order.includes(k)) order.push(k)
    return { order, hidden: raw.hidden ?? [] }
  } catch {
    return { order: [...TILES], hidden: [] }
  }
}

function useProjectEmailQuery(project: Project) {
  const p = usePlanner()
  if (project.gmailQuery.trim()) return project.gmailQuery
  const emails = new Set<string>()
  for (const t of p.list('tasks')) {
    if (t.projectId !== project.id) continue
    for (const cid of t.contactIds) for (const e of p.get('contacts', cid)?.emails ?? []) emails.add(e)
  }
  const people = [...emails].slice(0, 6).map((e) => `from:${e} OR to:${e}`)
  return people.length ? people.join(' OR ') : `"${project.name}"`
}

function EmailsTile({ project }: { project: Project }) {
  const nav = useNav()
  const q = useProjectEmailQuery(project)
  const [interactive, setInteractive] = useState(false)
  const res = useAsync(() => searchThreads(q, 6, interactive), [q, interactive])
  const makeTask = (t: ThreadSummary) => {
    const id = store.transact(`Task from “${t.subject}”`, () => {
      const ws = ensureWorkstream(project.id)
      const contact = ensureContact(t.from || t.fromEmail, t.fromEmail)
      const task = createTask({ title: t.subject, projectId: project.id, workstreamId: ws.id, contactIds: [contact.id], notes: t.snippet })
      linkThread(task, t)
      return task.id
    })
    nav.openTask(id)
  }
  return (
    <>
      <div className="small dim">
        Search:{' '}
        <InlineText
          value={project.gmailQuery}
          placeholder={`${q} (click to set)`}
          onSave={(v) => store.patch('projects', project.id, { gmailQuery: v }, 'Changed project email search')}
        />
      </div>
      {googleMock() && <p className="settings__hint">Sample emails until a Google Client ID is set.</p>}
      {res.error instanceof GoogleAuthNeeded ? (
        <p className="settings__hint">
          Gmail is not connected.{' '}
          <button className="btn btn--sm btn--primary" onClick={() => setInteractive(true)}>
            Connect Gmail
          </button>
        </p>
      ) : (
        res.error && <p className="widget__error">{errorText(res.error)}</p>
      )}
      {res.data?.map((t) => (
        <div key={t.id} className="mailrow mailrow--compact">
          <a className="mailrow__main" href={t.url} target="_blank" rel="noreferrer">
            <div className="mailrow__subject">{t.subject}</div>
            <div className="mailrow__meta">
              {t.from} · {new Date(t.date).toLocaleDateString()}
            </div>
          </a>
          <button className="btn btn--sm" onClick={() => makeTask(t)} title="Make a task from this email">
            + Task
          </button>
        </div>
      ))}
      {res.data?.length === 0 && <p className="settings__hint">No matching emails.</p>}
    </>
  )
}

function EventsTile({ project }: { project: Project }) {
  const p = usePlanner()
  const emails = new Set<string>()
  for (const t of p.list('tasks')) if (t.projectId === project.id) for (const c of t.contactIds) for (const e of p.get('contacts', c)?.emails ?? []) emails.add(e)
  const [interactive, setInteractive] = useState(false)
  const res = useAsync(
    () => relatedEvents([project.name], [...emails], interactive),
    [project.name, [...emails].join(), interactive],
  )
  const upcoming = (res.data ?? []).filter((e) => new Date(e.end) > new Date()).slice(0, 6)
  return (
    <>
      {res.error instanceof GoogleAuthNeeded ? (
        <p className="settings__hint">
          Calendar is not connected.{' '}
          <button className="btn btn--sm btn--primary" onClick={() => setInteractive(true)}>
            Connect Calendar
          </button>
        </p>
      ) : (
        res.error && <p className="widget__error">{errorText(res.error)}</p>
      )}
      {upcoming.map((e) => (
        <a key={e.id} className="linkrow" href={e.url} target="_blank" rel="noreferrer">
          <span className="linkrow__icon">📆</span>
          <span className="linkrow__main">
            <div className="linkrow__title">{e.title}</div>
            <div className="linkrow__sub">
              {new Date(e.start).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} {formatTime(new Date(e.start))}
            </div>
          </span>
        </a>
      ))}
      {res.data && upcoming.length === 0 && (
        <p className="settings__hint">No upcoming events mention “{project.name}” or this project’s people.</p>
      )}
    </>
  )
}

function ContactsTile({ project }: { project: Project }) {
  const p = usePlanner()
  const nav = useNav()
  const counts = new Map<string, number>()
  for (const t of p.list('tasks')) {
    if (t.projectId !== project.id || t.status === 'done') continue
    for (const c of t.contactIds) counts.set(c, (counts.get(c) ?? 0) + 1)
  }
  const all = new Set<string>()
  for (const t of p.list('tasks')) if (t.projectId === project.id) t.contactIds.forEach((c) => all.add(c))
  const people = [...all].map((id) => p.get('contacts', id)).filter(Boolean)
  if (!people.length) return <p className="settings__hint">Add people to tasks (+name in quick add) and they show up here.</p>
  return (
    <>
      {people.map((c) => (
        <div key={c!.id} className="contactrow" onClick={() => nav.go({ name: 'contacts' })}>
          <div className="contactrow__avatar">{c!.name.slice(0, 1).toUpperCase()}</div>
          <div className="grow">
            <div className="contactrow__name">{c!.name}</div>
            <div className="contactrow__sub">{c!.emails[0] ?? ''}</div>
          </div>
          <span className="chip">{counts.get(c!.id) ?? 0} open</span>
        </div>
      ))}
    </>
  )
}

export function ProjectDashboard({ id }: { id: string }) {
  const p = usePlanner()
  const nav = useNav()
  const project = p.get('projects', id)
  const [showDone, setShowDone] = useState(false)
  const [customize, setCustomize] = useState(false)
  const [layout, setLayout] = useState(loadLayout)
  const [qa, setQa] = useState('')
  if (!project) return <Empty icon="🤷" title="Project not found" />

  const saveLayout = (l: typeof layout) => {
    setLayout(l)
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(l))
  }
  const move = (k: TileKey, d: -1 | 1) => {
    const order = [...layout.order]
    const i = order.indexOf(k)
    const j = i + d
    if (j < 0 || j >= order.length) return
    ;[order[i], order[j]] = [order[j], order[i]]
    saveLayout({ ...layout, order })
  }
  const toggle = (k: TileKey) =>
    saveLayout({ ...layout, hidden: layout.hidden.includes(k) ? layout.hidden.filter((x) => x !== k) : [...layout.hidden, k] })

  const set = (changes: Partial<Project>, label = 'Updated project') => store.patch('projects', id, changes, label)
  const s = projectStats(id)
  const load = projectWeekLoad(id)
  const focus = tasksOf((t) => t.projectId === id && t.status !== 'done' && (t.thisWeek || isOverdue(t))).sort(compareUrgency)
  const sessions = p.list('routineSessions').filter((x) => x.projectId === id)
  const upcomingSessions = sessionIntervals(sessions, startOfWeek(new Date()), 14)
    .filter((x) => x.end > Date.now())
    .slice(0, 4)
  const activity = p
    .list('activity')
    .filter((a) => a.projectId === id)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 12)

  const tileActions = (k: TileKey) =>
    customize ? (
      <span className="row">
        <button className="icon-btn" onClick={() => move(k, -1)} title="Move up">
          ↑
        </button>
        <button className="icon-btn" onClick={() => move(k, 1)} title="Move down">
          ↓
        </button>
        <button className="icon-btn" onClick={() => toggle(k)} title={layout.hidden.includes(k) ? 'Show' : 'Hide'}>
          {layout.hidden.includes(k) ? '🙈' : '👁'}
        </button>
      </span>
    ) : null

  const tile = (k: TileKey) => {
    if (layout.hidden.includes(k) && !customize) return null
    const dim = layout.hidden.includes(k) ? 'is-hidden' : ''
    switch (k) {
      case 'board':
        return (
          <Card
            key={k}
            className={`span-all ${dim}`}
            title={TILE_NAMES[k]}
            actions={
              <>
                <label className="small row">
                  <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show done
                </label>
                {tileActions(k)}
              </>
            }
          >
            <Board projectId={id} showDone={showDone} />
          </Card>
        )
      case 'timeline':
        return (
          <Card key={k} className={`span-2 ${dim}`} title={TILE_NAMES[k]} actions={tileActions(k)}>
            <Gantt projectId={id} weeks={4} />
          </Card>
        )
      case 'focus':
        return (
          <Card key={k} className={dim} title={TILE_NAMES[k]} actions={tileActions(k)}>
            {focus.length ? focus.map((t) => <TaskRow key={t.id} task={t} />) : <p className="settings__hint">Nothing flagged for this week. Use *week in quick add or “+ This week” on a task.</p>}
          </Card>
        )
      case 'routines':
        return (
          <Card key={k} className={`span-2 ${dim}`} title={TILE_NAMES[k]} actions={tileActions(k)}>
            <ProjectRoutines projectId={id} />
          </Card>
        )
      case 'sessions':
        return (
          <Card key={k} className={dim} title={TILE_NAMES[k]} actions={tileActions(k)}>
            <div className="loadline">
              <b>{formatHours(load.booked)}</b> booked of <b>{formatHours(load.available)}</b> session time this week
              {project.weeklyHours > 0 && (
                <>
                  {' '}
                  · budget {formatHours(project.weeklyHours)}
                  {load.available < project.weeklyHours && <span className="warn-text"> (sessions short by {formatHours(project.weeklyHours - load.available)})</span>}
                </>
              )}
            </div>
            <ProgressBar value={load.available ? load.booked / load.available : 0} color={project.color} />
            {upcomingSessions.map((x, i) => {
              const tasksIn = p
                .list('blocks')
                .filter((b) => new Date(b.start).getTime() < x.end && new Date(b.end).getTime() > x.start)
                .map((b) => p.get('tasks', b.taskId))
                .filter((t) => t && t.projectId === id)
              return (
                <div key={i} className="sessrow">
                  <b>
                    {new Date(x.start).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} {formatTime(new Date(x.start))}
                  </b>{' '}
                  · {formatHours(x.session.minutes / 60)}
                  {x.session.workstreamId && <> · {p.get('workstreams', x.session.workstreamId)?.name}</>}
                  <div className="small dim">{tasksIn.length ? tasksIn.map((t) => t!.title).join(', ') : 'Nothing planned yet — use “Plan my week” on the calendar.'}</div>
                </div>
              )
            })}
            <SessionEditor projectId={id} compact />
          </Card>
        )
      case 'files':
        return (
          <Card key={k} className={`span-2 ${dim}`} title={TILE_NAMES[k]} actions={tileActions(k)}>
            <ProjectFiles projectId={id} />
          </Card>
        )
      case 'emails':
        return (
          <Card key={k} className={dim} title={TILE_NAMES[k]} actions={tileActions(k)}>
            <EmailsTile project={project} />
          </Card>
        )
      case 'contacts':
        return (
          <Card key={k} className={dim} title={TILE_NAMES[k]} actions={tileActions(k)}>
            <ContactsTile project={project} />
          </Card>
        )
      case 'events':
        return (
          <Card key={k} className={dim} title={TILE_NAMES[k]} actions={tileActions(k)}>
            <EventsTile project={project} />
          </Card>
        )
      case 'keyinfo':
        return (
          <Card key={k} className={dim} title={TILE_NAMES[k]} actions={tileActions(k)}>
            <InlineText
              multiline
              className="notes"
              value={project.keyInfo}
              placeholder="Reference details: addresses, links, decisions, account numbers you choose to keep… (Ctrl+Enter saves)"
              onSave={(v) => set({ keyInfo: v }, 'Edited key info')}
            />
          </Card>
        )
      case 'activity':
        return (
          <Card key={k} className={dim} title={TILE_NAMES[k]} actions={tileActions(k)}>
            {activity.length === 0 && <p className="settings__hint">No activity yet.</p>}
            {activity.map((a) => (
              <div key={a.id} className="activity" onClick={() => a.taskId && p.get('tasks', a.taskId) && nav.openTask(a.taskId)}>
                <span className="activity__when">{new Date(a.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
                {a.text}
              </div>
            ))}
          </Card>
        )
    }
  }

  return (
    <div className="view">
      <div className="phead" style={{ borderLeftColor: project.color }}>
        <div className="phead__row">
          <InlineText className="phead__icon" value={project.icon} onSave={(v) => set({ icon: v || '📁' })} title="Click to change icon (any emoji)" />
          <InlineText className="phead__name" value={project.name} onSave={(v) => v && set({ name: v }, 'Renamed project')} />
          <select value={project.status} onChange={(e) => set({ status: e.target.value as Project['status'] })}>
            <option value="active">Active</option>
            <option value="paused">Paused</option>
            <option value="done">Done</option>
          </select>
          <div className="swatches">
            {PROJECT_COLORS.map((c) => (
              <button key={c} className={`swatch ${c === project.color ? 'is-on' : ''}`} style={{ background: c }} onClick={() => set({ color: c })} aria-label={`Colour ${c}`} />
            ))}
          </div>
          <div className="grow" />
          <button className={`btn btn--sm ${customize ? 'btn--primary' : ''}`} onClick={() => setCustomize((c) => !c)}>
            {customize ? 'Done arranging' : 'Arrange tiles'}
          </button>
          <button
            className="btn btn--sm btn--danger"
            onClick={() => {
              if (confirm(`Delete “${project.name}” with all its workstreams and ${s.total} tasks? (You can undo right after.)`)) {
                deleteProject(id)
                nav.go({ name: 'home' })
              }
            }}
          >
            Delete
          </button>
        </div>
        <div className="phead__goal">
          🎯 <InlineText value={project.goal} placeholder="Add a goal for this project" onSave={(v) => set({ goal: v }, 'Changed goal')} />
        </div>
        <div className="phead__stats">
          <span>
            <b>{s.done}</b>/{s.total} tasks done
          </span>
          <span>
            <b>{formatHours(s.hoursDone)}</b> done · <b>{formatHours(s.hoursOpen)}</b> left
          </span>
          {s.overdue > 0 && <span className="danger-text">{s.overdue} overdue</span>}
          <span>
            Weekly budget{' '}
            <input
              className="num-sm"
              type="number"
              min={0}
              step={0.5}
              value={project.weeklyHours}
              onChange={(e) => set({ weeklyHours: Math.max(0, Number(e.target.value) || 0) })}
            />{' '}
            h
          </span>
        </div>
        <ProgressBar value={s.total ? s.done / s.total : 0} color={project.color} />
        <input
          className="phead__qa"
          placeholder={`+ Quick add to ${project.name}…  (/workstream ~1h ^fri +person) — Enter`}
          value={qa}
          onChange={(e) => setQa(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && qa.trim()) {
              addFromLine(qa, { projectId: id })
              setQa('')
            }
            e.stopPropagation()
          }}
        />
      </div>
      <div className="tiles">{layout.order.map((k) => tile(k))}</div>
    </div>
  )
}
