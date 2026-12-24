import { useState } from 'react'
import { usePlanner, store } from '../store'
import { addDays, atMinutes, formatHours, startOfWeek, timeToMinutes } from '../dates'
import { sessionText } from '../cadence'
import { useNav } from '../ui'
import { SlotDialog, type SlotDraft } from './SlotDialog'
import type { RoutineSession } from '../types'

const DAYS = [1, 2, 3, 4, 5, 6, 0]
const HOUR = 3_600_000
const t = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

/** Work sessions and this week's booked time for a project (and its sub-projects). */
export function projectSchedule(ids: string[]) {
  const set = new Set(ids)
  const sessions = store.list('routineSessions').filter((s) => s.projectId && set.has(s.projectId))
  const weeklyH = sessions.reduce((sum, s) => sum + (s.minutes / 60) * s.weekdays.length, 0)
  const tasks = new Map(store.list('tasks').filter((x) => set.has(x.projectId)).map((x) => [x.id, x]))
  const now = Date.now()
  const week0 = startOfWeek(new Date())
  const week1 = addDays(week0, 7)
  const blocks = store
    .list('blocks')
    .filter((b) => tasks.has(b.taskId))
    .map((b) => ({ b, start: new Date(b.start), end: new Date(b.end), task: tasks.get(b.taskId)! }))
  const thisWeek = blocks.filter((x) => x.start >= week0 && x.start < week1)
  const bookedH = thisWeek.reduce((s, x) => s + (x.end.getTime() - x.start.getTime()) / HOUR, 0)
  const upcoming = blocks.filter((x) => x.end.getTime() > now).sort((a, b) => a.start.getTime() - b.start.getTime())
  // The next time a session starts.
  let next: { session: RoutineSession; at: Date } | null = null
  for (let d = 0; d < 8 && !next; d++) {
    const day = addDays(new Date(new Date().setHours(0, 0, 0, 0)), d)
    const hits = sessions
      .filter((s) => s.weekdays.includes(day.getDay()))
      .map((s) => ({ session: s, at: atMinutes(day, timeToMinutes(s.startTime)) }))
      .filter((x) => x.at.getTime() + x.session.minutes * 60_000 > now)
      .sort((a, b) => a.at.getTime() - b.at.getTime())
    if (hits[0]) next = hits[0]
  }
  return { sessions, weeklyH, thisWeek, bookedH, upcoming, next, week0 }
}

const dayLabel = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })

/** One-line summary for the folded header. */
export function ScheduleSummary({ ids, onOpen }: { ids: string[]; onOpen?: () => void }) {
  usePlanner()
  const s = projectSchedule(ids)
  const routineBlocks = s.upcoming.filter((x) => x.task.routineId).length
  return (
    <button className="hsum__cell hsum__cell--full psched-sum" onClick={onOpen} title="Show the project schedule">
      <span className="hsum__label">📆 Schedule</span>
      <span className="psched-sum__line">
        <b>{s.sessions.length}</b> work session{s.sessions.length === 1 ? '' : 's'} · <b>{formatHours(s.weeklyH)}</b>/week
        <span className="dim"> · </span>
        <b>{formatHours(s.bookedH)}</b> booked this week
        {routineBlocks > 0 && (
          <>
            <span className="dim"> · </span>🔁 {routineBlocks} routine session{routineBlocks === 1 ? '' : 's'} ahead
          </>
        )}
        <span className="dim"> · </span>
        {s.next ? (
          <>
            next: <b>{s.next.at.toLocaleDateString(undefined, { weekday: 'short' })} {t(s.next.at)}</b> {s.next.session.label}
          </>
        ) : (
          <span className="dim">no sessions set</span>
        )}
      </span>
      <span className="psched-sum__days" aria-hidden>
        {DAYS.map((d) => {
          const h = s.sessions.filter((x) => x.weekdays.includes(d)).reduce((sum, x) => sum + x.minutes / 60, 0)
          return (
            <span key={d} className={`psched-sum__day ${h ? 'is-on' : ''}`} title={`${formatHours(h)}`}>
              {new Date(2024, 0, 7 + d).toLocaleDateString(undefined, { weekday: 'narrow' })}
            </span>
          )
        })}
      </span>
    </button>
  )
}

/** The expanded schedule: a week of work sessions and booked work, and what's coming up. */
export function ProjectScheduleCard({ ids, projectId }: { ids: string[]; projectId: string }) {
  const p = usePlanner()
  const nav = useNav()
  const s = projectSchedule(ids)
  const [slot, setSlot] = useState<SlotDraft | null>(null)
  const [open, setOpen] = useState(() => localStorage.getItem('nexus.planner.pschedOpen') !== '0')
  const toggle = () => {
    localStorage.setItem('nexus.planner.pschedOpen', open ? '0' : '1')
    setOpen(!open)
  }
  const owner = (x: RoutineSession) => (x.workstreamId ? p.get('workstreams', x.workstreamId)?.name : ids.length > 1 ? p.get('projects', x.projectId!)?.name : null)
  return (
    <div className="psched">
      <div className="psched__head">
        <button className="linkbtn" onClick={toggle} aria-expanded={open}>
          <b>📆 Project schedule</b> <span className="dim">{open ? '▾' : '▸'}</span>
        </button>
        <span className="small dim">
          {s.sessions.length} session{s.sessions.length === 1 ? '' : 's'} · {formatHours(s.weeklyH)}/week planned · {formatHours(s.bookedH)} booked this week
        </span>
        <span className="grow" />
        <button className="btn btn--sm" onClick={() => setSlot({ weekday: 1, startMin: 9 * 60, endMin: 11 * 60, target: `p:${projectId}` })}>
          ＋ Work session
        </button>
      </div>
      {open && (
        <>
          <div className="psched__week">
            {DAYS.map((d, i) => {
              const date = addDays(s.week0, i)
              const isToday = date.toDateString() === new Date().toDateString()
              const sess = s.sessions.filter((x) => x.weekdays.includes(d)).sort((a, b) => a.startTime.localeCompare(b.startTime))
              const booked = s.thisWeek.filter((x) => x.start.toDateString() === date.toDateString())
              return (
                <div key={d} className={`psched__day ${isToday ? 'is-today' : ''} ${!store.settings.workDays.includes(d) ? 'is-off' : ''}`}>
                  <div className="psched__dname">{dayLabel(date)}</div>
                  {sess.map((x) => {
                    const st = atMinutes(date, timeToMinutes(x.startTime))
                    return (
                      <button
                        key={x.id}
                        className="psched__sess"
                        title={`${sessionText(x)}: click to edit`}
                        onClick={() => setSlot({ sessionId: x.id, weekday: d, startMin: timeToMinutes(x.startTime), endMin: timeToMinutes(x.startTime) + x.minutes })}
                      >
                        <b>{t(st)}</b> {x.label || 'Work session'}
                        {owner(x) && <span className="dim"> · {owner(x)}</span>}
                      </button>
                    )
                  })}
                  {booked.map((x) => (
                    <button key={x.b.id} className={`psched__block ${x.b.gcalEventId ? 'is-confirmed' : ''}`} onClick={() => nav.openTask(x.task.id)} title={`${t(x.start)}–${t(x.end)} ${x.task.title}`}>
                      {x.task.routineId ? '🔁 ' : ''}
                      {t(x.start)} {x.task.title}
                    </button>
                  ))}
                  {!sess.length && !booked.length && <div className="psched__empty">·</div>}
                </div>
              )
            })}
          </div>
          {s.upcoming.length > 0 && (
            <div className="psched__next">
              <span className="small dim">Coming up</span>
              {s.upcoming.slice(0, 5).map((x) => (
                <button key={x.b.id} className="chip-btn small" onClick={() => nav.openTask(x.task.id)}>
                  {x.task.routineId ? '🔁' : '🟨'} {dayLabel(x.start)} {t(x.start)} · {x.task.title}
                </button>
              ))}
            </div>
          )}
          {!s.sessions.length && <p className="small dim">No work sessions yet. Add one (e.g. Mon–Fri 9–11) and routines and Plan my week will use it.</p>}
        </>
      )}
      {slot && <SlotDialog draft={slot} onClose={() => setSlot(null)} />}
    </div>
  )
}
