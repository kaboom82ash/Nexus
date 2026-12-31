import { PlanningSuite } from './Review'
import { useState, type ReactNode } from 'react'
import { store, usePlanner } from '../store'
import { blockingPrereqs, compareTasks, moveTask, sortedProjects, workstreamsOf } from '../actions'
import { DOW_SHORT, addDays, formatDate, formatHours, parseYmd, startOfDay, startOfWeek, ymd } from '../dates'
import { ProjectDot, Segmented, useNav } from '../ui'
import { PlotDialog } from '../components/PlotDialog'
import { TimelineLoadRows, WorkProjection } from '../components/TimelineLoad'
import type { Project, RoutineSession, ScheduledBlock, Task, Workstream } from '../types'

const DAY = 86_400_000
const TASK_MIME = 'application/x-nexus-task'
const TOOL_KEY = 'nexus.planner.ganttTool'
type Tool = 'plot' | 'move'

/** Shift a task's due date by whole days. */
function shiftDue(t: Task, delta: number) {
  if (!t.dueDate) return
  store.put('tasks', { ...t, dueDate: ymd(addDays(parseYmd(t.dueDate), delta)) })
}

/** Shift a block by whole days, keeping its time of day; pinned so “Plan my week” leaves it there. */
function shiftBlock(b: ScheduledBlock, delta: number) {
  store.put('blocks', { ...b, start: addDays(new Date(b.start), delta).toISOString(), end: addDays(new Date(b.end), delta).toISOString(), pinned: true })
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const daysText = (d: number) => `${d > 0 ? '+' : '−'}${plural(Math.abs(d), 'day')}`

interface Span {
  from: number // day index (may be < 0 or ≥ days: clipped when drawn)
  to: number // inclusive day index
}

/** Day index of a date within the range (DST-safe). */
function dayIndex(rangeStart: Date, d: Date): number {
  return Math.round((+startOfDay(d) - +rangeStart) / DAY)
}

function spanOf(points: number[]): Span | null {
  if (!points.length) return null
  return { from: Math.min(...points), to: Math.max(...points) }
}

interface RowData {
  key: string
  depth: number
  label: ReactNode
  meta?: ReactNode
  color: string
  /** Project the row belongs to (for click-to-plot). */
  projectId: string
  /** Tasks the row stands for (moved together in Move mode). */
  taskIds: string[]
  /** Workstream a task can be dropped onto. */
  dropWs?: string
  /** Task a label drag carries. */
  dragTask?: string
  /** Names of unfinished prerequisite workstreams. */
  blocked?: string[]
  span: Span | null
  progress?: number // 0..1, drawn inside the bar
  hours: Map<number, number> // day index → booked hours
  slots: Set<number> // day indexes with a reserved time slot
  due: { idx: number; late: boolean; title: string; taskId: string }[]
  done?: boolean
  onClick?: () => void
  toggle?: { open: boolean; onToggle: () => void }
}

/**
 * Gantt-style timeline: one bar per workstream from its first scheduled work
 * to its last deadline, with daily booked hours, its recurring time slots
 * shaded, and ◆ for task due dates. Expand a workstream to see its tasks.
 */
export function Gantt({
  projectId,
  projectIds,
  workstreamId,
  weeks: initialWeeks = 4,
}: {
  /** Only this project (all its workstreams). */
  projectId?: string
  /** Only these projects, each with its own row (a parent project and its sub-projects). */
  projectIds?: string[]
  /** Only this workstream, tasks always shown. */
  workstreamId?: string
  weeks?: number
}) {
  const p = usePlanner()
  const nav = useNav()
  const [weeks, setWeeks] = useState(initialWeeks)
  const [offset, setOffset] = useState(0)
  const [openKeys, setOpenKeys] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem('nexus.planner.ganttOpen') ?? '[]') as string[])
    } catch {
      return new Set()
    }
  })
  const [showDone, setShowDone] = useState(false)
  const [plot, setPlot] = useState<{ projectId: string; day: Date; row?: string } | null>(null)
  const [tool, setToolState] = useState<Tool>(() => (localStorage.getItem(TOOL_KEY) === 'move' ? 'move' : 'plot'))
  const setTool = (t: Tool) => {
    setToolState(t)
    localStorage.setItem(TOOL_KEY, t)
  }
  /** Pointer drag in Move mode: what is moving and by how many days so far. */
  const [drag, setDrag] = useState<{ row: string; kind: 'hours' | 'due' | 'bar'; idx: number; taskId?: string; delta: number } | null>(null)
  const [dropWs, setDropWs] = useState<string | null>(null)
  const toggle = (k: string) => {
    const next = new Set(openKeys)
    if (next.has(k)) next.delete(k)
    else next.add(k)
    setOpenKeys(next)
    localStorage.setItem('nexus.planner.ganttOpen', JSON.stringify([...next]))
  }

  const rangeStart = addDays(startOfWeek(new Date()), offset * 7)
  const days = weeks * 7
  const todayIdx = dayIndex(rangeStart, new Date())

  const blocksByTask = new Map<string, ScheduledBlock[]>()
  for (const b of p.list('blocks')) blocksByTask.set(b.taskId, [...(blocksByTask.get(b.taskId) ?? []), b])
  const sessions = p.list('routineSessions')

  const slotDays = (match: (s: RoutineSession) => boolean) => {
    const set = new Set<number>()
    const mine = sessions.filter(match)
    if (!mine.length) return set
    for (let i = 0; i < days; i++) {
      const dow = addDays(rangeStart, i).getDay()
      if (mine.some((s) => s.weekdays.includes(dow))) set.add(i)
    }
    return set
  }

  const taskFacts = (t: Task) => {
    const bs = blocksByTask.get(t.id) ?? []
    const hours = new Map<number, number>()
    const points: number[] = []
    for (const b of bs) {
      const i = dayIndex(rangeStart, new Date(b.start))
      points.push(i)
      hours.set(i, (hours.get(i) ?? 0) + (+new Date(b.end) - +new Date(b.start)) / 3_600_000)
    }
    const due = t.dueDate
      ? [{ idx: dayIndex(rangeStart, parseYmd(t.dueDate)), late: t.status !== 'done' && t.dueDate < ymd(new Date()), title: `${t.title} — due ${formatDate(t.dueDate)}`, taskId: t.id }]
      : []
    if (t.dueDate && t.status !== 'done') points.push(due[0].idx)
    return { hours, points, due }
  }

  const rows: RowData[] = []
  const wsRows = (pr: Project, w: Workstream, depth: number, forceOpen: boolean) => {
    const all = p.list('tasks').filter((t) => t.workstreamId === w.id).sort(compareTasks)
    const visible = all.filter((t) => showDone || t.status !== 'done')
    const facts = visible.map((t) => ({ t, ...taskFacts(t) }))
    const hours = new Map<number, number>()
    for (const f of facts) for (const [i, h] of f.hours) hours.set(i, (hours.get(i) ?? 0) + h)
    const done = all.filter((t) => t.status === 'done').length
    const key = `w:${w.id}`
    const open = forceOpen || openKeys.has(key)
    const left = all.filter((t) => t.status !== 'done').reduce((s, t) => s + t.estimateHours, 0)
    rows.push({
      key,
      depth,
      label: w.name,
      blocked: blockingPrereqs(w.id).map((x) => x.name),
      meta: `${done}/${all.length}${left ? ` · ${formatHours(left)} left` : ''}`,
      color: pr.color,
      projectId: pr.id,
      taskIds: visible.map((t) => t.id),
      dropWs: w.id,
      span: spanOf(facts.flatMap((f) => f.points)),
      progress: all.length ? done / all.length : 0,
      hours,
      slots: slotDays((s) => s.workstreamId === w.id),
      due: facts.flatMap((f) => f.due),
      onClick: workstreamId ? undefined : () => nav.go({ name: 'workstream', id: w.id }),
      toggle: forceOpen || !visible.length ? undefined : { open, onToggle: () => toggle(key) },
    })
    if (!open) return
    for (const f of facts) {
      rows.push({
        key: `t:${f.t.id}`,
        depth: depth + 1,
        label: f.t.title,
        meta: f.t.estimateHours ? formatHours(f.t.estimateHours) : undefined,
        color: pr.color,
        projectId: pr.id,
        taskIds: [f.t.id],
        dragTask: f.t.id,
        span: spanOf(f.points),
        hours: f.hours,
        slots: new Set(),
        due: f.due,
        done: f.t.status === 'done',
        onClick: () => nav.openTask(f.t.id),
      })
    }
  }

  if (workstreamId) {
    const w = p.get('workstreams', workstreamId)
    const pr = w && p.get('projects', w.projectId)
    if (w && pr) wsRows(pr, w, 0, true)
  } else {
    for (const pr of sortedProjects()) {
      if (projectIds ? !projectIds.includes(pr.id) : projectId ? pr.id !== projectId : pr.status !== 'active') continue
      const key = `p:${pr.id}`
      const open = !!projectId || !openKeys.has(`${key}:closed`)
      const streams = workstreamsOf(pr.id)
      const start = rows.length
      if (!projectId) {
        rows.push({
          key,
          depth: 0,
          label: (
            <>
              <ProjectDot project={pr} /> {pr.name}
            </>
          ),
          color: pr.color,
          projectId: pr.id,
          taskIds: [],
          span: null,
          hours: new Map(),
          slots: slotDays((s) => s.projectId === pr.id && !s.workstreamId),
          due: [],
          onClick: () => nav.go({ name: 'project', id: pr.id }),
          toggle: { open, onToggle: () => toggle(`${key}:closed`) },
        })
      }
      const before = rows.length
      for (const w of streams) wsRows(pr, w, projectId ? 0 : 1, false)
      // Project summary bar spans its workstreams.
      if (!projectId) {
        const kids = rows.slice(before).filter((r) => r.key.startsWith('w:'))
        const pts = kids.flatMap((r) => (r.span ? [r.span.from, r.span.to] : []))
        rows[start].span = spanOf(pts)
        for (const r of kids) for (const [i, h] of r.hours) rows[start].hours.set(i, (rows[start].hours.get(i) ?? 0) + h)
        rows[start].taskIds = kids.flatMap((r) => r.taskIds)
        if (!open) rows.splice(before)
      }
    }
  }

  /** Apply a finished Move-mode drag. */
  const applyMove = (r: RowData, kind: 'hours' | 'due' | 'bar', idx: number, delta: number, taskId?: string) => {
    if (!delta) return
    const ids = new Set(r.taskIds)
    const tasks = r.taskIds.map((id) => p.get('tasks', id)).filter((t): t is Task => !!t)
    if (kind === 'due') {
      const t = taskId ? p.get('tasks', taskId) : undefined
      if (!t?.dueDate) return
      store.transact(`Moved due date of “${t.title}”`, () => shiftDue(t, delta))
      nav.toast(`“${t.title}” now due ${formatDate(ymd(addDays(parseYmd(t.dueDate!), delta)))}`)
      return
    }
    if (kind === 'hours') {
      const bs = p.list('blocks').filter((b) => ids.has(b.taskId) && dayIndex(rangeStart, new Date(b.start)) === idx)
      if (!bs.length) return
      const to = addDays(rangeStart, idx + delta)
      store.transact(`Moved ${plural(bs.length, 'work block')}`, () => bs.forEach((b) => shiftBlock(b, delta)))
      nav.toast(`Moved ${plural(bs.length, 'work block')} to ${to.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}`)
      return
    }
    // Whole bar: future work and open due dates slide together.
    const now = Date.now()
    const bs = p.list('blocks').filter((b) => ids.has(b.taskId) && +new Date(b.end) > now)
    const dues = tasks.filter((t) => t.dueDate && t.status !== 'done')
    if (!bs.length && !dues.length) return
    store.transact(`Shifted ${typeof r.label === 'string' ? `“${r.label}”` : 'plan'} ${daysText(delta)}`, () => {
      bs.forEach((b) => shiftBlock(b, delta))
      dues.forEach((t) => shiftDue(t, delta))
    })
    nav.toast(`Shifted ${plural(bs.length, 'work block')} and ${plural(dues.length, 'due date')} ${daysText(delta)}`)
  }

  const startMove = (e: React.PointerEvent<HTMLDivElement>, r: RowData) => {
    const el = e.target as HTMLElement
    const track = e.currentTarget
    const rect = track.getBoundingClientRect()
    const perDay = rect.width / days
    const idx = Math.floor((e.clientX - rect.left) / perDay)
    const dueEl = el.closest<HTMLElement>('.gantt__due')
    const kind: 'hours' | 'due' | 'bar' | null = dueEl ? 'due' : el.closest('.gantt__hours') ? 'hours' : el.closest('.gantt__bar') ? 'bar' : null
    if (!kind || !r.taskIds.length) return
    e.preventDefault()
    const taskId = dueEl?.dataset.task
    const x0 = e.clientX
    let delta = 0
    setDrag({ row: r.key, kind, idx, taskId, delta: 0 })
    const onMove = (ev: PointerEvent) => {
      const d = Math.round((ev.clientX - x0) / perDay)
      if (d !== delta) {
        delta = d
        setDrag({ row: r.key, kind, idx, taskId, delta: d })
      }
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setDrag(null)
      applyMove(r, kind, idx, delta, taskId)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const pct = (i: number) => `${(Math.max(0, Math.min(days, i)) / days) * 100}%`
  const keep = (t: Task) => {
    if (workstreamId) return t.workstreamId === workstreamId
    if (projectIds) return projectIds.includes(t.projectId)
    if (projectId) return t.projectId === projectId
    return store.get('projects', t.projectId)?.status === 'active'
  }
  const head = Array.from({ length: days }, (_, i) => addDays(rangeStart, i))

  return (
    <div className="gantt-wrap">
      <WorkProjection keep={keep} />
      <div className="row gantt-ctl">
        <button className="btn btn--sm" onClick={() => setOffset(offset - weeks)} aria-label="Earlier">
          ←
        </button>
        <button className="btn btn--sm" onClick={() => setOffset(0)}>
          This week
        </button>
        <button className="btn btn--sm" onClick={() => setOffset(offset + weeks)} aria-label="Later">
          →
        </button>
        <Segmented
          value={String(weeks)}
          onChange={(v) => setWeeks(Number(v))}
          options={[
            { value: '2', label: '2 wk' },
            { value: '4', label: '4 wk' },
            { value: '8', label: '8 wk' },
            { value: '13', label: 'Quarter' },
          ]}
        />
        <label className="small row">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Done tasks
        </label>
        <Segmented
          value={tool}
          onChange={(v) => setTool(v as Tool)}
          options={[
            { value: 'plot', label: '📌 Plot' },
            { value: 'move', label: '✋ Move' },
          ]}
        />
        <span className="grow" />
        <span className="small dim gantt-legend">
          {tool === 'plot' ? '📌 click a day to plot work' : '✋ drag hours, ◆ or a bar to another day · drag a task onto a workstream'} · <span className="gantt-legend__bar" /> planned span <span className="gantt-legend__slot" /> time slot ◆ due
        </span>
      </div>
      <div className="gantt" style={{ ['--days' as string]: days }}>
        <div className="gantt__row gantt__row--head">
          <div className="gantt__label" />
          <div className="gantt__track gantt__track--head">
            {head.map((d, i) => (
              <div
                key={i}
                className={`gantt__day ${d.getDay() === 0 || d.getDay() === 6 ? 'is-weekend' : ''} ${i === todayIdx ? 'is-today' : ''} ${d.getDay() === 1 ? 'is-monday' : ''}`}
                title={d.toDateString()}
              >
                {d.getDay() === 1 && <span className="gantt__month">{d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>}
                <span className="gantt__dow">{weeks <= 4 ? DOW_SHORT[d.getDay()][0] : ''}</span>
              </div>
            ))}
          </div>
        </div>
        <TimelineLoadRows rangeStart={rangeStart} days={days} weeks={weeks} keep={keep} />
        {rows.length === 0 && <p className="settings__hint gantt__empty">No workstreams yet.</p>}
        {rows.map((r) => (
          <div
            key={r.key}
            onDragOver={(e) => {
              if (!r.dropWs || !e.dataTransfer.types.includes(TASK_MIME)) return
              e.preventDefault()
              if (dropWs !== r.dropWs) setDropWs(r.dropWs)
            }}
            onDragLeave={() => dropWs === r.dropWs && setDropWs(null)}
            onDrop={(e) => {
              const id = e.dataTransfer.getData(TASK_MIME)
              setDropWs(null)
              if (!r.dropWs || !id) return
              e.preventDefault()
              const t = p.get('tasks', id)
              if (!t || t.workstreamId === r.dropWs) return
              moveTask(id, r.dropWs)
              nav.toast(`Moved “${t.title}” to ${p.get('workstreams', r.dropWs)?.name ?? 'workstream'}`)
            }}
            className={`gantt__row gantt__row--d${r.depth} ${r.dropWs && dropWs === r.dropWs ? 'is-drop' : ''} ${r.key.startsWith('p:') ? 'is-project' : r.key.startsWith('t:') ? 'is-task' : 'is-ws'} ${r.done ? 'is-done' : ''}`}>
            <div className="gantt__label" style={{ paddingLeft: 8 + r.depth * 16 }}>
              {r.toggle ? (
                <button className="gantt__tog" onClick={r.toggle.onToggle} aria-label={r.toggle.open ? 'Collapse' : 'Expand'}>
                  {r.toggle.open ? '▾' : '▸'}
                </button>
              ) : (
                <span className="gantt__tog" />
              )}
              <button
                className="gantt__name"
                onClick={r.onClick}
                disabled={!r.onClick}
                title={tool === 'move' && r.dragTask ? 'Drag onto a workstream row to move this task' : typeof r.label === 'string' ? r.label : undefined}
                draggable={tool === 'move' && !!r.dragTask}
                onDragStart={(e) => {
                  if (!r.dragTask) return
                  e.dataTransfer.setData(TASK_MIME, r.dragTask)
                  e.dataTransfer.effectAllowed = 'move'
                }}
              >
                {r.blocked && r.blocked.length > 0 && (
                  <span className="gantt__blocked" title={`Waiting on: ${r.blocked.join(', ')}`}>
                    ⛓{' '}
                  </span>
                )}
                {r.label}
              </button>
              {r.meta && <span className="gantt__meta">{r.meta}</span>}
            </div>
            <div
              className={`gantt__track ${tool === 'plot' ? 'gantt__track--plot' : 'gantt__track--move'}`}
              title={tool === 'plot' ? 'Click a day to plot work' : r.taskIds.length ? 'Drag hours, ◆ or the bar to another day' : undefined}
              onPointerDown={tool === 'move' ? (e) => startMove(e, r) : undefined}
              onClick={(e) => {
                if (tool !== 'plot') return
                if ((e.target as HTMLElement).closest('.gantt__due')) return
                const rect = e.currentTarget.getBoundingClientRect()
                const idx = Math.floor(((e.clientX - rect.left) / rect.width) * days)
                if (idx < 0 || idx >= days) return
                setPlot({ projectId: r.projectId, day: addDays(rangeStart, idx), row: r.key })
              }}
            >
              {[...r.slots].map((i) => (
                <div key={`s${i}`} className="gantt__slot" style={{ left: pct(i), width: pct(1), background: `${r.color}26` }} />
              ))}
              {todayIdx >= 0 && todayIdx < days && <div className="gantt__now" style={{ left: `calc(${pct(todayIdx)} + ${100 / days / 2}%)` }} />}
              {r.span && r.span.to >= 0 && r.span.from < days && (
                <div
                  className={`gantt__bar ${r.span.from < 0 ? 'is-cut-l' : ''} ${r.span.to >= days ? 'is-cut-r' : ''} ${drag?.row === r.key && drag.kind === 'bar' ? 'is-moving' : ''}`}
                  style={{
                    transform: drag?.row === r.key && drag.kind === 'bar' ? `translateX(calc(${drag.delta} * 100% / ${r.span.to - r.span.from + 1}))` : undefined,
                    left: pct(r.span.from),
                    width: `calc(${pct(Math.min(days, r.span.to + 1))} - ${pct(r.span.from)})`,
                    background: `${r.color}${r.key.startsWith('t:') ? '55' : '40'}`,
                    borderColor: r.color,
                  }}
                >
                  {r.progress !== undefined && r.progress > 0 && (
                    <div className="gantt__progress" style={{ width: `${r.progress * 100}%`, background: r.color }} />
                  )}
                </div>
              )}
              {[...r.hours].map(([i, h]) =>
                i >= 0 && i < days && h > 0 ? (
                  <div
                    key={`h${i}`}
                    className={`gantt__hours ${drag?.row === r.key && drag.kind === 'hours' && drag.idx === i ? 'is-moving' : ''}`}
                    style={{ left: pct(drag?.row === r.key && drag.kind === 'hours' && drag.idx === i ? i + drag.delta : i), width: pct(1) }}
                    data-idx={i}
                    title={`${formatHours(h)} booked`}
                  >
                    <span style={{ background: r.color, opacity: Math.min(1, 0.35 + h / 4) }}>{weeks <= 4 ? formatHours(h).replace(/\s/g, '') : ''}</span>
                  </div>
                ) : null,
              )}
              {r.due.map((d, k) =>
                d.idx >= 0 && d.idx < days ? (
                  <span
                    key={`d${k}`}
                    data-task={d.taskId}
                    className={`gantt__due ${d.late ? 'is-late' : ''} ${drag?.kind === 'due' && drag.row === r.key && drag.taskId === d.taskId ? 'is-moving' : ''}`}
                    style={{ left: `calc(${pct(drag?.kind === 'due' && drag.row === r.key && drag.taskId === d.taskId ? d.idx + drag.delta : d.idx)} + ${100 / days / 2}%)` }}
                    title={d.title}
                  >
                    ◆
                  </span>
                ) : null,
              )}
            </div>
          </div>
        ))}
      </div>
      {plot && <PlotDialog projectId={plot.projectId} day={plot.day} preselect={plot.row} onClose={() => setPlot(null)} />}
    </div>
  )
}

export function Timeline() {
  return (
    <div className="view">
      <div className="view__head">
        <h2>Timeline &amp; planning</h2>
        <span className="small dim">
          Plan across every project: what has gone quiet, what is overdue, missed routines and next week’s bookings, then every workstream across the coming weeks (bars run from its first planned work to its last deadline).
        </span>
      </div>
      <PlanningSuite />
      <Gantt />
    </div>
  )
}
