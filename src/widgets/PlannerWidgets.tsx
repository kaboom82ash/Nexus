import { defineWidget, type WidgetProps } from './types'
import { usePlanner, store } from '../planner/store'
import { callBackTasks, compareUrgency, isOverdue, toggleDone } from '../planner/actions'
import { addDays, formatDate, formatHours, formatTime, startOfWeek, todayStr, ymd } from '../planner/dates'
import { sessionIntervals } from '../planner/scheduler'
import type { Task } from '../planner/types'

/** Ask the app to open the planner (optionally at a view / task). */
export function openPlanner(detail: { view?: string; projectId?: string; taskId?: string } = {}) {
  window.dispatchEvent(new CustomEvent('nexus:open-planner', { detail }))
}

function MiniTask({ t }: { t: Task }) {
  const p = usePlanner()
  const pr = p.get('projects', t.projectId)
  return (
    <div className="mini-task">
      <button className={`tcheck tcheck--sm ${t.status === 'done' ? 'is-on' : ''}`} onClick={() => toggleDone(t)} aria-label="Done">
        {t.status === 'done' ? '✓' : ''}
      </button>
      <span className="pdot" style={{ background: pr?.color }} />
      <button className="mini-task__title" onClick={() => openPlanner({ taskId: t.id })} title={pr?.name}>
        {t.title}
      </button>
      {t.dueDate && <span className={`mini-task__due ${isOverdue(t) ? 'danger-text' : ''}`}>{formatDate(t.dueDate)}</span>}
    </div>
  )
}

function TodayTasks(_: WidgetProps) {
  const p = usePlanner()
  const today = todayStr()
  const list = p
    .list('tasks')
    .filter((t) => t.status !== 'done' && ((t.dueDate && t.dueDate <= today) || (t.followUpDate && t.followUpDate <= today)))
    .sort(compareUrgency)
  return (
    <div className="widget widget--list">
      <div className="mini-head">
        <b>{list.length}</b> due or overdue
      </div>
      <div className="mini-list">
        {list.slice(0, 12).map((t) => (
          <MiniTask key={t.id} t={t} />
        ))}
        {list.length === 0 && <div className="dim small">Nothing due today 🎉</div>}
      </div>
      <button className="btn btn--sm" onClick={() => openPlanner({ view: 'today' })}>
        Open Today →
      </button>
    </div>
  )
}

function WeekHours(_: WidgetProps) {
  const p = usePlanner()
  const weekEnd = ymd(addDays(startOfWeek(new Date()), 6))
  const tasks = p.list('tasks').filter((t) => t.status !== 'done' && (t.thisWeek || (t.dueDate && t.dueDate <= weekEnd)))
  const est = tasks.reduce((s, t) => s + t.estimateHours, 0)
  let available = 0
  for (const s of p.list('routineSessions')) if (s.projectId) available += (s.weekdays.length * s.minutes) / 60
  const ws = startOfWeek(new Date())
  const booked =
    p
      .list('blocks')
      .filter((b) => new Date(b.start) >= ws && new Date(b.start) < addDays(ws, 7))
      .reduce((s, b) => s + (+new Date(b.end) - +new Date(b.start)), 0) / 3_600_000
  const pct = available ? Math.min(100, (est / available) * 100) : 0
  return (
    <div className="widget">
      <div className="widget__big">{formatHours(est)}</div>
      <div className="widget__label">estimated this week · {tasks.length} tasks</div>
      <div className="pl-progress">
        <div className="pl-progress__fill" style={{ width: `${pct}%`, background: est > available ? 'var(--danger)' : undefined }} />
      </div>
      <div className="small dim">
        {formatHours(available)} of project sessions · {formatHours(booked)} booked
      </div>
      <button className="btn btn--sm" onClick={() => openPlanner({ view: 'week' })}>
        Open This Week →
      </button>
    </div>
  )
}

function NextSession(_: WidgetProps) {
  const p = usePlanner()
  const now = Date.now()
  let next: ReturnType<typeof sessionIntervals>[number] | undefined
  for (let w = 0; w < 2 && !next; w++) {
    next = sessionIntervals(p.list('routineSessions').filter((s) => s.projectId), addDays(startOfWeek(new Date()), 7 * w)).find((x) => x.end > now)
  }
  if (!next) {
    return (
      <div className="widget">
        <div className="dim">No work sessions set.</div>
        <button className="btn btn--sm" onClick={() => openPlanner({ view: 'routines' })}>
          Set sessions →
        </button>
      </div>
    )
  }
  const pr = p.get('projects', next.session.projectId)
  const blocks = p
    .list('blocks')
    .filter((b) => +new Date(b.start) < next!.end && +new Date(b.end) > next!.start)
    .map((b) => store.get('tasks', b.taskId))
    .filter(Boolean)
  const live = next.start <= now
  return (
    <div className="widget">
      <div className="widget__label">{live ? 'Now' : 'Next'} work session</div>
      <div className="widget__big" style={{ color: pr?.color }}>
        {pr?.icon} {pr?.name}
      </div>
      <div className="small">
        {new Date(next.start).toLocaleDateString(undefined, { weekday: 'short' })} {formatTime(new Date(next.start))}–{formatTime(new Date(next.end))}
      </div>
      <div className="mini-list">
        {blocks.map((t) => (
          <MiniTask key={t!.id} t={t!} />
        ))}
        {!blocks.length && <div className="dim small">Nothing planned in it yet.</div>}
      </div>
      <button className="btn btn--sm" onClick={() => pr && openPlanner({ projectId: pr.id })}>
        Open project →
      </button>
    </div>
  )
}

function CallBack(_: WidgetProps) {
  usePlanner()
  const list = callBackTasks()
  return (
    <div className="widget widget--list">
      <div className="mini-head">
        <b>{list.length}</b> to call back
      </div>
      <div className="mini-list">
        {list.slice(0, 12).map((t) => (
          <MiniTask key={t.id} t={t} />
        ))}
        {list.length === 0 && <div className="dim small">No call-backs.</div>}
      </div>
    </div>
  )
}

export const todayTasksWidget = defineWidget({
  type: 'planner-today',
  name: "Today's Tasks",
  description: 'Planner tasks due or overdue today, tick them off here.',
  icon: '☀️',
  defaultConfig: {},
  component: TodayTasks,
})

export const weekHoursWidget = defineWidget({
  type: 'planner-week-hours',
  name: 'This Week Hours',
  description: 'Estimated hours this week against your project work sessions.',
  icon: '⏱',
  defaultConfig: {},
  component: WeekHours,
})

export const nextSessionWidget = defineWidget({
  type: 'planner-next-session',
  name: 'Next Work Session',
  description: 'The next routine work session and what is planned in it.',
  icon: '🗓',
  defaultConfig: {},
  component: NextSession,
})

export const callBackWidget = defineWidget({
  type: 'planner-call-back',
  name: 'Call Back',
  description: 'People to follow up with, from the planner.',
  icon: '📞',
  defaultConfig: {},
  component: CallBack,
})
