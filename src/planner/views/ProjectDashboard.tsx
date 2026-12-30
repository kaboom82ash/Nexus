import { ProjectMailSearch } from '../components/ProjectMailSearch'
import { References, referenceCount } from '../components/References'
import { suggestForToday, todaysFocus } from '../components/DayFlow'
import { useState, type ReactNode } from 'react'
import { store, usePlanner } from '../store'
import { childProjects, compareUrgency, projectFamily, deleteProject, isWithin, projectTree, setProjectParent, isOverdue, projectStats, tasksOf } from '../actions'
import { formatHours, formatTime, startOfWeek } from '../dates'
import { projectWeekLoad } from '../scheduleOps'
import { relatedEvents, GoogleAuthNeeded } from '../google'
import { Board } from '../components/Board'
import { RoutineRings } from '../components/RoutineRings'
import { projectFreshness } from '../freshness'
import { TaskRow } from '../components/TaskRow'
import { ProjectFiles } from '../components/ProjectFiles'
import { Bookmarks } from '../components/Bookmarks'
import { ProjectFeed } from '../components/ProjectFeed'
import { WorkTimeSummary } from '../components/WorkTime'
import { TileSummary } from '../components/TileSummary'
import { ProjectMailSections, projectMailCount } from '../components/ProjectEmails'
import { useMailVersion } from '../components/WsMail'
import { useTileDrag } from '../components/TileDrag'
import { openRoutines } from '../components/OpenRoutines'
import { addFromLine } from '../components/QuickAdd'
import { ProjectRoutines, RoutineHoursLine, SessionEditor } from './Routines'
import { Gantt } from './Timeline'
import { CalendarView } from './CalendarView'
import { HeaderSummary, Quicklinks, StylePanel } from '../components/ProjectHeader'
import { ProjectScheduleCard, ScheduleSummary } from '../components/ProjectSchedule'
import { sessionIntervals } from '../scheduler'
import { Card, Empty, InlineText, ProgressBar, errorText, useAsync, useNav } from '../ui'
import type { Project } from '../types'

const TILES = ['sessions', 'now', 'board', 'routines', 'inbox', 'references', 'subprojects', 'timeline', 'calendar', 'focus', 'files', 'bookmarks', 'feed', 'emails', 'contacts', 'events', 'keyinfo', 'activity'] as const
/** Shown by default: what you need every day. The rest are a click away (＋ Add a tile). */
const CORE: TileKey[] = ['sessions', 'now', 'board', 'routines', 'inbox', 'references', 'subprojects']
type TileKey = (typeof TILES)[number]
const TILE_NAMES: Record<TileKey, string> = {
  now: 'Now: in progress & up next',
  inbox: 'Inbox: email & feed',
  references: 'References: files, web, notes',
  // emails: workstream mail plus mail tagged to the project
  board: 'Workstreams',
  timeline: 'Timeline',
  calendar: 'Calendar',
  subprojects: 'Sub-projects',
  focus: 'This week & overdue',
  routines: 'Routines',
  sessions: 'Work sessions & time slots: where the work goes',
  files: 'Files',
  bookmarks: 'Bookmarks & web',
  feed: 'Feed',
  emails: 'Emails',
  contacts: 'People',
  events: 'Upcoming events',
  keyinfo: 'Key info',
  activity: 'Activity',
}
const TILE_ICONS: Record<TileKey, string> = {
  now: '▶',
  inbox: '📥',
  references: '📚',
  routines: '🔁',
  board: '🗂',
  timeline: '▤',
  calendar: '📆',
  focus: '🎯',
  subprojects: '⧉',
  sessions: '⏱',
  files: '📁',
  bookmarks: '🔗',
  feed: '📰',
  emails: '✉️',
  contacts: '👤',
  events: '🗓',
  keyinfo: '🔑',
  activity: '📜',
}
const LAYOUT_KEY = 'nexus.planner.layout.v1'
type Width = 1 | 2 | 3 | 4
/** Default width of each tile on the 4-column grid. */
const DEFAULT_SPAN: Record<TileKey, Width> = {
  now: 2,
  inbox: 2,
  references: 4,
  board: 4,
  timeline: 4,
  calendar: 4,
  subprojects: 4,
  focus: 2,
  routines: 4,
  sessions: 4,
  files: 2,
  bookmarks: 2,
  feed: 2,
  emails: 2,
  contacts: 1,
  events: 1,
  keyinfo: 2,
  activity: 2,
}
interface Layout {
  order: TileKey[]
  hidden: TileKey[]
  collapsed: TileKey[]
  span: Partial<Record<TileKey, Width>>
}

const DEFAULT_LAYOUT = (): Layout => ({ order: [...TILES], hidden: TILES.filter((k) => !CORE.includes(k)), collapsed: [], span: {} })

function loadLayout(): Layout {
  try {
    const raw = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}')
    if (!raw.order?.length) return DEFAULT_LAYOUT()
    let order: TileKey[] = (raw.order ?? []).filter((k: TileKey) => TILES.includes(k))
    if (order.length && (raw.v ?? 1) < 2) {
      // v2: routines go first; the new calendar and sub-project tiles sit next to their neighbours.
      order = ['routines', ...order.filter((k) => k !== 'routines')]
      const after = (k: TileKey, n: TileKey) => !order.includes(n) && order.splice(order.indexOf(k) + 1, 0, n)
      after('timeline', 'calendar')
      after('focus', 'subprojects')
      if (raw.span?.routines && raw.span.routines < 4) delete raw.span.routines
    }
    let hidden: TileKey[] = raw.hidden ?? []
    let collapsed: TileKey[] = raw.collapsed ?? []
    if (order.length && (raw.v ?? 1) < 3) {
      // v3: work sessions sit at the very top, full width and open.
      order = ['sessions', ...order.filter((k) => k !== 'sessions')]
      hidden = hidden.filter((k) => k !== 'sessions')
      collapsed = collapsed.filter((k) => k !== 'sessions')
      if (raw.span) delete raw.span.sessions
    }
    if (order.length && (raw.v ?? 1) < 4) {
      // v4: a slimmer dashboard. Now, Inbox and References lead; the tiles they
      // replace (focus, files, bookmarks, feed, emails) and the occasional ones
      // are hidden, a click away under ＋ Add a tile.
      order = [...CORE, ...order.filter((k) => !CORE.includes(k))]
      hidden = [...new Set([...hidden.filter((k) => !CORE.includes(k)), ...TILES.filter((k) => !CORE.includes(k))])]
      collapsed = collapsed.filter((k) => !CORE.includes(k))
    }
    for (const k of TILES) if (!order.includes(k)) order.push(k)
    return { order, hidden, collapsed, span: raw.span ?? {} }
  } catch {
    return DEFAULT_LAYOUT()
  }
}

function useProjectEmailQuery(project: Project | undefined) {
  const p = usePlanner()
  if (!project) return ''
  if (project.gmailQuery.trim()) return project.gmailQuery
  const emails = new Set<string>()
  for (const t of p.list('tasks')) {
    if (t.projectId !== project.id) continue
    for (const cid of t.contactIds) for (const e of p.get('contacts', cid)?.emails ?? []) emails.add(e)
  }
  const people = [...emails].slice(0, 6).map((e) => `from:${e} OR to:${e}`)
  return people.length ? people.join(' OR ') : `"${project.name}"`
}

/** The session editor, folded away once a project has time set. */
function EditSessions({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(() => !store.list('routineSessions').some((s) => s.projectId === projectId))
  return (
    <div className="worktime__edit">
      <button className="linkbtn" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? '▾' : '▸'} ✎ Edit sessions and workstream slots
      </button>
      {open && <SessionEditor projectId={projectId} compact />}
    </div>
  )
}

/** What is being worked on now (with its timer) and what to pick up next. */
function NowTile({ ids }: { ids: string[] }) {
  const p = usePlanner()
  const nav = useNav()
  const set = new Set(ids)
  const doing = p.list('tasks').filter((t) => set.has(t.projectId) && t.status === 'doing')
  const focus = new Set(todaysFocus())
  const next = suggestForToday()
    .filter((t) => set.has(t.projectId) && t.status !== 'doing')
    .sort((a, b) => Number(focus.has(b.id)) - Number(focus.has(a.id)))
    .slice(0, 5)
  return (
    <div className="nowtile">
      <button className="btn btn--sm nowtile__open" onClick={() => nav.go({ name: 'now' })} title="Open the Now page: the current work with its steps, people, tasks and files">
        Open the Now page ↗
      </button>
      <div className="panel-sub">▶ In progress {doing.length > 0 && <span className="dim">{doing.length}</span>}</div>
      {doing.length ? doing.map((t) => <TaskRow key={t.id} task={t} startable showProject={ids.length > 1} />) : <p className="settings__hint">Nothing in progress. Press ▶ on a task to start it and its timer.</p>}
      <div className="panel-sub">⏭ Up next</div>
      {next.length ? next.map((t) => <TaskRow key={t.id} task={t} startable showProject={ids.length > 1} />) : <p className="settings__hint">Nothing waiting. Add a task above.</p>}
    </div>
  )
}

/** Email (saved scan, tagged and workstream mail) and the feed from digested sites, in one place. */
function InboxTile({ project, projectIds }: { project: Project; projectIds: string[] }) {
  const p = usePlanner()
  const [tab, setTabState] = useState<'email' | 'feed'>(() => (localStorage.getItem('nexus.planner.inboxTab') === 'feed' ? 'feed' : 'email'))
  const setTab = (t: 'email' | 'feed') => {
    setTabState(t)
    localStorage.setItem('nexus.planner.inboxTab', t)
  }
  const set = new Set(projectIds)
  const unread = p.list('feed').filter((x) => set.has(x.projectId) && !x.readAt).length
  const mail = projectMailCount(projectIds)
  return (
    <div className="inboxtile">
      <div className="pl-seg" role="tablist">
        <button role="tab" aria-selected={tab === 'email'} className={`pl-seg__btn ${tab === 'email' ? 'is-on' : ''}`} onClick={() => setTab('email')}>
          ✉️ Email {mail.fresh ? <span className="badge badge--alert">{mail.fresh}</span> : null}
        </button>
        <button role="tab" aria-selected={tab === 'feed'} className={`pl-seg__btn ${tab === 'feed' ? 'is-on' : ''}`} onClick={() => setTab('feed')}>
          📰 Feed {unread ? <span className="badge badge--alert">{unread}</span> : null}
        </button>
      </div>
      {tab === 'email' ? <EmailsTile project={project} projectIds={projectIds} /> : <ProjectFeed projectId={project.id} projectIds={projectIds} />}
    </div>
  )
}

function EmailsTile({ project, projectIds }: { project: Project; projectIds: string[] }) {
  const q = useProjectEmailQuery(project)
  return (
    <>
      <ProjectMailSections projectIds={projectIds} />
      <ProjectMailSearch project={project} projectIds={projectIds} fallbackQuery={q} />
    </>
  )
}

function EventsTile({ project }: { project: Project }) {
  const p = usePlanner()
  const emails = new Set<string>()
  for (const t of p.list('tasks'))
    if (t.projectId === project.id) for (const c of t.contactIds) for (const e of p.get('contacts', c)?.emails ?? []) emails.add(e)
  const [interactive, setInteractive] = useState(false)
  const res = useAsync(() => relatedEvents([project.name], [...emails], interactive), [project.name, [...emails].join(), interactive])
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
      {res.data && upcoming.length === 0 && <p className="settings__hint">No upcoming events mention “{project.name}” or this project’s people.</p>}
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
  const [folds, setFolds] = useState<Record<string, boolean>>({})
  const storedFold = localStorage.getItem(`nexus.planner.headFolded.${id}`)
  // On a phone the full header fills the screen, so it starts folded unless the user opened it.
  const headFolded = folds[id] ?? (storedFold === null ? window.matchMedia('(max-width: 760px)').matches : storedFold === '1')
  const emailQuery = useProjectEmailQuery(project)
  useMailVersion()
  const drag = useTileDrag(layout.order, (order) => {
    const next = { ...layout, order }
    setLayout(next)
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ ...next, v: 4 }))
  })
  if (!project) return <Empty icon="🤷" title="Project not found" />
  const foldHead = (v: boolean) => {
    setFolds((f) => ({ ...f, [id]: v }))
    localStorage.setItem(`nexus.planner.headFolded.${id}`, v ? '1' : '0')
  }

  const saveLayout = (l: typeof layout) => {
    setLayout(l)
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ ...l, v: 4 }))
  }
  const move = (k: TileKey, d: -1 | 1) => {
    const order = [...layout.order]
    const i = order.indexOf(k)
    const j = i + d
    if (j < 0 || j >= order.length) return
    ;[order[i], order[j]] = [order[j], order[i]]
    saveLayout({ ...layout, order })
  }
  const toggle = (k: TileKey) => saveLayout({ ...layout, hidden: layout.hidden.includes(k) ? layout.hidden.filter((x) => x !== k) : [...layout.hidden, k] })
  const collapse = (k: TileKey) =>
    saveLayout({ ...layout, collapsed: layout.collapsed.includes(k) ? layout.collapsed.filter((x) => x !== k) : [...layout.collapsed, k] })
  const setSpan = (k: TileKey, w: Width) => saveLayout({ ...layout, span: { ...layout.span, [k]: w } })
  const allCollapsed = TILES.every((k) => layout.collapsed.includes(k))

  const set = (changes: Partial<Project>, label = 'Updated project') => store.patch('projects', id, changes, label)
  const fam = projectFamily(id)
  const famSet = new Set(fam)
  const roll = fam.length > 1
  const kids = childProjects(id)
  const famProjects = fam.map((x) => p.get('projects', x)).filter((x): x is Project => !!x)
  const s = (() => {
    const all = fam.map(projectStats)
    const k = <K extends keyof ReturnType<typeof projectStats>>(key: K) => all.reduce((n, x) => n + x[key], 0)
    return { total: k('total'), done: k('done'), open: k('open'), overdue: k('overdue'), hoursOpen: k('hoursOpen'), hoursDone: k('hoursDone'), thisWeek: k('thisWeek') }
  })()
  const load = projectWeekLoad(id)
  const focus = tasksOf((t) => famSet.has(t.projectId) && t.status !== 'done' && (t.thisWeek || isOverdue(t))).sort(compareUrgency)
  const sessions = p.list('routineSessions').filter((x) => x.projectId === id)
  const upcomingSessions = sessionIntervals(sessions, startOfWeek(new Date()), 14)
    .filter((x) => x.end > Date.now())
    .slice(0, 4)
  const activity = p
    .list('activity')
    .filter((a) => !!a.projectId && famSet.has(a.projectId))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 12)

  // Badges on the quick buttons.
  const mail = projectMailCount(fam)
  const routinesDue = openRoutines().filter((r) => r.item.projectId && famSet.has(r.item.projectId)).length
  const counts: Partial<Record<TileKey, { count: number; alert?: boolean; countLabel: string }>> = {
    routines: { count: routinesDue, alert: true, countLabel: 'to do' },
    board: { count: s.open, countLabel: 'open' },
    focus: { count: focus.length, alert: s.overdue > 0, countLabel: 'this week or overdue' },
    subprojects: { count: kids.length, countLabel: '' },
    sessions: { count: upcomingSessions.length, countLabel: 'coming up' },
    files: { count: p.list('links').filter((l) => l.kind === 'file' && l.projectId && famSet.has(l.projectId)).length + p.list('fileSources').filter((f) => famSet.has(f.projectId)).length, countLabel: 'linked' },
    bookmarks: { count: p.list('bookmarks').filter((b) => famSet.has(b.projectId)).length, countLabel: 'saved' },
    feed: (() => {
      const f = p.list('feed').filter((x) => famSet.has(x.projectId))
      const un = f.filter((x) => !x.readAt).length
      return un ? { count: un, alert: true, countLabel: 'new' } : { count: f.length, countLabel: 'updates' }
    })(),
    emails: mail.fresh ? { count: mail.fresh, alert: true, countLabel: 'new' } : { count: mail.tagged, countLabel: 'tagged' },
    contacts: { count: new Set(p.list('tasks').filter((t) => famSet.has(t.projectId)).flatMap((t) => t.contactIds)).size, countLabel: 'on tasks' },
    activity: { count: activity.length, countLabel: 'recent' },
    now: { count: p.list('tasks').filter((t) => famSet.has(t.projectId) && t.status === 'doing').length, countLabel: 'in progress' },
    inbox: (() => {
      const un = p.list('feed').filter((x) => famSet.has(x.projectId) && !x.readAt).length + mail.fresh
      return un ? { count: un, alert: true, countLabel: 'new' } : { count: mail.tagged, countLabel: 'tagged' }
    })(),
    references: { count: referenceCount({ projectIds: fam }), countLabel: 'saved' },
  }
  const widthOf = (k: TileKey): Width => layout.span[k] ?? DEFAULT_SPAN[k]
  /** Shared tile frame: width picker, collapse toggle and, when collapsed, a graphical summary. */
  const frame = (k: TileKey, body: ReactNode, extra?: ReactNode) => {
    const dim = layout.hidden.includes(k) ? 'is-hidden' : ''
    const closed = layout.collapsed.includes(k)
    const w = widthOf(k)
    return (
      <Card
        key={k}
        id={`tile-${k}`}
        className={`ptile ptile--w${w} ${closed ? 'is-collapsed' : ''} ${dim} ${drag.cls(k)}`}
        sectionProps={drag.target(k)}
        title={
          <>
          <span className="ptile__grip" title="Drag to move this tile" aria-label={`Move ${TILE_NAMES[k]}`} {...drag.grip(k)}>
            ⠿
          </span>
          <button className="ptile__toggle" onClick={() => collapse(k)} aria-expanded={!closed} title={closed ? 'Expand' : 'Collapse'}>
            <span className="ptile__chev">{closed ? '▸' : '▾'}</span> {TILE_ICONS[k]} {TILE_NAMES[k]}
          </button>
          </>
        }
        actions={
          <>
            {!closed && extra}
            <span className="ptile__width" role="group" aria-label="Tile width">
              {([1, 2, 3, 4] as Width[]).map((n) => (
                <button
                  key={n}
                  className={n === w ? 'is-on' : ''}
                  onClick={() => setSpan(k, n)}
                  title={`${n} column${n > 1 ? 's' : ''} wide`}
                  aria-label={`${n} of 4 columns`}
                >
                  <i style={{ width: `${n * 25}%` }} />
                </button>
              ))}
            </span>
            {tileActions(k)}
          </>
        }
      >
        {closed ? (
          <button className="ptile__summary" onClick={() => collapse(k)} title="Expand">
            <TileSummary tile={k} project={project} />
          </button>
        ) : (
          body
        )}
      </Card>
    )
  }

  const tileActions = (k: TileKey) =>
    !customize ? (
      <button className="icon-btn ptile__hide" onClick={() => toggle(k)} title="Hide this tile (＋ Add a tile brings it back)" aria-label={`Hide ${TILE_NAMES[k]}`}>
        ✕
      </button>
    ) : customize ? (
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

  /** In a parent, one block per project in the family, each under its own heading. */
  const perProject = (render: (pid: string) => ReactNode) =>
    roll
      ? famProjects.map((x) => (
          <section key={x.id} className="famsec">
            <button className="famsec__head linkbtn" onClick={() => x.id !== id && nav.go({ name: 'project', id: x.id })}>
              <span className="famsec__dot" style={{ background: x.color }} /> {x.icon} {x.name}
              {x.id === id && <span className="dim small"> (this project)</span>}
            </button>
            {render(x.id)}
          </section>
        ))
      : render(id)

  const tile = (k: TileKey) => {
    if (layout.hidden.includes(k) && !customize) return null
    if (k === 'subprojects' && !kids.length) return null
    switch (k) {
      case 'board':
        return frame(
          k,
          <>{perProject((pid) => <Board projectId={pid} showDone={showDone} />)}</>,
          <label className="small row">
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show done
          </label>,
        )
      case 'timeline':
        return frame(
          k,
          <>
            {roll ? <Gantt projectIds={fam} weeks={4} /> : <Gantt projectId={id} weeks={4} />}
          </>,
        )
      case 'focus':
        return frame(
          k,
          <>
            {focus.length ? (
              focus.map((t) => <TaskRow key={t.id} task={t} />)
            ) : (
              <p className="settings__hint">Nothing flagged for this week. Use *week in quick add or “+ This week” on a task.</p>
            )}
          </>,
        )
      case 'routines':
        return frame(
          k,
          <>
            {perProject((pid) => <ProjectRoutines projectId={pid} />)}
          </>,
        )
      case 'sessions':
        return frame(
          k,
          <>
            <WorkTimeSummary projectId={id} />
            <div className="loadline">
              <b>{formatHours(load.booked)}</b> booked of <b>{formatHours(load.available)}</b> session time this week
              {project.weeklyHours > 0 && (
                <>
                  {' '}
                  · budget {formatHours(project.weeklyHours)}
                  {load.available < project.weeklyHours && (
                    <span className="warn-text"> (sessions short by {formatHours(project.weeklyHours - load.available)})</span>
                  )}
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
                  <div className="small dim">
                    {tasksIn.length ? tasksIn.map((t) => t!.title).join(', ') : 'Nothing planned yet — use “Plan my week” on the calendar.'}
                  </div>
                </div>
              )
            })}
            <EditSessions projectId={id} />
          </>,
        )
      case 'now':
        return frame(k, <NowTile ids={fam} />)
      case 'inbox':
        return frame(k, <InboxTile project={project} projectIds={fam} />)
      case 'references':
        return frame(k, <References scope={{ projectIds: fam }} />)
      case 'files':
        return frame(
          k,
          <>
            <ProjectFiles projectId={id} />
          </>,
        )
      case 'bookmarks':
        return frame(
          k,
          <>
            {perProject((pid) => <Bookmarks projectId={pid} />)}
          </>,
        )
      case 'feed':
        return frame(k, <ProjectFeed projectId={id} projectIds={fam} />)
      case 'calendar':
        return frame(
          k,
          <>
            <CalendarView embedded projectIds={fam} />
          </>,
        )
      case 'subprojects':
        return frame(
          k,
          <div className="subgrid">
            {kids.map((c) => {
              const st = projectStats(c.id)
              const fr = projectFreshness(c.id)
              const grand = childProjects(c.id).length
              return (
                <button key={c.id} className="subcard" style={{ borderTopColor: c.color }} onClick={() => nav.go({ name: 'project', id: c.id })}>
                  <div className="subcard__head">
                    <span className="subcard__icon" style={{ background: `${c.color}26` }}>{c.icon}</span>
                    <b className="subcard__name">{c.name}</b>
                    <i className={`light light--${fr.light}`} title={fr.lastAt ? `Last worked ${new Date(fr.lastAt).toLocaleDateString()}` : 'Not worked on yet'} />
                  </div>
                  <ProgressBar value={st.total ? st.done / st.total : 0} color={c.color} />
                  <div className="subcard__stats small">
                    <span><b>{st.open}</b> open</span>
                    <span><b>{formatHours(st.hoursOpen)}</b> left</span>
                    {st.overdue > 0 && <span className="danger-text"><b>{st.overdue}</b> overdue</span>}
                    {grand > 0 && <span>⧉ {grand}</span>}
                  </div>
                  <RoutineRings projectId={c.id} color={c.color} size={36} max={6} readOnly />
                </button>
              )
            })}
          </div>,
          !project.isParent ? (
            <button className="btn btn--sm" onClick={() => set({ isParent: true }, 'Made a parent project')} title="Roll up these sub-projects into this dashboard">
              ⧉ Roll up
            </button>
          ) : undefined,
        )
      case 'emails':
        return frame(
          k,
          <>
            <EmailsTile project={project} projectIds={fam} />
          </>,
        )
      case 'contacts':
        return frame(
          k,
          <>
            <ContactsTile project={project} />
          </>,
        )
      case 'events':
        return frame(
          k,
          <>
            <EventsTile project={project} />
          </>,
        )
      case 'keyinfo':
        return frame(
          k,
          <>
            <InlineText
              multiline
              className="notes"
              value={project.keyInfo}
              placeholder="Reference details: addresses, links, decisions, account numbers you choose to keep… (Ctrl+Enter saves)"
              onSave={(v) => set({ keyInfo: v }, 'Edited key info')}
            />
          </>,
        )
      case 'activity':
        return frame(
          k,
          <>
            {activity.length === 0 && <p className="settings__hint">No activity yet.</p>}
            {activity.map((a) => (
              <div key={a.id} className="activity" onClick={() => a.taskId && p.get('tasks', a.taskId) && nav.openTask(a.taskId)}>
                <span className="activity__when">{new Date(a.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
                {a.text}
              </div>
            ))}
          </>,
        )
    }
  }

  return (
    <div className="view">
      <div
        className={`phead ${headFolded ? 'is-folded' : ''} ${project.headerImage ? 'has-image' : ''}`}
        style={{ borderLeftColor: project.color, ['--pc' as string]: project.color }}
      >
        {project.headerImage && <div className="phead__banner" style={{ backgroundImage: `url(${project.headerImage})` }} aria-hidden />}
        <ProjectCrumbs id={id} />
        <div className="phead__row">
          <InlineText className="phead__icon" value={project.icon} onSave={(v) => set({ icon: v || '📁' })} title="Click to change icon (any emoji)" />
          <InlineText className="phead__name" value={project.name} onSave={(v) => v && set({ name: v }, 'Renamed project')} />
          {roll && (
            <span className="chip" title="Parent project: this dashboard includes all its sub-projects">
              ⧉ {fam.length - 1} sub-project{fam.length > 2 ? 's' : ''}
            </span>
          )}
          <select value={project.status} onChange={(e) => set({ status: e.target.value as Project['status'] })} aria-label="Status">
            <option value="active">Active</option>
            <option value="paused">Paused</option>
            <option value="done">Done</option>
          </select>
          <div className="grow" />
          <button className="btn btn--sm" onClick={() => foldHead(!headFolded)} aria-expanded={!headFolded} title={headFolded ? 'Show the full header' : 'Fold the header into a summary'}>
            {headFolded ? '▾ Details' : '▴ Summary'}
          </button>
          {!headFolded && (
            <>
              <button
                className="btn btn--sm"
                onClick={() => saveLayout({ ...layout, collapsed: allCollapsed ? [] : [...TILES] })}
                title="Collapse every tile to its summary, or expand them all"
              >
                {allCollapsed ? '▾ Expand tiles' : '▸ Collapse tiles'}
              </button>
              {layout.hidden.length > 0 && (
                <select
                  className="btn btn--sm ptile__addsel"
                  value=""
                  aria-label="Add a tile"
                  onChange={(e) => {
                    const k = e.target.value as TileKey
                    if (!k) return
                    saveLayout({ ...layout, hidden: layout.hidden.filter((x) => x !== k), collapsed: layout.collapsed.filter((x) => x !== k) })
                    requestAnimationFrame(() => document.getElementById(`tile-${k}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
                  }}
                >
                  <option value="">＋ Add a tile…</option>
                  {layout.hidden
                    .filter((k) => k !== 'subprojects' || kids.length > 0)
                    .map((k) => (
                      <option key={k} value={k}>
                        {TILE_ICONS[k]} {TILE_NAMES[k]}
                      </option>
                    ))}
                </select>
              )}
              <button className={`btn btn--sm ${customize ? 'btn--primary' : ''}`} onClick={() => setCustomize((c) => !c)}>
                {customize ? 'Done arranging' : 'Arrange tiles'}
              </button>
              <button
                className="btn btn--sm btn--danger"
                onClick={() => {
                  if (confirm(`Delete “${project.name}” with all its workstreams and ${projectStats(id).total} tasks? (You can undo right after.)`)) {
                    deleteProject(id)
                    nav.go({ name: 'home' })
                  }
                }}
              >
                Delete
              </button>
            </>
          )}
        </div>
        <div className="phead__rings">
          {roll ? (
            famProjects.map((x) => (
              <div key={x.id} className="phead__ringset">
                <span className="phead__ringlabel" style={{ color: x.color }}>
                  {x.icon} {x.name}
                </span>
                <RoutineRings projectId={x.id} color={x.color} max={8} size={headFolded ? 34 : undefined} />
              </div>
            ))
          ) : (
            <RoutineRings projectId={id} color={project.color} max={12} size={headFolded ? 34 : undefined} />
          )}
        </div>
        {headFolded ? (
          <>
            <HeaderSummary ids={fam} emailQuery={emailQuery} />
            <div className="hsum hsum--sched">
              <ScheduleSummary ids={fam} onOpen={() => foldHead(false)} />
            </div>
          </>
        ) : (
          <>
            <div className="phead__goal">
              🎯 <InlineText value={project.goal} placeholder="Add a goal for this project" onSave={(v) => set({ goal: v }, 'Changed goal')} />
            </div>
            <div className="phead__stats">
              <span>
                <b>{s.done}</b>/{s.total} tasks done{roll ? ' (all sub-projects)' : ''}
              </span>
              <span>
                Tasks <b>{formatHours(s.hoursDone)}</b> done · <b>{formatHours(s.hoursOpen)}</b> left
              </span>
              {s.overdue > 0 && <span className="danger-text">{s.overdue} overdue</span>}
              <RoutineHoursLine projectId={id} />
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
            <ProjectScheduleCard ids={fam} projectId={id} />
            <StylePanel project={project} hasKids={kids.length > 0} />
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
          </>
        )}
      </div>
      <Quicklinks
        items={layout.order
          .filter((k) => !layout.hidden.includes(k) && (k !== 'subprojects' || kids.length > 0))
          .map((k) => ({ key: k, icon: TILE_ICONS[k], label: TILE_NAMES[k], ...counts[k] }))}
        onGo={(k) => {
          if (layout.collapsed.includes(k as TileKey)) saveLayout({ ...layout, collapsed: layout.collapsed.filter((x) => x !== k) })
          requestAnimationFrame(() => document.getElementById(`tile-${k}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
        }}
      />
      <div className="tiles tiles--4">{layout.order.map((k) => tile(k))}</div>
    </div>
  )
}

/** Breadcrumb to the parent projects, a "put inside" picker and chips for sub-projects. */
function ProjectCrumbs({ id }: { id: string }) {
  const p = usePlanner()
  const nav = useNav()
  const project = p.get('projects', id)
  if (!project) return null
  const chain: Project[] = []
  for (let cur = project.parentId ? p.get('projects', project.parentId) : undefined, g = 0; cur && g < 50; cur = cur.parentId ? p.get('projects', cur.parentId) : undefined, g++) chain.unshift(cur)
  const kids = childProjects(id)
  const options = projectTree().filter((x) => x.project.id !== id && !isWithin(x.project.id, id))
  return (
    <div className="pcrumbs">
      <button className="pcrumbs__link" onClick={() => nav.go({ name: 'home' })}>
        🏠 Projects
      </button>
      {chain.map((c) => (
        <span key={c.id}>
          <span className="dim"> › </span>
          <button className="pcrumbs__link" onClick={() => nav.go({ name: 'project', id: c.id })}>
            {c.icon} {c.name}
          </button>
        </span>
      ))}
      <span className="dim"> › </span>
      <b>{project.name}</b>
      <label className="pcrumbs__parent small dim" title="Put this project inside another one (you can also drag it in the sidebar or on Home)">
        Inside{' '}
        <select
          value={project.parentId ?? ''}
          onChange={(e) => {
            if (!setProjectParent(id, e.target.value || null)) nav.toast('A project can’t go inside itself or one of its own sub-projects')
          }}
        >
          <option value="">(top level)</option>
          {options.map(({ project: o, depth }) => (
            <option key={o.id} value={o.id}>
              {'\u00a0\u00a0'.repeat(depth)}
              {o.icon} {o.name}
            </option>
          ))}
        </select>
      </label>
      {kids.length > 0 && (
        <span className="pcrumbs__kids">
          <span className="dim small">Sub-projects:</span>
          {kids.map((k) => {
            const st = projectStats(k.id)
            return (
              <button key={k.id} className="psub" style={{ borderColor: k.color }} onClick={() => nav.go({ name: 'project', id: k.id })}>
                <i className={`light light--${projectFreshness(k.id).light}`} />
                {k.icon} {k.name} <b>{st.open}</b>
              </button>
            )
          })}
        </span>
      )}
    </div>
  )
}
