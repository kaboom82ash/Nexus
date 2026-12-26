import { useState } from 'react'
import { createPortal } from 'react-dom'
import { newId, store, usePlanner } from '../store'
import { compareUrgency, openPrereqs, runningTimers, stopTimer, timerHours, toggleDone } from '../actions'
import { addDays, atMinutes, formatHours, periodKey, timeToMinutes, todayStr, ymd } from '../dates'
import { checkFor, completeOccurrence, isDone, openOccurrences, toggleRoutineNow } from '../routines'
import { plotOnDay } from '../scheduleOps'
import { useNav } from '../ui'
import { Modal } from '../../components/Modal'
import { TimerButton, confirmHours, elapsedText } from './Timer'
import type { RoutineCheck, RoutineItem, Task } from '../types'

/**
 * Start of day and end of day. Both are daily personal routines, so they get
 * rings and a history like any other routine.
 * Morning: pick about three tasks for today (suggested from what is due,
 * urgent and in progress, sized to the work time left), see the routines due,
 * and book the picks into today's free time.
 * Evening: stop running timers, add hours for work not timed, move unfinished
 * picks to the next work day, and write one line about the day.
 * Today's picks are kept on the day's start-of-day record (entries.focus).
 */

export const DAY_START = 'Start of day'
export const DAY_END = 'End of day'
type DayKind = 'start' | 'end'

const isDayRoutine = (r: RoutineItem) => !r.projectId && (r.title === DAY_START || r.title === DAY_END)

/** The start- or end-of-day routine, made the first time it is needed. */
export function dayRoutine(kind: DayKind, create = false): RoutineItem | undefined {
  const title = kind === 'start' ? DAY_START : DAY_END
  const found = store.list('routineItems').find((r) => !r.projectId && r.title === title)
  if (found || !create) return found
  const personal = store.list('routineItems').filter((r) => !r.projectId)
  return store.put('routineItems', {
    id: newId(),
    updatedAt: new Date().toISOString(),
    projectId: null,
    cadence: 'daily',
    section: 'planning',
    title,
    startDate: todayStr(),
    sortOrder: kind === 'start' ? -2 : personal.length,
  })
}

function todayCheck(kind: DayKind): RoutineCheck | undefined {
  const r = dayRoutine(kind)
  return r ? checkFor(r.id, periodKey('daily')) : undefined
}

/** Today's picked tasks, in the order they were picked. */
export function todaysFocus(): string[] {
  const f = todayCheck('start')?.entries?.focus
  return f ? Object.keys(f).filter((id) => f[id]) : []
}

function nextWorkDay(from = new Date()): Date {
  const days = store.settings.workDays
  let d = addDays(from, 1)
  for (let i = 0; i < 7 && days.length && !days.includes(d.getDay()); i++) d = addDays(d, 1)
  return d
}

/** Work time left today and how much of it is already booked. */
function timeLeftToday() {
  const s = store.settings
  const now = new Date()
  const start = Math.max(Date.now(), atMinutes(now, timeToMinutes(s.workStart)).getTime())
  const end = atMinutes(now, timeToMinutes(s.workEnd)).getTime()
  const left = Math.max(0, (end - start) / 3_600_000)
  const booked = store
    .list('blocks')
    .filter((b) => Date.parse(b.end) > start && Date.parse(b.start) < end)
    .reduce((h, b) => h + (Math.min(end, Date.parse(b.end)) - Math.max(start, Date.parse(b.start))) / 3_600_000, 0)
  return { left, booked: Math.max(0, booked), free: Math.max(0, left - booked) }
}

/** Open tasks in the order worth doing today: in progress, overdue, due today, high priority this week… */
export function suggestForToday(): Task[] {
  const today = todayStr()
  const soon = ymd(addDays(new Date(), 3))
  const active = new Set(store.list('projects').filter((p) => p.status === 'active').map((p) => p.id))
  const rank = (t: Task) => {
    if (t.status === 'doing') return 0
    if (t.dueDate && t.dueDate < today) return 1
    if (t.dueDate === today) return 2
    if (t.thisWeek && t.priority === 'high') return 3
    if (t.priority === 'high') return 4
    if (t.thisWeek) return 5
    if (t.dueDate && t.dueDate <= soon) return 6
    return 7
  }
  return store
    .list('tasks')
    .filter((t) => t.status !== 'done' && active.has(t.projectId) && openPrereqs(t).length === 0)
    .sort((a, b) => rank(a) - rank(b) || compareUrgency(a, b))
}

/** Routines with this period still open (start/end of day left out). */
function routinesDue(): { item: RoutineItem; missed: number }[] {
  return store
    .list('routineItems')
    .filter((r) => !isDayRoutine(r))
    .map((item) => {
      const open = openOccurrences(item)
      return { item, current: open.some((o) => o.current), missed: open.filter((o) => !o.current).length }
    })
    .filter((x) => x.current || x.missed)
    .sort((a, b) => b.missed - a.missed || a.item.title.localeCompare(b.item.title))
}

const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString()

function TaskLine({ t }: { t: Task }) {
  const p = usePlanner()
  const pr = p.get('projects', t.projectId)
  const ws = p.get('workstreams', t.workstreamId)
  return (
    <span className="dayf__task">
      <span className="dayf__dot" style={{ background: pr?.color ?? '#6366f1' }} aria-hidden />
      <span className="dayf__title">{t.title}</span>
      <span className="dim small">
        {[pr?.name, ws?.name].filter(Boolean).join(' › ')}
        {t.estimateHours ? ` · ${formatHours(t.estimateHours)}` : ''}
        {t.dueDate ? ` · due ${t.dueDate === todayStr() ? 'today' : t.dueDate}` : ''}
        {t.status === 'doing' ? ' · in progress' : ''}
      </span>
    </span>
  )
}

function StartOfDay({ onClose }: { onClose: () => void }) {
  usePlanner()
  const time = timeLeftToday()
  const suggested = suggestForToday()
  const existing = todaysFocus()
  const [picks, setPicks] = useState<string[]>(() => {
    if (existing.length) return existing
    const out: string[] = []
    let h = 0
    for (const t of suggested) {
      if (out.length >= 3) break
      if (out.length && time.free > 0 && h + t.estimateHours > time.free) continue
      out.push(t.id)
      h += t.estimateHours
    }
    return out
  })
  const [more, setMore] = useState(false)
  const [note, setNote] = useState(() => todayCheck('start')?.notes ?? '')
  const [book, setBook] = useState(true)
  const [msg, setMsg] = useState<string | null>(null)
  const due = routinesDue()
  const list = more ? suggested.slice(0, 25) : suggested.slice(0, 8)
  for (const id of picks) if (!list.some((t) => t.id === id)) {
    const t = store.get('tasks', id)
    if (t) list.unshift(t)
  }
  const pickedHours = picks.reduce((h, id) => h + (store.get('tasks', id)?.estimateHours ?? 0), 0)
  const toggle = (id: string) => setPicks((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  const save = () => {
    const r = dayRoutine('start', true)!
    let out = ''
    store.transact('Planned the day', () => {
      completeOccurrence(r, periodKey('daily'), { hours: null, notes: note.trim() || null, entries: { focus: Object.fromEntries(picks.map((id) => [id, true])) } })
      if (book && picks.length) {
        const res = plotOnDay(picks, new Date(), { spill: false, move: false })
        const placed = res.placed.reduce((h, b) => h + (b.end - b.start) / 3_600_000, 0)
        const short = [...res.leftover.values()].reduce((a, b) => a + b, 0)
        out = placed ? `Booked ${formatHours(placed)} today.` : ''
        if (short > 0.01) out += ` ${formatHours(short)} didn’t fit in today’s free time.`
      }
    })
    if (out.trim()) setMsg(out.trim())
    else onClose()
  }

  return (
    <div className="dayf">
      <h2 className="dayf__h">☀️ <span className="htext">Start of day</span></h2>
      <p className="dim small">
        {new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} · about <b>{formatHours(time.free)}</b> free of {formatHours(time.left)} work time left
        {time.booked > 0.01 ? ` (${formatHours(time.booked)} already booked)` : ''}
      </p>
      <div className="panel-sub">Pick what today is for · {picks.length} picked{pickedHours ? ` · ${formatHours(pickedHours)}` : ''}</div>
      {list.length === 0 ? (
        <p className="dim small">No open tasks. Enjoy the day, or add one first.</p>
      ) : (
        <ul className="dayf__list">
          {list.map((t) => (
            <li key={t.id}>
              <label className={`dayf__pick ${picks.includes(t.id) ? 'is-on' : ''}`}>
                <input type="checkbox" checked={picks.includes(t.id)} onChange={() => toggle(t.id)} aria-label={`Pick ${t.title} for today`} />
                <TaskLine t={t} />
              </label>
            </li>
          ))}
        </ul>
      )}
      {suggested.length > 8 && (
        <button className="linkbtn small" onClick={() => setMore(!more)}>
          {more ? 'Fewer' : `More suggestions (${Math.min(25, suggested.length) - 8})`}
        </button>
      )}
      {due.length > 0 && (
        <>
          <div className="panel-sub">🔁 Routines due · {due.length}</div>
          <ul className="dayf__list">
            {due.map(({ item, missed }) => {
              const pr = item.projectId ? store.get('projects', item.projectId) : undefined
              return (
                <li key={item.id} className="dayf__routine">
                  <button className="chip chip--btn" onClick={() => toggleRoutineNow(item)} title="Tick this period done">
                    ✓
                  </button>
                  <span className="dayf__title">{item.title}</span>
                  <span className="dim small">
                    {pr ? pr.name : 'Personal'} · {item.cadence}
                    {missed ? ` · ${missed} missed` : ''}
                  </span>
                </li>
              )
            })}
          </ul>
        </>
      )}
      <label className="dayf__note">
        <span className="small dim">Main goal today (optional)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Send the proposal" />
      </label>
      <label className="small row">
        <input type="checkbox" checked={book} onChange={(e) => setBook(e.target.checked)} /> Book the picks into today’s free time
      </label>
      {msg && <p className="dayf__msg">{msg}</p>}
      <div className="row dayf__actions">
        <button className="btn btn--ghost" onClick={onClose}>
          {msg ? 'Close' : 'Cancel'}
        </button>
        {!msg && (
          <button className="btn btn--primary" onClick={save}>
            ☀️ Start the day
          </button>
        )}
      </div>
    </div>
  )
}

function EndOfDay({ onClose }: { onClose: () => void }) {
  const p = usePlanner()
  const today = todayStr()
  const focus = todaysFocus()
  const timers = runningTimers()
  const acts = p.list('activity').filter((a) => isToday(a.at))
  const loggedFor = (id: string) => acts.filter((a) => a.kind === 'work' && a.taskId === id).reduce((h, a) => h + (a.hours ?? 0), 0)
  const touched = new Set<string>([...focus, ...timers.map((t) => t.id), ...acts.filter((a) => a.taskId).map((a) => a.taskId!)])
  const tasks = [...touched].map((id) => p.get('tasks', id)).filter((t): t is Task => !!t)
  const leftovers = focus.map((id) => p.get('tasks', id)).filter((t): t is Task => !!t && t.status !== 'done')
  const [extra, setExtra] = useState<Record<string, string>>({})
  const [move, setMove] = useState<Record<string, boolean>>(() => Object.fromEntries(leftovers.map((t) => [t.id, true])))
  const [note, setNote] = useState(() => todayCheck('end')?.notes ?? '')
  const next = nextWorkDay()
  const doneToday = p.list('tasks').filter((t) => t.status === 'done' && t.completedAt && isToday(t.completedAt)).length
  const routinesToday = p.list('routineChecks').filter((c) => isDone(c) && c.completedAt && isToday(c.completedAt)).filter((c) => {
    const r = p.get('routineItems', c.itemId)
    return r && !isDayRoutine(r)
  }).length
  const hoursToday = acts.filter((a) => a.kind === 'work').reduce((h, a) => h + (a.hours ?? 0), 0)

  const finish = () => {
    // Long timers ask first; cancelling one keeps the dialog open.
    const timerHoursById = new Map<string, number | null>()
    for (const t of timers) {
      const h = confirmHours(t)
      if (h === undefined) return
      timerHoursById.set(t.id, h)
    }
    const r = dayRoutine('end', true)!
    store.transact('Wrapped up the day', () => {
      for (const t of timers) stopTimer(t, timerHoursById.get(t.id))
      for (const t of tasks) {
        const h = Number((extra[t.id] ?? '').replace(',', '.'))
        if (!Number.isFinite(h) || h <= 0) continue
        store.put('activity', {
          id: newId(),
          updatedAt: new Date().toISOString(),
          projectId: t.projectId,
          taskId: t.id,
          workstreamId: t.workstreamId,
          kind: 'work',
          hours: Math.round(h * 100) / 100,
          text: `Worked on “${t.title}”`,
          at: new Date().toISOString(),
        })
        store.patch('tasks', t.id, { lastWorkedAt: new Date().toISOString() })
      }
      for (const t of leftovers) {
        if (!move[t.id]) continue
        if (!t.dueDate || t.dueDate <= today) store.patch('tasks', t.id, { dueDate: ymd(next) })
      }
      completeOccurrence(r, periodKey('daily'), { hours: null, notes: note.trim() || null })
    })
    onClose()
  }

  return (
    <div className="dayf">
      <h2 className="dayf__h">🌙 <span className="htext">End of day</span></h2>
      <div className="dayf__stats">
        <span>
          <b>{formatHours(hoursToday)}</b> logged
        </span>
        <span>
          <b>{doneToday}</b> {doneToday === 1 ? 'task' : 'tasks'} done
        </span>
        <span>
          <b>{routinesToday}</b> {routinesToday === 1 ? 'routine' : 'routines'} done
        </span>
      </div>
      {timers.length > 0 && (
        <>
          <div className="panel-sub">⏱ Running timers: stopped and logged when you finish</div>
          <ul className="dayf__list">
            {timers.map((t) => (
              <li key={t.id} className="dayf__row">
                <TaskLine t={t} />
                <b>{elapsedText(timerHours(t))}</b>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="panel-sub">What you worked on today</div>
      {tasks.length === 0 ? (
        <p className="dim small">Nothing recorded today. Add hours below a task, or log work on a workstream page.</p>
      ) : (
        <ul className="dayf__list">
          {tasks.map((t) => (
            <li key={t.id} className="dayf__row">
              <button className={`tcheck ${t.status === 'done' ? 'is-on' : ''}`} aria-label={t.status === 'done' ? 'Mark not done' : `Mark ${t.title} done`} onClick={() => toggleDone(t)}>
                {t.status === 'done' ? '✓' : ''}
              </button>
              <TaskLine t={t} />
              <span className="dim small">{loggedFor(t.id) ? `${formatHours(loggedFor(t.id))} logged` : 'no time logged'}</span>
              <input
                className="dayf__hours"
                inputMode="decimal"
                placeholder="+ h"
                aria-label={`Hours to add for ${t.title}`}
                value={extra[t.id] ?? ''}
                onChange={(e) => setExtra({ ...extra, [t.id]: e.target.value })}
              />
            </li>
          ))}
        </ul>
      )}
      {leftovers.length > 0 && (
        <>
          <div className="panel-sub">Not finished from today’s picks</div>
          <ul className="dayf__list">
            {leftovers.map((t) => (
              <li key={t.id}>
                <label className="dayf__pick">
                  <input type="checkbox" checked={!!move[t.id]} onChange={(e) => setMove({ ...move, [t.id]: e.target.checked })} />
                  <TaskLine t={t} />
                  <span className="small">→ {next.toLocaleDateString(undefined, { weekday: 'short' })}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      <label className="dayf__note">
        <span className="small dim">One line about today (optional)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What moved, what got in the way" />
      </label>
      <div className="row dayf__actions">
        <button className="btn btn--ghost" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn--primary" onClick={finish}>
          🌙 Finish the day
        </button>
      </div>
    </div>
  )
}

/** Home card: start/end of day buttons, today's picks with start and done. */
export function DayCard() {
  const p = usePlanner()
  const nav = useNav()
  const [open, setOpen] = useState<DayKind | null>(null)
  const start = todayCheck('start')
  const end = todayCheck('end')
  const started = !!start && isDone(start)
  const ended = !!end && isDone(end)
  const hour = new Date().getHours()
  const focus = todaysFocus().map((id) => p.get('tasks', id)).filter((t): t is Task => !!t)
  const doneCount = focus.filter((t) => t.status === 'done').length
  const when = (c?: RoutineCheck) => (c?.completedAt ? new Date(c.completedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '')

  return (
    <section className="daycard" aria-label="Today">
      <div className="daycard__head">
        <span className="daycard__title">
          📅 Today <span className="dim small">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}</span>
        </span>
        <span className="row">
          <button className={`btn btn--sm ${!started && hour < 14 ? 'btn--primary' : ''} ${started ? 'is-done' : ''}`} onClick={() => setOpen('start')}>
            {started ? `☀️ ✓ Planned ${when(start)}` : '☀️ Start of day'}
          </button>
          <button className={`btn btn--sm ${!ended && hour >= 15 ? 'btn--primary' : ''} ${ended ? 'is-done' : ''}`} onClick={() => setOpen('end')}>
            {ended ? `🌙 ✓ Wrapped up ${when(end)}` : '🌙 End of day'}
          </button>
        </span>
      </div>
      {start?.notes && <p className="daycard__goal small">🎯 {start.notes}</p>}
      {focus.length > 0 ? (
        <>
          <div className="daycard__bar" aria-label={`${doneCount} of ${focus.length} picks done`}>
            <span style={{ width: `${(100 * doneCount) / focus.length}%` }} />
          </div>
          <ul className="daycard__list">
            {focus.map((t) => (
              <li key={t.id} className={t.status === 'done' ? 'is-done' : ''}>
                <button className={`tcheck ${t.status === 'done' ? 'is-on' : ''}`} aria-label={t.status === 'done' ? 'Mark not done' : `Mark ${t.title} done`} onClick={() => toggleDone(t)}>
                  {t.status === 'done' ? '✓' : ''}
                </button>
                <button className="daycard__task" onClick={() => nav.openTask(t.id)}>
                  <TaskLine t={t} />
                </button>
                {t.status !== 'done' && <TimerButton task={t} />}
              </li>
            ))}
          </ul>
        </>
      ) : (
        !started && <p className="dim small">Pick about three tasks for today and see which routines are due.</p>
      )}
      {open &&
        createPortal(
          <Modal onClose={() => setOpen(null)}>{open === 'start' ? <StartOfDay onClose={() => setOpen(null)} /> : <EndOfDay onClose={() => setOpen(null)} />}</Modal>,
          document.body,
        )}
    </section>
  )
}
