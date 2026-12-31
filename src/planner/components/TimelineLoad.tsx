import { useState } from 'react'
import { store, usePlanner } from '../store'
import { wsRelations } from '../actions'
import { addDays, formatDate, formatHours, parseYmd, startOfDay, ymd } from '../dates'
import { useNav } from '../ui'
import type { Task } from '../types'

/** A full working day. */
export const DAY_HOURS = 8
const DAY = 86_400_000

const isWorkday = (d: Date) => d.getDay() !== 0 && d.getDay() !== 6
export const loadLight = (h: number) => (h > DAY_HOURS ? 'red' : h > DAY_HOURS * 0.75 ? 'yellow' : 'green')

interface DayLoad {
  booked: number
  projected: number
}

/**
 * Hours per day across the planner: work booked in blocks, plus a projection of
 * open task hours not yet booked, spread over the workdays up to each task's due
 * date (all of it today when overdue).
 */
export function dailyLoad(from: Date, days: number, keep: (t: Task) => boolean) {
  const start = startOfDay(from).getTime()
  const idx = (d: Date) => Math.floor((startOfDay(d).getTime() - start) / DAY)
  const load: DayLoad[] = Array.from({ length: days }, () => ({ booked: 0, projected: 0 }))
  const tasks = new Map(store.list('tasks').filter(keep).map((t) => [t.id, t]))
  const now = Date.now()
  const futureBooked = new Map<string, number>()
  for (const b of store.list('blocks')) {
    if (!tasks.has(b.taskId)) continue
    const h = (+new Date(b.end) - +new Date(b.start)) / 3_600_000
    const i = idx(new Date(b.start))
    if (i >= 0 && i < days) load[i].booked += h
    if (+new Date(b.end) > now) futureBooked.set(b.taskId, (futureBooked.get(b.taskId) ?? 0) + h)
  }
  const today = startOfDay(new Date())
  let openHours = 0
  let unbookedDated = 0
  let unbookedUndated = 0
  let booked = 0
  for (const t of tasks.values()) {
    if (t.status === 'done' || !t.estimateHours) continue
    openHours += t.estimateHours
    const fb = futureBooked.get(t.id) ?? 0
    booked += Math.min(fb, t.estimateHours)
    const left = Math.max(0, t.estimateHours - fb)
    if (!left) continue
    if (!t.dueDate) {
      unbookedUndated += left
      continue
    }
    unbookedDated += left
    const due = parseYmd(t.dueDate)
    const spread: Date[] = []
    for (let d = new Date(today); d <= due; d = addDays(d, 1)) if (isWorkday(d)) spread.push(d)
    if (!spread.length) spread.push(today)
    const per = left / spread.length
    for (const d of spread) {
      const i = idx(d)
      if (i >= 0 && i < days) load[i].projected += per
    }
  }
  // When the open work would be done at a full day of work per workday.
  let need = openHours
  let finish = new Date(today)
  while (need > 0) {
    if (isWorkday(finish)) need -= DAY_HOURS
    if (need > 0) finish = addDays(finish, 1)
  }
  return { load, openHours, booked, unbookedDated, unbookedUndated, finish }
}

type DueGroup = { idx: number; tasks: Task[] }

/** The rows under the Timeline's day header: hours per day and upcoming deadlines. */
export function TimelineLoadRows({ rangeStart, days, weeks, keep }: { rangeStart: Date; days: number; weeks: number; keep: (t: Task) => boolean }) {
  usePlanner()
  const nav = useNav()
  const [hover, setHover] = useState<number | null>(null)
  const { load } = dailyLoad(rangeStart, days, keep)
  const pct = (i: number) => `${(Math.max(0, Math.min(days, i)) / days) * 100}%`
  const todayStr = ymd(new Date())
  const groups = new Map<number, DueGroup>()
  for (const t of store.list('tasks')) {
    if (!keep(t) || t.status === 'done' || !t.dueDate) continue
    const i = Math.round((parseYmd(t.dueDate).getTime() - startOfDay(rangeStart).getTime()) / DAY)
    if (i < 0 || i >= days) continue
    const g = groups.get(i) ?? { idx: i, tasks: [] }
    g.tasks.push(t)
    groups.set(i, g)
  }
  return (
    <>
      <div className="gantt__row gantt__row--load">
        <div className="gantt__label" style={{ paddingLeft: 8 }}>
          <span className="gantt__tog" />
          <b className="gantt__name">Hours / day</b>
          <span className="gantt__meta" title={`Booked work plus a projection of open task hours not booked yet, spread to each due date. Green up to ${DAY_HOURS * 0.75} h, yellow up to ${DAY_HOURS} h, red over ${DAY_HOURS} h.`}>
            of {DAY_HOURS} h
          </span>
        </div>
        <div className="gantt__track">
          {load.map((l, i) => {
            const d = addDays(rangeStart, i)
            const total = l.booked + l.projected
            if (!total && !isWorkday(d)) return null
            const light = total ? loadLight(total) : 'none'
            return (
              <div
                key={i}
                className={`tload tload--${light}`}
                style={{ left: pct(i), width: pct(1) }}
                title={`${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}: ${formatHours(l.booked)} booked${l.projected ? ` + ${formatHours(Math.round(l.projected * 10) / 10)} projected` : ''} of ${DAY_HOURS} h`}
              >
                <span className="tload__bar">
                  <span className="tload__booked" style={{ height: `${Math.min(100, (l.booked / DAY_HOURS) * 100)}%` }} />
                  <span className="tload__proj" style={{ height: `${Math.min(100, (l.projected / DAY_HOURS) * 100)}%` }} />
                </span>
                <i className={`light light--${light}`} />
                {weeks <= 4 && total > 0 && <span className="tload__num">{Math.round(total * 10) / 10}</span>}
              </div>
            )
          })}
        </div>
      </div>
      <div className="gantt__row gantt__row--deadlines">
        <div className="gantt__label" style={{ paddingLeft: 8 }}>
          <span className="gantt__tog" />
          <b className="gantt__name">Deadlines</b>
          <span className="gantt__meta">{[...groups.values()].reduce((n, g) => n + g.tasks.length, 0)}</span>
        </div>
        <div className="gantt__track">
          {[...groups.values()].map((g) => {
            const late = g.tasks.some((t) => t.dueDate! < todayStr)
            const day = addDays(rangeStart, g.idx)
            return (
              <div key={g.idx} className="tdue" style={{ left: `calc(${pct(g.idx)} + ${100 / days / 2}%)` }} onMouseEnter={() => setHover(g.idx)} onMouseLeave={() => setHover((h) => (h === g.idx ? null : h))}>
                <button className={`tdue__dot ${late ? 'is-late' : ''}`} aria-label={`${g.tasks.length} due ${formatDate(ymd(day))}`} onFocus={() => setHover(g.idx)} onClick={() => g.tasks.length === 1 && nav.openTask(g.tasks[0].id)}>
                  {g.tasks.length > 1 ? g.tasks.length : ''}
                </button>
                {hover === g.idx && (
                  <div className={`tdue__card ${g.idx > days * 0.6 ? 'is-left' : ''}`} role="tooltip">
                    <div className="tdue__when">
                      Due {day.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
                      {late && <span className="danger-text"> · overdue</span>}
                    </div>
                    {g.tasks.map((t) => {
                      const pr = store.get('projects', t.projectId)
                      const ws = t.workstreamId ? store.get('workstreams', t.workstreamId) : undefined
                      const rel = ws ? wsRelations(ws.id) : null
                      const relNames = rel ? [...rel.prereqs.map((w) => `⬅ ${w.name}`), ...rel.posts.map((w) => `➡ ${w.name}`), ...rel.related.map((w) => `↔ ${w.name}`)] : []
                      const left = t.estimateHours ? `${formatHours(t.estimateHours)} est.` : ''
                      const subs = t.subtasks?.length ? `${t.subtasks.filter((s) => s.done).length}/${t.subtasks.length} steps` : ''
                      return (
                        <div key={t.id} className="tdue__task">
                          <button className="linkbtn tdue__title" onClick={() => nav.openTask(t.id)}>
                            {t.title}
                          </button>
                          <div className="small dim">
                            {pr && (
                              <span role="link" className="linklike" onClick={() => nav.go({ name: 'project', id: pr.id })}>
                                {pr.icon} {pr.name}
                              </span>
                            )}
                            {ws && (
                              <>
                                {' › '}
                                <span role="link" className="linklike" onClick={() => nav.go({ name: 'workstream', id: ws.id })}>
                                  {ws.name}
                                </span>
                              </>
                            )}
                            {[left, subs, t.status === 'doing' ? 'in progress' : ''].filter(Boolean).map((x) => ` · ${x}`)}
                          </div>
                          {relNames.length > 0 && <div className="small tdue__rel">Related workstreams: {relNames.join(', ')}</div>}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
}

/** One line above the Timeline: how much open work there is and when it would be done. */
export function WorkProjection({ keep }: { keep: (t: Task) => boolean }) {
  usePlanner()
  const today = startOfDay(new Date())
  const { load, openHours, booked, unbookedDated, unbookedUndated, finish } = dailyLoad(today, 14, keep)
  const work = load.filter((_, i) => isWorkday(addDays(today, i)))
  const over = work.filter((l) => l.booked + l.projected > DAY_HOURS).length
  const next2 = work.reduce((s, l) => s + l.booked + l.projected, 0)
  const cap = work.length * DAY_HOURS
  return (
    <div className="tproj small">
      <b>Projection</b>
      <span>
        {formatHours(Math.round(openHours * 10) / 10)} of open task work: {formatHours(Math.round(booked * 10) / 10)} booked, {formatHours(Math.round(unbookedDated * 10) / 10)} not booked with due dates
        {unbookedUndated > 0 && <>, {formatHours(Math.round(unbookedUndated * 10) / 10)} with no due date</>}.
      </span>
      <span>
        Next 2 weeks: {Math.round(next2)} h of {cap} h (
        <i className={`light light--${loadLight(next2 / Math.max(1, work.length))}`} /> {Math.round((next2 / Math.max(1, cap)) * 100)}%)
        {over > 0 && <span className="danger-text"> · {over} day{over === 1 ? '' : 's'} over {DAY_HOURS} h</span>}.
      </span>
      {openHours > 0 && <span>At {DAY_HOURS} h a workday, the open work is done by {finish.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}.</span>}
    </div>
  )
}
