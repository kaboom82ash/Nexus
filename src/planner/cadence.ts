import { store, newId } from './store'
import { addDays, atMinutes, periodKey, periodStart, startOfDay, stepPeriod, timeToMinutes, ymd } from './dates'
import { busyOn, suggestSlots } from './slots'
import { setNextCopyHook, setTaskRepeat } from './actions'
import type { Cadence, CadenceSchedule, Task } from './types'

/**
 * Book a routine's sessions ahead at its cadence: every work day, a weekday
 * each week, the nth weekday of each month or quarter, or the same date each
 * year, at a set time. Sessions are pinned work blocks on the open task;
 * when that task is done they move on to its next copy.
 */

export const DEFAULT_COUNT: Record<Cadence, number> = { daily: 10, weekly: 8, monthly: 6, quarterly: 4, yearly: 2 }
export const ORDINALS: { value: number; label: string }[] = [
  { value: 1, label: 'First' },
  { value: 2, label: 'Second' },
  { value: 3, label: 'Third' },
  { value: 4, label: 'Fourth' },
  { value: -1, label: 'Last' },
]

function isWorkDay(d: Date) {
  return store.settings.workDays.includes(d.getDay())
}

/** The day within one period (the period that starts at `start`) the schedule points to. */
function dayInPeriod(cadence: Cadence, start: Date, sch: CadenceSchedule, anchor: Date): Date {
  if (cadence === 'daily') return start
  if (cadence === 'weekly') {
    const wd = sch.weekday ?? store.settings.workDays.slice().sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))[0] ?? 1
    return addDays(start, (wd + 6) % 7) // start is a Monday
  }
  if (cadence === 'yearly') {
    let d = new Date(start.getFullYear(), anchor.getMonth(), Math.min(anchor.getDate(), new Date(start.getFullYear(), anchor.getMonth() + 1, 0).getDate()))
    for (let i = 0; i < 7 && !isWorkDay(d); i++) d = addDays(d, 1)
    return d
  }
  // monthly / quarterly
  const months = cadence === 'monthly' ? 1 : 3
  const end = new Date(start.getFullYear(), start.getMonth() + months, 0) // last day of the period
  const ord = sch.ordinal ?? 1
  if (sch.weekday == null) {
    // First (or last) work day of the period.
    let d = ord === -1 ? end : start
    for (let i = 0; i < 10 && !isWorkDay(d); i++) d = addDays(d, ord === -1 ? -1 : 1)
    return d
  }
  if (ord === -1) {
    let d = end
    while (d.getDay() !== sch.weekday) d = addDays(d, -1)
    return d
  }
  let d = start
  while (d.getDay() !== sch.weekday) d = addDays(d, 1)
  return addDays(d, 7 * (ord - 1))
}

/** The next `count` dates the schedule lands on, from now on. */
export function cadenceDates(cadence: Cadence, sch: CadenceSchedule, count: number, now = new Date(), anchor = now): Date[] {
  const out: Date[] = []
  const minutes = timeToMinutes(sch.time || '09:00')
  let p = periodStart(cadence, now)
  for (let guard = 0; out.length < count && guard < count * 4 + 14; guard++) {
    const day = dayInPeriod(cadence, p, sch, anchor)
    const at = atMinutes(day, minutes)
    if (at.getTime() > now.getTime() && (cadence !== 'daily' || isWorkDay(day))) out.push(at)
    p = cadence === 'daily' ? addDays(p, 1) : periodStart(cadence, stepPeriod(cadence, p))
  }
  return out
}

export function describeSchedule(cadence: Cadence, sch: CadenceSchedule): string {
  const day = sch.weekday == null ? null : new Date(2024, 0, 7 + sch.weekday).toLocaleDateString(undefined, { weekday: 'long' })
  const t = atMinutes(new Date(), timeToMinutes(sch.time)).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const ord = ORDINALS.find((o) => o.value === (sch.ordinal ?? 1))?.label.toLowerCase() ?? 'first'
  if (cadence === 'daily') return `every work day at ${t}`
  if (cadence === 'weekly') return `every ${day ?? 'week'} at ${t}`
  if (cadence === 'yearly') return `once a year at ${t}`
  const unit = cadence === 'monthly' ? 'month' : 'quarter'
  return `the ${ord} ${day ?? 'work day'} of each ${unit} at ${t}`
}

export interface CadenceBooking {
  booked: number
  moved: number
  first: Date | null
}

/**
 * Make the task repeat at `cadence` (tracked as a routine), remember the
 * schedule on the routine and book its next sessions. When the chosen time is
 * taken, the session goes to the first free time that day.
 */
export function bookCadence(taskId: string, cadence: Cadence, sch: CadenceSchedule): CadenceBooking {
  let task = store.get('tasks', taskId)
  if (!task) return { booked: 0, moved: 0, first: null }
  return store.transact(`Booked “${task.title}” ${cadence}`, () => {
    if (task!.recurrence !== cadence) {
      setTaskRepeat(task!, cadence)
      task = store.get('tasks', taskId)!
    }
    // A finished task opened its next copy: book on that one.
    const routine = task!.routineId ? store.get('routineItems', task!.routineId) : undefined
    const open: Task = (routine?.taskId && store.get('tasks', routine.taskId)) || task!
    if (routine) store.patch('routineItems', routine.id, { schedule: sch })

    const nowMs = Date.now()
    for (const b of store.list('blocks')) if (b.taskId === open.id && new Date(b.end).getTime() > nowMs) store.remove('blocks', b.id)

    const anchor = open.dueDate ? new Date(open.dueDate + 'T12:00') : new Date()
    let moved = 0
    const starts: Date[] = []
    for (const at of cadenceDates(cadence, sch, Math.max(1, Math.min(24, sch.count)), new Date(), anchor)) {
      const r = bookOne(open, at)
      if (r.moved) moved++
      starts.push(r.start)
    }
    // The open copy is due on its first session.
    if (starts.length) store.patch('tasks', open.id, { dueDate: ymd(starts[0]) })
    return { booked: starts.length, moved, first: starts[0] ?? null }
  })
}

/** Book one session at `at`, or the first free time that day when that time is taken. */
function bookOne(task: Task, at: Date): { start: Date; moved: boolean } {
  const lenMs = Math.max(0.25, task.estimateHours || 0.5) * 3_600_000
  let start = at.getTime()
  let end = start + lenMs
  let moved = false
  if (busyOn(at, task.id).some((x) => x.start < end && x.end > start)) {
    const s = suggestSlots({ projectId: task.projectId, workstreamId: task.workstreamId, hours: task.estimateHours, taskId: task.id, from: startOfDay(at), days: 1, perKind: 1 })
    const alt = s.planned[0] ?? s.free[0]
    if (alt) {
      start = alt.start
      end = alt.end
      moved = true
    }
  }
  store.put('blocks', { id: newId(), updatedAt: new Date().toISOString(), taskId: task.id, start: new Date(start).toISOString(), end: new Date(end).toISOString(), pinned: true })
  return { start: new Date(start), moved }
}

/**
 * Keep a routine's booked sessions at its schedule's count: after an
 * occurrence is done, book the periods that came into range.
 */
export function topUpSessions(taskId: string) {
  const task = store.get('tasks', taskId)
  const routine = task?.routineId ? store.get('routineItems', task.routineId) : undefined
  const sch = routine?.schedule
  if (!task || !routine || !sch) return
  const have = new Set(upcomingSessions(task.id).map((b) => periodKey(routine.cadence, new Date(b.start))))
  const anchor = task.dueDate ? new Date(task.dueDate + 'T12:00') : new Date()
  const dueKey = task.dueDate ? periodKey(routine.cadence, new Date(task.dueDate + 'T12:00')) : null
  // Count from the period this copy is due in (earlier ones are done).
  const from = new Date(Math.max(Date.now(), task.dueDate ? periodStart(routine.cadence, anchor).getTime() - 1 : 0))
  for (const at of cadenceDates(routine.cadence, sch, Math.max(1, Math.min(24, sch.count)), from, anchor)) {
    const key = periodKey(routine.cadence, at)
    // Periods already done (up to the one this copy is due in) need no session.
    if (have.has(key) || (dueKey && key < dueKey)) continue
    bookOne(task, at)
    have.add(key)
  }
}
setNextCopyHook(topUpSessions)

/** Future sessions booked for a task, soonest first. */
export function upcomingSessions(taskId: string) {
  const nowIso = new Date().toISOString()
  return store
    .list('blocks')
    .filter((b) => b.taskId === taskId && b.end > nowIso)
    .sort((a, b) => a.start.localeCompare(b.start))
}
