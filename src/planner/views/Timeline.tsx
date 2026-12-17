import { useState, type ReactNode } from 'react'
import { usePlanner } from '../store'
import { compareTasks, sortedProjects, workstreamsOf } from '../actions'
import { DOW_SHORT, addDays, formatDate, formatHours, parseYmd, startOfDay, startOfWeek, ymd } from '../dates'
import { ProjectDot, Segmented, useNav } from '../ui'
import { PlotDialog } from '../components/PlotDialog'
import type { Project, RoutineSession, ScheduledBlock, Task, Workstream } from '../types'

const DAY = 86_400_000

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
  span: Span | null
  progress?: number // 0..1, drawn inside the bar
  hours: Map<number, number> // day index → booked hours
  slots: Set<number> // day indexes with a reserved time slot
  due: { idx: number; late: boolean; title: string }[]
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
  workstreamId,
  weeks: initialWeeks = 4,
}: {
  /** Only this project (all its workstreams). */
  projectId?: string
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
      ? [{ idx: dayIndex(rangeStart, parseYmd(t.dueDate)), late: t.status !== 'done' && t.dueDate < ymd(new Date()), title: `${t.title} — due ${formatDate(t.dueDate)}` }]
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
      meta: `${done}/${all.length}${left ? ` · ${formatHours(left)} left` : ''}`,
      color: pr.color,
      projectId: pr.id,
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
      if (projectId ? pr.id !== projectId : pr.status !== 'active') continue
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
        if (!open) rows.splice(before)
      }
    }
  }

  const pct = (i: number) => `${(Math.max(0, Math.min(days, i)) / days) * 100}%`
  const head = Array.from({ length: days }, (_, i) => addDays(rangeStart, i))

  return (
    <div className="gantt-wrap">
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
        <span className="grow" />
        <span className="small dim gantt-legend">
          📌 click a day to plot work · <span className="gantt-legend__bar" /> planned span <span className="gantt-legend__slot" /> time slot ◆ due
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
        {rows.length === 0 && <p className="settings__hint gantt__empty">No workstreams yet.</p>}
        {rows.map((r) => (
          <div key={r.key} className={`gantt__row gantt__row--d${r.depth} ${r.key.startsWith('p:') ? 'is-project' : r.key.startsWith('t:') ? 'is-task' : 'is-ws'} ${r.done ? 'is-done' : ''}`}>
            <div className="gantt__label" style={{ paddingLeft: 8 + r.depth * 16 }}>
              {r.toggle ? (
                <button className="gantt__tog" onClick={r.toggle.onToggle} aria-label={r.toggle.open ? 'Collapse' : 'Expand'}>
                  {r.toggle.open ? '▾' : '▸'}
                </button>
              ) : (
                <span className="gantt__tog" />
              )}
              <button className="gantt__name" onClick={r.onClick} disabled={!r.onClick} title={typeof r.label === 'string' ? r.label : undefined}>
                {r.label}
              </button>
              {r.meta && <span className="gantt__meta">{r.meta}</span>}
            </div>
            <div
              className="gantt__track gantt__track--plot"
              title="Click a day to plot work"
              onClick={(e) => {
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
                  className={`gantt__bar ${r.span.from < 0 ? 'is-cut-l' : ''} ${r.span.to >= days ? 'is-cut-r' : ''}`}
                  style={{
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
                  <div key={`h${i}`} className="gantt__hours" style={{ left: pct(i), width: pct(1) }} title={`${formatHours(h)} booked`}>
                    <span style={{ background: r.color, opacity: Math.min(1, 0.35 + h / 4) }}>{weeks <= 4 ? formatHours(h).replace(/\s/g, '') : ''}</span>
                  </div>
                ) : null,
              )}
              {r.due.map((d, k) =>
                d.idx >= 0 && d.idx < days ? (
                  <span key={`d${k}`} className={`gantt__due ${d.late ? 'is-late' : ''}`} style={{ left: `calc(${pct(d.idx)} + ${100 / days / 2}%)` }} title={d.title}>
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
        <h2>Timeline</h2>
        <span className="small dim">
          Every workstream across the coming weeks: bars run from its first planned work to its last deadline. Use “Plan my week”
          on the Calendar to fill the bars.
        </span>
      </div>
      <Gantt />
    </div>
  )
}
