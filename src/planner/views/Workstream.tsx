import { ByInbox, InboxBadge, ProjectInboxes } from '../components/Inboxes'
import { WsMeetings } from './Meetings'
import { WorkTimeSummary } from '../components/WorkTime'
import { useState } from 'react'
import { store, usePlanner } from '../store'
import { compareTasks, deleteWorkstream, moveTask } from '../actions'
import { addDays, formatHours, startOfWeek } from '../dates'
import { AddTaskRow } from '../components/Board'
import { TaskRow } from '../components/TaskRow'
import { SessionEditor } from './Routines'
import { Gantt } from './Timeline'
import { Card, Empty, InlineText, ProgressBar, ProjectDot, Segmented, useNav } from '../ui'
import { Bookmarks } from '../components/Bookmarks'
import { BlockedBadge, WsLinks } from '../components/WsLinks'
import { WsMailIcon, useMailVersion, wsFreshCount, wsMailQuery } from '../components/WsMail'
import { ProjectMailSearch } from '../components/ProjectMailSearch'
import { WorkLog, workLogEntries } from '../components/WorkLog'
import { useTileDrag } from '../components/TileDrag'
import { Quicklinks } from '../components/ProjectHeader'
import { References, referenceCount } from '../components/References'
import { WsColorPicker, wsColor } from '../components/WsStyle'
import { WsRoutineRings } from '../components/RoutineRings'
import { WsFiles } from '../components/WsFiles'
import { WsTimeline, wsDeliverables } from '../components/WsTimeline'
import { blockingPrereqs, wsRelations } from '../actions'
import { WsIconButton } from '../components/Emoji'

const WS_TILES = ['slots', 'timeline', 'tasks', 'worklog', 'meetings', 'emails', 'references', 'links', 'files', 'bookmarks'] as const
type WsTile = (typeof WS_TILES)[number]
const WS_NAMES: Record<WsTile, string> = {
  tasks: 'Tasks',
  timeline: 'Timeline: recent activity & deliverables',
  worklog: 'Work log',
  emails: 'Email',
  files: 'Files & folders',
  slots: 'Work time: where its tasks go',
  links: 'Linked workstreams',
  bookmarks: 'Bookmarks & web',
  references: 'References: files, web, notes',
  meetings: 'Meetings: notes and to-dos',
}
const WS_ICONS: Record<WsTile, string> = { timeline: '🕘', tasks: '✅', worklog: '📝', emails: '📧', files: '📂', slots: '⏰', links: '🧩', bookmarks: '🔖', references: '📚', meetings: '🎙' }
/** Each tile's icon colour (the icon sits on a tinted round badge). */
const WS_ICON_COLORS: Record<WsTile, string> = { timeline: '#ec4899', tasks: '#22c55e', worklog: '#f59e0b', emails: '#3b82f6', files: '#f97316', slots: '#a855f7', links: '#ec4899', bookmarks: '#06b6d4', references: '#f97316', meetings: '#ef4444' }
const WS_SPAN: Record<WsTile, 2 | 4> = { timeline: 4, tasks: 2, worklog: 2, emails: 4, files: 2, slots: 4, links: 2, bookmarks: 2, references: 4, meetings: 4 }
const WS_LAYOUT_KEY = 'nexus.planner.wsLayout.v1'
interface WsLayout {
  order: WsTile[]
  hidden: WsTile[]
  collapsed: WsTile[]
  span: Partial<Record<WsTile, 2 | 4>>
}
/** Same layout on every workstream page. By default only tasks, work log and email show. */
function loadWsLayout(): WsLayout {
  try {
    const raw = JSON.parse(localStorage.getItem(WS_LAYOUT_KEY) ?? 'null')
    if (raw) {
      let order = (raw.order as WsTile[]).filter((k) => WS_TILES.includes(k))
      let hidden: WsTile[] = raw.hidden ?? []
      let collapsed: WsTile[] = raw.collapsed ?? []
      if ((raw.v ?? 1) < 2) {
        // v2: the work time tile sits at the top, open.
        order = ['slots', ...order.filter((k) => k !== 'slots')]
        hidden = hidden.filter((k) => k !== 'slots')
        collapsed = collapsed.filter((k) => k !== 'slots')
        if (raw.span) delete raw.span.slots
      }
      if ((raw.v ?? 1) < 3) {
        // v3: the timeline tile sits right after work time, shown.
        order = order.filter((k) => k !== 'timeline')
        order.splice(Math.max(0, order.indexOf('slots') + 1), 0, 'timeline')
        hidden = hidden.filter((k) => k !== 'timeline')
        collapsed = collapsed.filter((k) => k !== 'timeline')
      }
      if ((raw.v ?? 1) < 4) {
        // v4: one References tile takes the place of Files and Bookmarks.
        order = order.filter((k) => k !== 'references')
        const at = order.indexOf('files')
        order.splice(at >= 0 ? at : order.length, 0, 'references')
        hidden = [...new Set([...hidden.filter((k) => k !== 'references'), 'files', 'bookmarks'] as WsTile[])]
      }
      for (const k of WS_TILES) if (!order.includes(k)) order.push(k)
      return { order, hidden, collapsed, span: raw.span ?? {} }
    }
  } catch {
    /* fall through */
  }
  return { order: [...WS_TILES], hidden: ['links', 'files', 'bookmarks'], collapsed: [], span: {} }
}

/**
 * One workstream: its tasks as a checklist, its recurring time slots, and a
 * timeline of when its work is planned.
 */
export function WorkstreamView({ id }: { id: string }) {
  const p = usePlanner()
  const nav = useNav()
  const [tab, setTab] = useState<'checklist' | 'timeline'>(
    () => (localStorage.getItem('nexus.planner.wsTab') as 'checklist' | 'timeline') || 'checklist',
  )
  const [showDone, setShowDone] = useState(false)
  const [layout, setLayout] = useState(loadWsLayout)
  const [pickTiles, setPickTiles] = useState(false)
  const [pickColor, setPickColor] = useState(false)
  const [pickInbox, setPickInbox] = useState(false)
  useMailVersion()
  const drag = useTileDrag(layout.order, (order) => {
    const next = { ...layout, order }
    setLayout(next)
    localStorage.setItem(WS_LAYOUT_KEY, JSON.stringify({ ...next, v: 4 }))
  })
  const ws = p.get('workstreams', id)
  const pr = ws && p.get('projects', ws.projectId)
  if (!ws || !pr) return <Empty title="This workstream no longer exists" />
  const color = wsColor(ws, pr.color)

  const tasks = p.list('tasks').filter((t) => t.workstreamId === id).sort(compareTasks)
  const open = tasks.filter((t) => t.status !== 'done')
  const done = tasks.filter((t) => t.status === 'done')
  const left = open.reduce((s, t) => s + t.estimateHours, 0)

  // This week: hours reserved in its slots vs hours of its tasks booked.
  const weekStart = startOfWeek(new Date())
  const weekEnd = addDays(weekStart, 7)
  const slotHours = p
    .list('routineSessions')
    .filter((s) => s.workstreamId === id)
    .reduce((s, x) => s + (x.weekdays.length * x.minutes) / 60, 0)
  const taskIds = new Set(tasks.map((t) => t.id))
  const booked = p
    .list('blocks')
    .filter((b) => taskIds.has(b.taskId) && new Date(b.start) >= weekStart && new Date(b.start) < weekEnd)
    .reduce((s, b) => s + (+new Date(b.end) - +new Date(b.start)) / 3_600_000, 0)

  const saveLayout = (l: WsLayout) => {
    setLayout(l)
    localStorage.setItem(WS_LAYOUT_KEY, JSON.stringify({ ...l, v: 4 }))
  }
  const linkedMail = p.list('links').filter((l) => l.kind === 'email' && ((l.taskId && taskIds.has(l.taskId)) || (!l.taskId && (l.meta as { workstreamId?: string } | null)?.workstreamId === id)))
  const fresh = wsFreshCount(id)
  const rel = wsRelations(id)
  const counts: Partial<Record<WsTile, { count: number; alert?: boolean; countLabel: string }>> = {
    tasks: { count: open.length, countLabel: 'open' },
    timeline: { count: wsDeliverables(id).length, countLabel: 'deliverables' },
    worklog: { count: workLogEntries(id).filter((e) => e.logged).length, countLabel: 'logged' },
    emails: fresh ? { count: fresh, alert: true, countLabel: 'new' } : { count: linkedMail.length, countLabel: 'linked' },
    slots: { count: p.list('routineSessions').filter((x) => x.workstreamId === id).length, countLabel: 'set' },
    links: { count: rel.prereqs.length + rel.posts.length + rel.related.length, alert: blockingPrereqs(id).length > 0, countLabel: 'linked' },
    bookmarks: { count: p.list('bookmarks').filter((b) => b.workstreamId === id).length, countLabel: 'saved' },
    meetings: { count: p.list('meetings').filter((m) => m.workstreamId === id).length, countLabel: 'meetings' },
    references: { count: referenceCount({ projectIds: [ws.projectId], workstreamId: id }), countLabel: 'saved' },
    files: {
      count:
        p.list('links').filter((l) => !l.taskId && l.meta.workstreamId === id && (l.kind === 'file' || l.kind === 'url')).length +
        p.list('links').filter((l) => l.taskId && taskIds.has(l.taskId) && l.kind === 'file').length,
      countLabel: 'linked',
    },
  }
  const extras = (k: WsTile) =>
    k === 'tasks' ? (
      <>
        <Segmented
          value={tab}
          onChange={setTabKeep}
          options={[
            { value: 'checklist', label: '☑ List' },
            { value: 'timeline', label: '▤ Timeline' },
          ]}
        />
        {tab === 'checklist' && (
          <label className="small row">
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> {done.length} done
          </label>
        )}
      </>
    ) : null
  const body = (k: WsTile) => {
    switch (k) {
      case 'tasks':
        return tab === 'checklist' ? (
          <div className="checklist">
            {open.map((t) => (
              <TaskRow key={t.id} task={t} onDropBefore={(dragged) => moveTask(dragged, id, t.id)} />
            ))}
            <AddTaskRow workstream={ws} />
            {showDone && done.map((t) => <TaskRow key={t.id} task={t} />)}
          </div>
        ) : (
          <Gantt workstreamId={id} weeks={4} />
        )
      case 'timeline':
        return <WsTimeline wsId={id} />
      case 'worklog':
        return <WorkLog wsId={id} />
      case 'emails':
        return (
          <>
            {linkedMail.length > 0 && (
              <div className="pmail__sec">
                <div className="pmail__head">🔗 Linked emails</div>
                <ByInbox items={linkedMail} inboxOf={(l) => (l.meta as { account?: string } | null)?.account} render={(part) => part.map((l) => {
                  const t = p.get('tasks', l.taskId)
                  const meta = (l.meta ?? {}) as { from?: string; date?: string; account?: string }
                  return (
                    <div key={l.id} className="mailrow mailrow--compact">
                      <a className="mailrow__main" href={l.url} target="_blank" rel="noreferrer">
                        <div className="mailrow__subject">{l.title || '(no subject)'}</div>
                        <div className="mailrow__meta">
                          {meta.from ?? ''}
                          {meta.date ? ` · ${new Date(meta.date).toLocaleDateString()}` : ''}
                          <InboxBadge account={meta.account} />
                        </div>
                      </a>
                      {t && (
                        <button className="linkbtn small" onClick={() => nav.openTask(t.id)} title="Open the task">
                          {t.title}
                        </button>
                      )}
                    </div>
                  )
                })} />
              </div>
            )}
            <ProjectMailSearch project={pr} projectIds={[pr.id]} ws={ws} fallbackQuery={wsMailQuery(id)} />
          </>
        )
      case 'slots':
        return (
          <>
            <WorkTimeSummary projectId={pr.id} workstreamId={id} />
            <p className="settings__hint">Add recurring time for this workstream below. “Plan my week” fills it with these tasks, most urgent first.</p>
            <SessionEditor projectId={pr.id} workstreamId={id} compact />
          </>
        )
      case 'links':
        return <WsLinks wsId={id} />
      case 'bookmarks':
        return <Bookmarks projectId={pr.id} workstreamId={id} />
      case 'files':
        return <WsFiles ws={ws} />
      case 'references':
        return <References scope={{ projectIds: [ws.projectId], workstreamId: id }} />
      case 'meetings':
        return <WsMeetings projectId={pr.id} workstreamId={id} />
    }
  }

  const setTabKeep = (t: 'checklist' | 'timeline') => {
    setTab(t)
    localStorage.setItem('nexus.planner.wsTab', t)
  }

  return (
    <div className="view view--ws" style={{ ['--wsc' as string]: color }}>
      <div className="wshead" style={{ borderColor: color }}>
        <div className="wshead__crumbs">
          <button className="linkbtn" onClick={() => nav.go({ name: 'project', id: pr.id })}>
            <ProjectDot project={pr} /> {pr.name}
          </button>
          <span className="dim">›</span>
        </div>
        <WsIconButton ws={ws} size="lg" />
        <h2 className="wshead__title">
          <InlineText value={ws.name} onSave={(v) => v && store.patch('workstreams', id, { name: v }, 'Renamed workstream')} />
        </h2>
        <BlockedBadge wsId={id} />
        <WsMailIcon wsId={id} always />
        <div className="wshead__stats small">
          <b>{done.length}</b>/{tasks.length} done · <b>{formatHours(left)}</b> left
          {slotHours > 0 ? (
            <>
              {' '}
              · this week <b>{formatHours(booked)}</b> planned of <b>{formatHours(slotHours)}</b> in its slots
            </>
          ) : (
            ' · no time slot yet'
          )}
        </div>
        <ProgressBar value={tasks.length ? done.length / tasks.length : 0} color={color} />
        <div className="wshead__routines">
          <span className="wshead__rlabel small dim">Routines</span>
          <WsRoutineRings wsId={id} color={color} />
        </div>
        {pickColor && (
          <div className="wshead__colors">
            <span className="small dim">Tile colour</span>
            <WsColorPicker ws={ws} projectColor={pr.color} />
          </div>
        )}
        {pickInbox && (
          <div className="wshead__colors">
            <span className="small dim">Email inboxes (shared with the whole {pr.name} project)</span>
            <ProjectInboxes projectId={pr.id} always />
          </div>
        )}
        <div className="row wshead__actions">
          <button
            className="btn btn--sm"
            onClick={() => {
              sessionStorage.setItem('nexus.planner.calFocus', `w:${id}`)
              nav.go({ name: 'calendar' })
            }}
            title="Open the calendar with this workstream highlighted"
          >
            <span className="wsbtn__icon">📆</span> Show on calendar
          </button>
          <button className="btn btn--sm" onClick={() => nav.quickAdd({ projectId: pr.id, workstreamId: id })}>
            <span className="wsbtn__icon">➕</span> Quick add
          </button>
          <button className={`btn btn--sm ${pickColor ? 'btn--primary' : ''}`} onClick={() => setPickColor(!pickColor)} title="Colour this workstream's tiles">
            <span className="wsbtn__icon">🎨</span> Colour
          </button>
          <button className={`btn btn--sm ${pickInbox ? 'btn--primary' : ''}`} onClick={() => setPickInbox(!pickInbox)} title="Which email inboxes this workstream's email tiles search">
            <span className="wsbtn__icon">✉</span> Inboxes
          </button>
          <button className={`btn btn--sm ${pickTiles ? 'btn--primary' : ''}`} onClick={() => setPickTiles(!pickTiles)} title="Choose which tiles show; drag a tile by ⠿ to move it">
            <span className="wsbtn__icon">🧱</span> Tiles
          </button>
          <span className="grow" />
          <button
            className="btn btn--sm btn--danger"
            onClick={() => {
              if (!confirm(`Delete “${ws.name}” and its ${tasks.length} tasks?`)) return
              deleteWorkstream(id)
              nav.go({ name: 'project', id: pr.id })
            }}
          >
            Delete
          </button>
        </div>
      </div>

      <Quicklinks
        items={layout.order
          .filter((k) => !layout.hidden.includes(k))
          .map((k) => ({ key: k, icon: WS_ICONS[k], color: WS_ICON_COLORS[k], label: WS_NAMES[k], ...counts[k] }))}
        onGo={(k) => {
          if (layout.collapsed.includes(k as WsTile)) saveLayout({ ...layout, collapsed: layout.collapsed.filter((x) => x !== k) })
          requestAnimationFrame(() => document.getElementById(`wstile-${k}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
        }}
      />
      {pickTiles && (
        <div className="wstiles__pick">
          <span className="small dim">Tiles on workstream pages:</span>
          {WS_TILES.map((k) => (
            <label key={k} className={`chip ${layout.hidden.includes(k) ? '' : 'chip--accent'}`}>
              <input
                type="checkbox"
                checked={!layout.hidden.includes(k)}
                onChange={() => saveLayout({ ...layout, hidden: layout.hidden.includes(k) ? layout.hidden.filter((x) => x !== k) : [...layout.hidden, k] })}
              />{' '}
              <span className="wsicon wsicon--sm" style={{ ['--qc' as string]: WS_ICON_COLORS[k] }} aria-hidden>
                {WS_ICONS[k]}
              </span>{' '}
              {WS_NAMES[k]}
            </label>
          ))}
        </div>
      )}
      <div className="tiles tiles--4">
        {layout.order
          .filter((k) => !layout.hidden.includes(k))
          .map((k) => {
            const closed = layout.collapsed.includes(k)
            const w = layout.span[k] ?? WS_SPAN[k]
            return (
              <Card
                key={k}
                id={`wstile-${k}`}
                className={`ptile ptile--w${w} ${closed ? 'is-collapsed' : ''} ${drag.cls(k)}`}
                sectionProps={drag.target(k)}
                title={
                  <>
                    <span className="ptile__grip" title="Drag to move this tile" aria-label={`Move ${WS_NAMES[k]}`} {...drag.grip(k)}>
                      ⠿
                    </span>
                    <button
                      className="ptile__toggle"
                      onClick={() => saveLayout({ ...layout, collapsed: closed ? layout.collapsed.filter((x) => x !== k) : [...layout.collapsed, k] })}
                      aria-expanded={!closed}
                    >
                      <span className="ptile__chev">{closed ? '▸' : '▾'}</span>{' '}
                      <span className="wsicon" style={{ ['--qc' as string]: WS_ICON_COLORS[k] }} aria-hidden>
                        {WS_ICONS[k]}
                      </span>{' '}
                      {WS_NAMES[k]}
                      {counts[k]?.count ? <span className="dim small"> · {counts[k]!.count}</span> : null}
                    </button>
                  </>
                }
                actions={
                  <>
                    {!closed && extras(k)}
                    <span className="ptile__width" role="group" aria-label="Tile width">
                      {([2, 4] as const).map((n) => (
                        <button
                          key={n}
                          className={n === w ? 'is-on' : ''}
                          onClick={() => saveLayout({ ...layout, span: { ...layout.span, [k]: n } })}
                          title={n === 2 ? 'Half width' : 'Full width'}
                          aria-label={n === 2 ? 'Half width' : 'Full width'}
                        >
                          <i style={{ width: `${n * 25}%` }} />
                        </button>
                      ))}
                    </span>
                  </>
                }
              >
                {closed ? null : body(k)}
              </Card>
            )
          })}
      </div>
    </div>
  )
}
