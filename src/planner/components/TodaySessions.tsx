import { useEffect, useState } from 'react'
import { newId, store, usePlanner } from '../store'
import { logActivity } from '../actions'
import { atMinutes, formatHours, formatTime, startOfDay, startOfWeek, timeToMinutes } from '../dates'
import { cachedWeekEvents, unscheduledHours, weekEvents } from '../scheduleOps'
import { suggestForToday } from './DayFlow'
import { ProjectDot, useNav } from '../ui'
import type { CalEvent } from '../google'
import type { Task } from '../types'

/** How long a suggested session is, and how much of the day to fill. */
const SESSION_MIN = 120
const DAY_TARGET_MIN = 8 * 60
/** Shortest leftover gap still worth a session. */
const MIN_SESSION_MIN = 45
const STEP = 15 * 60_000

interface Piece {
  task: Task
  minutes: number
}
export interface SuggestedSession {
  start: number
  end: number
  pieces: Piece[]
  projectId: string | null
}

type Iv = { start: number; end: number }

/** Free time left between `from` and `to` once `busy` is cut out. */
function freeBetween(from: number, to: number, busy: Iv[]): Iv[] {
  let free: Iv[] = from < to ? [{ start: from, end: to }] : []
  for (const b of busy) {
    free = free.flatMap((f) => {
      if (b.end <= f.start || b.start >= f.end) return [f]
      const out: Iv[] = []
      if (b.start > f.start) out.push({ start: f.start, end: b.start })
      if (b.end < f.end) out.push({ start: b.end, end: f.end })
      return out
    })
  }
  return free
}

/**
 * Today's suggested work sessions: 2-hour windows in today's free work time
 * (around meetings and blocks already booked), filled with the most urgent
 * tasks, until the day holds 8 hours of planned work.
 */
export function suggestSessions(events: CalEvent[], now = new Date()): { sessions: SuggestedSession[]; bookedMin: number; outOfHours: boolean } {
  const s = store.settings
  const day = startOfDay(now)
  const dayEnd = +day + 86_400_000
  const blocks = store.list('blocks').filter((b) => +new Date(b.start) < dayEnd && +new Date(b.end) > +day)
  const bookedMin = blocks.reduce((m, b) => m + (+new Date(b.end) - +new Date(b.start)) / 60_000, 0)
  let room = DAY_TARGET_MIN - bookedMin

  const workFrom = +atMinutes(day, timeToMinutes(s.workStart || '09:00'))
  let workTo = +atMinutes(day, timeToMinutes(s.workEnd || '17:00'))
  // Long enough for the full 8 hours: stretch the working day to fit, up to 9pm.
  if ((workTo - workFrom) / 60_000 < DAY_TARGET_MIN) workTo = Math.min(+atMinutes(day, 21 * 60), workFrom + DAY_TARGET_MIN * 60_000 + 60 * 60_000)
  const from = Math.max(workFrom, Math.ceil(+now / STEP) * STEP)
  const outOfHours = from >= Math.max(workTo, +atMinutes(day, 19 * 60))

  const busy: Iv[] = [
    ...events.filter((e) => !e.allDay).map((e) => ({ start: +new Date(e.start), end: +new Date(e.end) })),
    ...blocks.map((b) => ({ start: +new Date(b.start), end: +new Date(b.end) })),
  ]
  const windows: Iv[] = []
  // Work hours first; if meetings leave less than 8 hours, carry on into the early evening (to 7pm).
  const lateTo = Math.max(workTo, +atMinutes(day, 19 * 60))
  const free = [...freeBetween(from, workTo, busy), ...freeBetween(Math.max(from, workTo), lateTo, busy)]
  for (const f of free) {
    let t = f.start
    while (room >= MIN_SESSION_MIN && f.end - t >= MIN_SESSION_MIN * 60_000) {
      const len = Math.min(SESSION_MIN, room, (f.end - t) / 60_000)
      windows.push({ start: t, end: t + len * 60_000 })
      room -= len
      t += len * 60_000
    }
  }

  // Hand out tasks: most urgent first, and within a session keep to the first task's project where possible.
  const left = new Map<string, number>()
  const pool = suggestForToday()
  for (const t of pool) left.set(t.id, Math.max(15, Math.round((unscheduledHours(t.id) || t.estimateHours || 0.5) * 60)))
  const sessions: SuggestedSession[] = []
  for (const w of windows) {
    let free = (w.end - w.start) / 60_000
    const pieces: Piece[] = []
    const take = (t: Task) => {
      const need = left.get(t.id) ?? 0
      if (need <= 0 || free < 15) return
      const m = Math.min(need, free)
      pieces.push({ task: t, minutes: m })
      left.set(t.id, need - m)
      free -= m
    }
    const first = pool.find((t) => (left.get(t.id) ?? 0) > 0)
    if (!first) break
    take(first)
    for (const t of pool) if (t.projectId === first.projectId) take(t)
    for (const t of pool) take(t)
    sessions.push({ start: w.start, end: w.end, pieces, projectId: first.projectId })
  }
  return { sessions, bookedMin, outOfHours }
}

/** Put a suggested session on the calendar: one block per task, back to back. */
export function bookSession(sess: SuggestedSession) {
  store.transact(`Booked a work session at ${formatTime(new Date(sess.start))}`, () => {
    let t = sess.start
    for (const p of sess.pieces) {
      const end = t + p.minutes * 60_000
      store.put('blocks', { id: newId(), updatedAt: new Date().toISOString(), taskId: p.task.id, start: new Date(t).toISOString(), end: new Date(end).toISOString(), pinned: true })
      logActivity(p.task.projectId, p.task.id, `Booked “${p.task.title}” for ${formatTime(new Date(t))}`)
      t = end
    }
  })
}

/** The suggestions on the Today page. */
export function TodaySessions() {
  const p = usePlanner()
  const nav = useNav()
  const weekStart = startOfWeek(new Date())
  const [events, setEvents] = useState<CalEvent[]>(() => cachedWeekEvents(weekStart))
  const [skipped, setSkipped] = useState<Set<number>>(new Set())
  useEffect(() => {
    weekEvents(weekStart, false).then(setEvents, () => {})
  }, [weekStart.getTime()]) // eslint-disable-line react-hooks/exhaustive-deps
  const { sessions: all, bookedMin, outOfHours } = suggestSessions(events)
  const sessions = all.filter((s) => !skipped.has(s.start))
  const planned = bookedMin / 60

  return (
    <div className="tsess">
      <div className="tsess__sum small">
        <b>{formatHours(Math.round(planned * 4) / 4)}</b> of 8h planned today
        {sessions.length > 0 && <> · {sessions.length} suggested session{sessions.length === 1 ? '' : 's'} below</>}
      </div>
      <div className="tsess__bar" aria-hidden>
        <span style={{ width: `${Math.min(100, (planned / 8) * 100)}%` }} />
        <span className="is-sugg" style={{ width: `${Math.min(100 - Math.min(100, (planned / 8) * 100), (sessions.reduce((m, s) => m + (s.end - s.start), 0) / 3_600_000 / 8) * 100)}%` }} />
      </div>
      {planned >= 8 && <p className="settings__hint">The day is full: 8 hours of work are booked.</p>}
      {planned < 8 && sessions.length === 0 && (
        <p className="settings__hint">
          {outOfHours ? 'Your work hours are over for today.' : all.length ? 'All suggestions skipped.' : p.list('tasks').some((t) => t.status !== 'done') ? 'No free 2-hour windows left today around your meetings.' : 'Add some tasks and sessions will be suggested here.'}
        </p>
      )}
      {sessions.map((s) => {
        const pr = s.projectId ? p.get('projects', s.projectId) : undefined
        return (
          <div key={s.start} className="tsess__card" style={pr ? { ['--pc' as string]: pr.color } : undefined}>
            <div className="tsess__head">
              <span className="tsess__time">
                {formatTime(new Date(s.start))}–{formatTime(new Date(s.end))}
              </span>
              <span className="tsess__proj">
                <ProjectDot project={pr} /> {pr?.name ?? 'Work session'}
              </span>
              <span className="dim small">{formatHours((s.end - s.start) / 3_600_000)}</span>
            </div>
            {s.pieces.map((x) => (
              <button key={x.task.id} className="tsess__task" onClick={() => nav.openTask(x.task.id)} title="Open the task">
                <span className="tsess__tname">{x.task.title}</span>
                <span className="dim small">{formatHours(x.minutes / 60)}</span>
              </button>
            ))}
            <div className="row tsess__acts">
              <button
                className="btn btn--sm btn--primary"
                onClick={() => {
                  bookSession(s)
                  nav.toast(`Booked ${formatTime(new Date(s.start))}–${formatTime(new Date(s.end))}`)
                }}
              >
                ＋ Book
              </button>
              <button className="btn btn--sm btn--ghost" onClick={() => setSkipped(new Set([...skipped, s.start]))}>
                Skip
              </button>
            </div>
          </div>
        )
      })}
      {sessions.length > 1 && (
        <button
          className="btn btn--sm"
          onClick={() => {
            store.transact(`Booked ${sessions.length} work sessions`, () => sessions.forEach(bookSession))
            nav.toast(`Booked ${sessions.length} sessions`)
          }}
        >
          ＋ Book all {sessions.length}
        </button>
      )}
    </div>
  )
}
