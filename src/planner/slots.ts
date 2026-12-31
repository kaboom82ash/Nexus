import { store, newId } from './store'
import { addDays, atMinutes, startOfDay, startOfWeek, timeToMinutes, ymd } from './dates'
import { cachedWeekEvents, dayPools } from './scheduleOps'
import { sessionIntervals, type Interval } from './scheduler'

/**
 * Time-slot help for setting up a task: how full the next four weeks are, and
 * concrete slots to book (the workstream's own time first, then the next free
 * time in work hours).
 */

const HOUR = 3_600_000

export interface DayLoad {
  date: Date
  key: string
  workday: boolean
  /** Work-hours capacity that day. */
  capacityH: number
  /** Hours already taken in work hours: calendar events and booked blocks. */
  bookedH: number
  /** Hours of this workstream's slots that day. */
  wsSlotH: number
  /** Hours this task already has booked that day. */
  taskH: number
}

export type SlotKind = 'ws' | 'project' | 'free'
export interface SlotSuggestion {
  start: number
  end: number
  kind: SlotKind
}

function overlap(a: Interval, b: Interval): number {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start))
}

export function busyOn(day: Date, skipTaskId?: string): Interval[] {
  const dayStart = startOfDay(day).getTime()
  const dayEnd = addDays(startOfDay(day), 1).getTime()
  const events = cachedWeekEvents(startOfWeek(day))
    .filter((e) => !e.allDay)
    .map((e) => ({ start: new Date(e.start).getTime(), end: new Date(e.end).getTime() }))
  const blocks = store
    .list('blocks')
    .filter((b) => b.taskId !== skipTaskId)
    .map((b) => ({ start: new Date(b.start).getTime(), end: new Date(b.end).getTime() }))
  return [...events, ...blocks].filter((x) => x.end > dayStart && x.start < dayEnd)
}

function workWindow(day: Date): Interval {
  const s = store.settings
  return { start: atMinutes(day, timeToMinutes(s.workStart)).getTime(), end: atMinutes(day, timeToMinutes(s.workEnd)).getTime() }
}

/** The weeks (Monday first) from this week, one entry per day. */
export function fourWeekLoad(workstreamId: string | null, taskId?: string, weeks = 4, from = new Date()): DayLoad[] {
  const first = startOfWeek(from)
  const workDays = store.settings.workDays
  const sessions = store.list('routineSessions').filter((s) => workstreamId && s.workstreamId === workstreamId)
  const out: DayLoad[] = []
  for (let i = 0; i < weeks * 7; i++) {
    const date = addDays(first, i)
    const workday = workDays.includes(date.getDay())
    const win = workWindow(date)
    const busy = busyOn(date)
    const bookedMs = busy.reduce((s, b) => s + overlap(b, win), 0)
    const wsMs = sessionIntervals(sessions, startOfDay(date), 1).reduce((s, x) => s + (x.end - x.start), 0)
    const taskMs = taskId
      ? store
          .list('blocks')
          .filter((b) => b.taskId === taskId)
          .map((b) => ({ start: new Date(b.start).getTime(), end: new Date(b.end).getTime() }))
          .reduce((s, b) => s + overlap(b, { start: startOfDay(date).getTime(), end: addDays(startOfDay(date), 1).getTime() }), 0)
      : 0
    out.push({
      date,
      key: ymd(date),
      workday,
      capacityH: workday ? (win.end - win.start) / HOUR : 0,
      bookedH: Math.round((Math.min(bookedMs, win.end - win.start) / HOUR) * 100) / 100,
      wsSlotH: wsMs / HOUR,
      taskH: taskMs / HOUR,
    })
  }
  return out
}

/**
 * Slots for a task of `hours`: the workstream's own time slots (or the
 * project's work sessions) first, then the next free time in work hours.
 * At most one suggestion per day of each kind, so they spread out.
 */
export function suggestSlots(opts: { projectId: string; workstreamId: string; hours: number; taskId?: string; from?: Date; days?: number; perKind?: number }): { planned: SlotSuggestion[]; free: SlotSuggestion[] } {
  const need = Math.max(0.25, opts.hours || 0.5) * HOUR
  const minChunk = Math.min(need, Math.max(15, store.settings.minChunkMinutes) * 60_000)
  const perKind = opts.perKind ?? 3
  const days = opts.days ?? 28
  const floor = Math.ceil(Date.now() / (15 * 60_000)) * 15 * 60_000
  const start = startOfDay(opts.from && opts.from.getTime() > Date.now() ? opts.from : new Date())
  const planned: SlotSuggestion[] = []
  const free: SlotSuggestion[] = []
  const workDays = store.settings.workDays
  for (let d = 0; d < days && (planned.length < perKind || free.length < perKind); d++) {
    const date = addDays(start, d)
    const dayStart = date.getTime()
    const busy = [...busyOn(date, opts.taskId), { start: dayStart, end: Math.max(dayStart, floor) }]
    const pools = dayPools(date, busy, opts.projectId, opts.workstreamId)
    const pick = (pool: Interval[]): Interval | null => {
      // The first gap that fits the whole task, else the longest usable piece.
      let best: Interval | null = null
      for (const iv of pool) {
        const len = iv.end - iv.start
        if (len >= need) return { start: iv.start, end: iv.start + need }
        if (len >= minChunk && (!best || len > best.end - best.start)) best = iv
      }
      return best
    }
    if (planned.length < perKind) {
      const ws = pick(pools[0])
      const proj = ws ? null : pick(pools[1])
      const got = ws ?? proj
      if (got) planned.push({ ...got, kind: ws ? 'ws' : 'project' })
    }
    if (free.length < perKind && workDays.includes(date.getDay())) {
      // Free time: open work hours, or the task's own slot if that's what's open.
      const got = pick(pools[2]) ?? pick(pools[0])
      if (got && !planned.some((p) => p.start === got.start)) free.push({ ...got, kind: 'free' })
    }
  }
  return { planned, free }
}

export function slotLabel(s: SlotSuggestion): string {
  const st = new Date(s.start)
  const en = new Date(s.end)
  const day = st.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
  const t = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return `${day} · ${t(st)}–${t(en)}`
}

/** Book a slot for a task (pinned, so "Plan my week" leaves it). With replace, its other future time is freed first. */
export function bookSlot(taskId: string, slot: SlotSuggestion, replace = false) {
  const task = store.get('tasks', taskId)
  if (!task) return
  store.transact(`Booked “${task.title}” ${slotLabel(slot)}`, () => {
    if (replace) {
      const now = Date.now()
      for (const b of store.list('blocks')) if (b.taskId === taskId && new Date(b.end).getTime() > now) store.remove('blocks', b.id)
    }
    store.put('blocks', {
      id: newId(),
      updatedAt: new Date().toISOString(),
      taskId,
      start: new Date(slot.start).toISOString(),
      end: new Date(slot.end).toISOString(),
      pinned: true,
    })
  })
}

/**
 * Every open slot on one day exactly as long as the task: back-to-back slots
 * through each gap (on 15-minute marks), in the workstream's own time, the
 * project's sessions and open work hours. Gaps shorter than the task give none.
 */
export function daySlots(opts: { projectId: string; workstreamId: string; hours: number; taskId?: string; day: Date }): SlotSuggestion[] {
  const Q = 15 * 60_000
  const need = Math.ceil((Math.max(0.25, opts.hours || 0.5) * HOUR) / Q) * Q
  const date = startOfDay(opts.day)
  const dayStart = date.getTime()
  const floor = Math.ceil(Date.now() / Q) * Q
  const busy = [...busyOn(date, opts.taskId), { start: dayStart, end: Math.max(dayStart, floor) }]
  const pools = dayPools(date, busy, opts.projectId, opts.workstreamId)
  const kinds: SlotKind[] = ['ws', 'project', 'free']
  const out: SlotSuggestion[] = []
  pools.forEach((pool, i) => {
    for (const iv of pool) {
      for (let s = Math.ceil(iv.start / Q) * Q; s + need <= iv.end; s += need) {
        if (!out.some((o) => o.start < s + need && o.end > s)) out.push({ start: s, end: s + need, kind: kinds[i] })
      }
    }
  })
  return out.sort((a, b) => a.start - b.start)
}

/**
 * The one time to suggest first: a slot in the workstream's or project's own
 * time block (that lands by the due date, if there is one); else the free slot
 * nearest before the due date; else the next free slot.
 */
export function bestSlot(planned: SlotSuggestion[], free: SlotSuggestion[], dueDate?: string | null): { slot: SlotSuggestion; why: string } | null {
  const dueEnd = dueDate ? new Date(`${dueDate}T23:59:59`).getTime() : null
  const byDue = (x: SlotSuggestion) => dueEnd === null || x.start <= dueEnd
  const block = planned.find(byDue)
  if (block) return { slot: block, why: block.kind === 'ws' ? 'in this workstream’s time block' : 'in this project’s time block' }
  if (dueEnd !== null) {
    const beforeDue = free.filter(byDue)
    if (beforeDue.length) return { slot: beforeDue[0], why: `the next open time before it’s due (${dueDate})` }
  }
  const next = free[0] ?? planned[0]
  if (next) return { slot: next, why: dueEnd !== null && next.start > dueEnd ? `the next available session (after the due date: no open time before it)` : 'the next available session' }
  return null
}

/** Book a task at its suggested time (see bestSlot). Returns that time's label, or null when nothing is open. */
export function scheduleBest(taskId: string): string | null {
  const task = store.get('tasks', taskId)
  if (!task || task.status === 'done') return null
  const { planned, free } = suggestSlots({ projectId: task.projectId, workstreamId: task.workstreamId, hours: task.estimateHours || 0.5, taskId })
  const best = bestSlot(planned, free, task.dueDate)
  if (!best) return null
  bookSlot(taskId, best.slot)
  return `${slotLabel(best.slot)}, ${best.why}`
}
