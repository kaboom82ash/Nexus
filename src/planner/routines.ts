import { store, newId } from './store'
import { addDays, parseYmd, periodKey, ymd } from './dates'
import { createTask, ensureWorkstream, logActivity, taskRoutinePeriod, toggleDone } from './actions'
import type { Cadence, RoutineCheck, RoutineItem, RoutineStatus, Task } from './types'

/** How many recent periods a routine's ring covers. */
export const RING_WINDOW: Record<Cadence, number> = { daily: 7, weekly: 4, monthly: 3, quarterly: 4, yearly: 1 }
export const RING_WINDOW_LABEL: Record<Cadence, string> = { daily: 'last 7 work days', weekly: 'last 4 weeks', monthly: 'last 3 months', quarterly: 'last 4 quarters', yearly: 'this year' }
/** How far back a missed occurrence stays open before it drops off. */
const CARRY_WINDOW: Record<Cadence, number> = { daily: 14, weekly: 8, monthly: 6, quarterly: 4, yearly: 2 }

export type OccurrenceState = 'todo' | RoutineStatus

export function stepBack(d: Date, cadence: Cadence): Date {
  if (cadence === 'daily') return addDays(d, -1)
  if (cadence === 'weekly') return addDays(d, -7)
  const x = new Date(d)
  x.setDate(1)
  if (cadence === 'yearly') x.setFullYear(x.getFullYear() - 1)
  else x.setMonth(x.getMonth() - (cadence === 'quarterly' ? 3 : 1))
  return x
}

/** Older checks have no status: they were plain ticks, so they count as done. */
export const isDone = (c: RoutineCheck) => !c.status || c.status === 'done'
export const isClosed = (c: RoutineCheck) => isDone(c) || c.status === 'skipped'

export function checkFor(itemId: string, period: string): RoutineCheck | undefined {
  return store.list('routineChecks').find((c) => c.itemId === itemId && c.period === period)
}

/** Human label for a period: "Thu 17 Dec", "Week of 14 Dec", "December 2026". */
export function periodLabel(cadence: Cadence, date: Date): string {
  if (cadence === 'daily') return date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
  if (cadence === 'weekly') {
    const mon = addDays(date, -((date.getDay() + 6) % 7))
    return `Week of ${mon.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
  }
  if (cadence === 'yearly') return String(date.getFullYear())
  if (cadence === 'quarterly') return `Q${Math.floor(date.getMonth() / 3) + 1} ${date.getFullYear()}`
  return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

export interface Occurrence {
  period: string
  date: Date
  label: string
  current: boolean
  state: OccurrenceState
  check?: RoutineCheck
}

/** Periods that count for this routine, newest first (daily routines skip non-work days). */
export function recentOccurrences(item: RoutineItem, count: number, now = new Date()): Occurrence[] {
  const out: Occurrence[] = []
  const workDays = store.settings.workDays
  let d = now
  for (let guard = 0; out.length < count && guard < count * 3; guard++) {
    if (item.cadence !== 'daily' || workDays.includes(d.getDay()) || guard === 0) {
      const period = periodKey(item.cadence, d)
      const check = checkFor(item.id, period)
      out.push({ period, date: d, label: periodLabel(item.cadence, d), current: guard === 0, state: check ? (check.status ?? 'done') : 'todo', check })
    }
    d = stepBack(d, item.cadence)
  }
  return out
}

/** Earliest day a routine owes work for: its start date, else its first record. */
function startOf(item: RoutineItem): string | null {
  if (item.startDate) return item.startDate
  const first = store
    .list('routineChecks')
    .filter((c) => c.itemId === item.id && /^\d{4}-\d{2}-\d{2}$/.test(c.period))
    .map((c) => c.period)
    .sort()[0]
  return first ?? null
}

/** The first period this routine counts from, or null when unknown. */
export function startPeriod(item: RoutineItem): string | null {
  const start = startOf(item)
  return start ? periodKey(item.cadence, parseYmd(start)) : null
}

/**
 * Occurrences still to do: this period, plus earlier ones that were missed.
 * Routines don't silently reset: a missed one stays open until done or skipped.
 */
export function openOccurrences(item: RoutineItem, now = new Date()): Occurrence[] {
  const start = startOf(item)
  const startPeriod = start ? periodKey(item.cadence, parseYmd(start)) : null
  return recentOccurrences(item, CARRY_WINDOW[item.cadence], now).filter((o) => {
    if (o.check && isClosed(o.check)) return false
    if (o.current || o.check) return true // started earlier but not finished
    return !!startPeriod && o.period >= startPeriod
  })
}

/** Done occurrences in the ring's window, this period's state and missed count. */
export function routineProgress(item: RoutineItem, now = new Date()) {
  const occ = recentOccurrences(item, RING_WINDOW[item.cadence], now)
  const done = occ.filter((o) => o.state === 'done').length
  const missed = openOccurrences(item, now).filter((o) => !o.current).length
  return { done, of: occ.length, current: occ[0]?.state === 'done', state: occ[0]?.state ?? 'todo', missed }
}

/** Create or update the occurrence record for a period. */
export function setOccurrence(item: RoutineItem, period: string, changes: Partial<RoutineCheck>, label?: string): RoutineCheck {
  const existing = checkFor(item.id, period)
  const at = new Date().toISOString()
  const next: RoutineCheck = {
    ...(existing ?? { id: newId(), itemId: item.id, period, status: 'doing' as RoutineStatus }),
    ...changes,
    updatedAt: at,
  }
  if (changes.status === 'done' && !next.completedAt) next.completedAt = at
  if (changes.status && changes.status !== 'done') next.completedAt = null
  const doneNow = changes.status === 'done' && !(existing && isDone(existing))
  return store.transact(label ?? (doneNow ? `Done: ${item.title}` : `Updated ${item.title}`), () => {
    const saved = store.put('routineChecks', next)
    if (doneNow) logActivity(item.projectId ?? null, null, `Routine done: ${item.title}`)
    return saved
  })
}

export function completeOccurrence(item: RoutineItem, period = periodKey(item.cadence), extra: Partial<RoutineCheck> = {}) {
  const existing = checkFor(item.id, period)
  return store.transact(`Done: ${item.title}`, () => {
    const saved = setOccurrence(item, period, { hours: existing?.hours ?? item.estimateHours ?? null, ...extra, status: 'done' })
    // A routine that tracks a repeating task completes that task's open copy too.
    const task = item.taskId ? store.get('tasks', item.taskId) : undefined
    if (task && task.status !== 'done' && taskRoutinePeriod(task, item.cadence) === period) toggleDone(task, { routinePeriod: null })
    return saved
  })
}

/** Quick tick for the current period (rings, checklists). */
export function toggleRoutineNow(item: RoutineItem) {
  const period = periodKey(item.cadence)
  const ch = checkFor(item.id, period)
  if (ch && isDone(ch)) {
    const hasDetail = ch.notes || ch.outputUrl || ch.outputName || ch.outputTaskId
    if (hasDetail) setOccurrence(item, period, { status: 'doing' }, `Reopened ${item.title}`)
    else store.remove('routineChecks', ch.id, `Unticked ${item.title}`)
  } else completeOccurrence(item, period)
}

export function markRoutineDone(item: RoutineItem, extra: Partial<RoutineCheck> = {}) {
  const period = periodKey(item.cadence)
  const ch = checkFor(item.id, period)
  if (ch && isDone(ch)) {
    if (Object.keys(extra).length) setOccurrence(item, period, extra)
    return
  }
  completeOccurrence(item, period, extra)
}

export function projectRoutines(projectId: string): RoutineItem[] {
  const order: Record<Cadence, number> = { daily: 0, weekly: 1, monthly: 2, quarterly: 3, yearly: 4 }
  return store
    .list('routineItems')
    .filter((i) => i.projectId === projectId)
    .sort((a, b) => order[a.cadence] - order[b.cadence] || a.sortOrder - b.sortOrder)
}

/** Routines that belong to a workstream, daily first. */
export function workstreamRoutines(wsId: string): RoutineItem[] {
  const order: Record<Cadence, number> = { daily: 0, weekly: 1, monthly: 2, quarterly: 3, yearly: 4 }
  return store
    .list('routineItems')
    .filter((i) => i.workstreamId === wsId)
    .sort((a, b) => order[a.cadence] - order[b.cadence] || a.sortOrder - b.sortOrder)
}

/** One summary for a workstream's routines: share done recently, how many are due now. */
export function workstreamRoutineProgress(wsId: string, now = new Date()) {
  const items = workstreamRoutines(wsId)
  let done = 0
  let of = 0
  let due = 0
  let missed = 0
  for (const i of items) {
    const p = routineProgress(i, now)
    done += p.done
    of += p.of
    if (!p.current) due++
    missed += p.missed
  }
  return { items, done, of, due, missed }
}

/** How many occurrences a cadence has in an average week. */
export function perWeek(cadence: Cadence): number {
  if (cadence === 'daily') return store.settings.workDays.length
  if (cadence === 'weekly') return 1
  if (cadence === 'yearly') return 1 / 52
  if (cadence === 'quarterly') return 4 / 52
  return 12 / 52
}

/**
 * Routine hours, kept apart from task hours.
 * perWeek: planned routine time in a normal week.
 * open: estimate of occurrences still to do (this period plus missed ones).
 * doneThisWeek: hours logged on occurrences completed since Monday.
 * Pass a project id, null for personal routines, or undefined for all.
 */
export function routineHours(projectId: string | null | undefined, now = new Date()) {
  const items = store.list('routineItems').filter((i) => projectId === undefined || (i.projectId ?? null) === projectId)
  const monday = addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), -((now.getDay() + 6) % 7))
  let week = 0
  let open = 0
  let doneThisWeek = 0
  for (const i of items) {
    const est = i.estimateHours ?? 0
    week += est * perWeek(i.cadence)
    if (est) open += est * openOccurrences(i, now).length
  }
  const byId = new Map(items.map((i) => [i.id, i]))
  for (const c of store.list('routineChecks')) {
    const item = byId.get(c.itemId)
    if (!item || !isDone(c) || !c.completedAt || new Date(c.completedAt) < monday) continue
    doneThisWeek += c.hours ?? item.estimateHours ?? 0
  }
  const r = (n: number) => Math.round(n * 100) / 100
  return { perWeek: r(week), open: r(open), doneThisWeek: r(doneThisWeek), count: items.length }
}

/** Make a follow-up task from an occurrence and link it as the output. */
export function createFollowUpTask(item: RoutineItem, period: string, projectId: string, label: string): Task {
  return store.transact(`Task from ${item.title}`, () => {
    const ws = ensureWorkstream(projectId)
    const task = createTask({
      title: `${item.title}: ${item.outputNote?.trim() || 'follow-up'} (${label})`,
      projectId,
      workstreamId: ws.id,
      notes: `Created from the ${item.cadence} routine “${item.title}”, ${label}.`,
      estimateHours: 0.5,
    })
    setOccurrence(item, period, { outputTaskId: task.id })
    return task
  })
}

export const todayYmd = () => ymd(new Date())

/** Label for a stored period key: "Thu 17 Dec", "Week 51, 2026", "December 2026", "Q4 2026", "2026". */
export function periodKeyLabel(key: string): string {
  let m = key.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  m = key.match(/^(\d{4})-W(\d{2})$/)
  if (m) return `Week ${+m[2]}, ${m[1]}`
  m = key.match(/^(\d{4})-Q(\d)$/)
  if (m) return `Q${m[2]} ${m[1]}`
  m = key.match(/^(\d{4})-(\d{2})$/)
  if (m) return new Date(+m[1], +m[2] - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  return key
}
