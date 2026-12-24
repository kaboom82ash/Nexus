import { store, newId } from './store'
import { addDays, atMinutes, periodKey, periodStart, startOfDay, stepPeriod, timeToMinutes, ymd } from './dates'
import { busyOn, suggestSlots } from './slots'
import { sessionIntervals, subtract } from './scheduler'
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

/** The work sessions a routine can use: the chosen one, else the workstream's, else the project's. */
export function sessionsFor(task: Pick<Task, 'projectId' | 'workstreamId'>, sch?: Pick<CadenceSchedule, 'sessionId'> | null) {
  const all = store.list('routineSessions').filter((x) => x.projectId === task.projectId)
  if (sch?.sessionId) return all.filter((x) => x.id === sch.sessionId)
  const ws = all.filter((x) => x.workstreamId === task.workstreamId)
  return ws.length ? ws : all.filter((x) => !x.workstreamId).length ? all.filter((x) => !x.workstreamId) : all
}

export function sessionText(x: { label: string; weekdays: number[]; startTime: string; minutes: number }) {
  const days = [1, 2, 3, 4, 5, 6, 0].filter((d) => x.weekdays.includes(d)).map((d) => new Date(2024, 0, 7 + d).toLocaleDateString(undefined, { weekday: 'short' }))
  const st = atMinutes(new Date(), timeToMinutes(x.startTime))
  const en = new Date(st.getTime() + x.minutes * 60_000)
  const t = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return `${x.label || 'Work session'} · ${days.join(' ') || 'no days'} ${t(st)}–${t(en)}`
}

export function describeSchedule(cadence: Cadence, sch: CadenceSchedule): string {
  if (sch.mode === 'session' || sch.mode === 'next') {
    const unit = { daily: 'work day', weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year' }[cadence]
    if (sch.mode === 'next') return `the next open time slot each ${unit}`
    const s = sch.sessionId ? store.get('routineSessions', sch.sessionId) : undefined
    return `${cadence === 'daily' ? 'each work day' : `once a ${unit}`} in ${s ? `the “${s.label || 'work session'}” session` : 'the project’s work sessions'}`
  }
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
    for (const r of planOccurrences(open, cadence, sch, new Date(), anchor, true)) {
      if (r.moved) moved++
      starts.push(r.start)
    }
    // The open copy is due on its first session.
    if (starts.length) store.patch('tasks', open.id, { dueDate: ymd(starts[0]) })
    return { booked: starts.length, moved, first: starts[0] ?? null }
  })
}

export interface PlannedOccurrence {
  start: Date
  end: Date
  moved: boolean
  /** Why it went where it did: 'fixed', 'session', 'next', or 'none' (nothing open that period). */
  how: 'fixed' | 'session' | 'next' | 'none'
}

/** Period starts from `from` for the next `count` periods (work days only for daily). */
function periodsFrom(cadence: Cadence, count: number, from: Date): Date[] {
  const out: Date[] = []
  let p = periodStart(cadence, from)
  for (let g = 0; out.length < count && g < count * 3 + 14; g++) {
    if (cadence !== 'daily' || isWorkDay(p)) out.push(p)
    p = cadence === 'daily' ? addDays(p, 1) : periodStart(cadence, stepPeriod(cadence, p))
  }
  return out
}

function periodEnd(cadence: Cadence, start: Date): Date {
  return cadence === 'daily' ? addDays(start, 1) : periodStart(cadence, stepPeriod(cadence, start))
}

/** First open piece (whole task, else the longest usable) inside one of the sessions over [from, to). */
function inSessions(task: Task, sessions: ReturnType<typeof sessionsFor>, from: Date, to: Date, extraBusy: { start: number; end: number }[]): { start: number; end: number } | null {
  const need = Math.max(0.25, task.estimateHours || 0.5) * 3_600_000
  const floor = Math.ceil(Date.now() / (15 * 60_000)) * 15 * 60_000
  let best: { start: number; end: number } | null = null
  for (let d = startOfDay(from); d < to; d = addDays(d, 1)) {
    const ivs = sessionIntervals(sessions, d, 1).map((x) => ({ start: Math.max(x.start, floor, from.getTime()), end: x.end })).filter((x) => x.end > x.start)
    const busy = [...busyOn(d, task.id), ...extraBusy]
    for (const gap of subtract(ivs, busy)) {
      const len = gap.end - gap.start
      if (len >= need) return { start: gap.start, end: gap.start + need }
      if (len >= 15 * 60_000 && (!best || len > best.end - best.start)) best = gap
    }
    if (best) return best
  }
  return best
}

/**
 * Where the next `sch.count` occurrences go, one per period, by the schedule's
 * mode. With `book`, each is saved as a pinned work block as it is found.
 * `skipPeriods` are period keys that already have a session.
 */
export function planOccurrences(task: Task, cadence: Cadence, sch: CadenceSchedule, from: Date, anchor: Date, book: boolean, skipPeriods?: Set<string>, minKey?: string | null): PlannedOccurrence[] {
  const count = Math.max(1, Math.min(24, sch.count))
  const mode = sch.mode ?? 'fixed'
  const out: PlannedOccurrence[] = []
  const lenMs = Math.max(0.25, task.estimateHours || 0.5) * 3_600_000
  const held: { start: number; end: number }[] = []
  const place = (start: number, end: number, how: PlannedOccurrence['how'], moved: boolean) => {
    if (book) store.put('blocks', { id: newId(), updatedAt: new Date().toISOString(), taskId: task.id, start: new Date(start).toISOString(), end: new Date(end).toISOString(), pinned: true })
    else held.push({ start, end })
    out.push({ start: new Date(start), end: new Date(end), moved, how })
  }
  if (mode === 'fixed') {
    for (const at of cadenceDates(cadence, sch, count + (skipPeriods?.size ?? 0), from, anchor)) {
      const key = periodKey(cadence, at)
      if (skipPeriods?.has(key) || (minKey && key < minKey)) continue
      if (out.length >= count) break
      if (book) {
        const r = bookOne(task, at)
        out.push({ start: r.start, end: new Date(r.start.getTime() + lenMs), moved: r.moved, how: 'fixed' })
      } else out.push({ start: at, end: new Date(at.getTime() + lenMs), moved: false, how: 'fixed' })
    }
    return out
  }
  const sessions = mode === 'session' ? sessionsFor(task, sch) : []
  for (const p of periodsFrom(cadence, count + (skipPeriods?.size ?? 0) + 2, from)) {
    if (out.length >= count) break
    const key = periodKey(cadence, p)
    if (skipPeriods?.has(key) || (minKey && key < minKey)) continue
    const end = periodEnd(cadence, p)
    if (end.getTime() <= Date.now()) continue
    const start = new Date(Math.max(p.getTime(), from.getTime()))
    if (mode === 'session' && sessions.length) {
      const got = inSessions(task, sessions, start, end, held)
      if (got) {
        place(got.start, got.end, 'session', false)
        continue
      }
    }
    const days = Math.max(1, Math.round((end.getTime() - startOfDay(start).getTime()) / 86_400_000))
    const s = suggestSlots({ projectId: task.projectId, workstreamId: task.workstreamId, hours: task.estimateHours, taskId: task.id, from: start, days, perKind: 1 })
    const alt = [s.planned[0], s.free[0]].filter(Boolean).sort((a, b) => a!.start - b!.start)[0]
    const free = alt && alt.start < end.getTime() && !held.some((h) => h.start < alt.end && h.end > alt.start) ? alt : null
    if (free) place(free.start, free.end, 'next', mode === 'session')
    else out.push({ start, end: start, moved: false, how: 'none' })
  }
  return out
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
  const want = Math.max(0, Math.max(1, Math.min(24, sch.count)) - have.size)
  if (want) planOccurrences(task, routine.cadence, { ...sch, count: want }, from, anchor, true, have, dueKey)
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
