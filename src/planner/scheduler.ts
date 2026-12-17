import { addDays, atMinutes, parseYmd, timeToMinutes } from './dates'
import { compareUrgency } from './actions'
import type { PlannerSettings, RoutineSession, ScheduledBlock, Task } from './types'

/**
 * "Plan my week": fill each project's routine work sessions with that
 * project's open tasks, by estimated hours, around real calendar events.
 *
 * Pure function: takes everything it needs, returns the blocks to create.
 */

export interface Interval {
  start: number
  end: number
}

export interface PlanInput {
  weekStart: Date
  now: Date
  tasks: Task[]
  sessions: RoutineSession[]
  busy: Interval[]
  /** Blocks that stay where they are (pinned / manually placed). */
  fixedBlocks: ScheduledBlock[]
  settings: PlannerSettings
}

export interface PlanBlock {
  taskId: string
  start: number
  end: number
  general: boolean
}

export interface Shortfall {
  taskId: string
  missingHours: number
  reason: 'due' | 'no-room'
}

export interface PlanResult {
  blocks: PlanBlock[]
  overbooked: Shortfall[]
}

const MIN = 60_000

/** Expand routine sessions into concrete intervals for the 7 days. */
export function sessionIntervals(
  sessions: RoutineSession[],
  weekStart: Date,
  days = 7,
): { session: RoutineSession; start: number; end: number }[] {
  const out: { session: RoutineSession; start: number; end: number }[] = []
  for (let i = 0; i < days; i++) {
    const day = addDays(weekStart, i)
    for (const s of sessions) {
      if (!s.weekdays.includes(day.getDay())) continue
      const start = atMinutes(day, timeToMinutes(s.startTime)).getTime()
      out.push({ session: s, start, end: start + s.minutes * MIN })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** a minus every interval in `cut`. */
export function subtract(a: Interval[], cut: Interval[]): Interval[] {
  let result = a.map((x) => ({ ...x }))
  for (const c of cut) {
    const next: Interval[] = []
    for (const r of result) {
      if (c.end <= r.start || c.start >= r.end) {
        next.push(r)
        continue
      }
      if (c.start > r.start) next.push({ start: r.start, end: c.start })
      if (c.end < r.end) next.push({ start: c.end, end: r.end })
    }
    result = next
  }
  return result.filter((r) => r.end - r.start >= MIN)
}

function roundUpQuarter(ms: number): number {
  const q = 15 * MIN
  return Math.ceil(ms / q) * q
}

export function planWeek(input: PlanInput): PlanResult {
  const { weekStart, now, settings } = input
  const weekEnd = addDays(weekStart, 7).getTime()
  const floor = Math.max(roundUpQuarter(now.getTime()), weekStart.getTime())
  const minChunk = Math.max(15, settings.minChunkMinutes) * MIN

  const fixed: Interval[] = input.fixedBlocks.map((b) => ({
    start: new Date(b.start).getTime(),
    end: new Date(b.end).getTime(),
  }))
  const blockedBase = [...input.busy, ...fixed, { start: weekStart.getTime(), end: floor }]

  const all = sessionIntervals(input.sessions, weekStart)
  const personal = all.filter((x) => !x.session.projectId)

  // Free time per project, from that project's sessions.
  const freeByProject = new Map<string, Interval[]>()
  for (const x of all) {
    if (!x.session.projectId) continue
    const list = freeByProject.get(x.session.projectId) ?? []
    list.push({ start: x.start, end: x.end })
    freeByProject.set(x.session.projectId, list)
  }
  for (const [pid, list] of freeByProject) {
    freeByProject.set(pid, subtract(list, [...blockedBase, ...personal]))
  }

  // General working time: work hours minus every session and event.
  let general: Interval[] = []
  if (settings.useGeneralTime) {
    for (let i = 0; i < 7; i++) {
      const day = addDays(weekStart, i)
      if (!settings.workDays.includes(day.getDay())) continue
      general.push({
        start: atMinutes(day, timeToMinutes(settings.workStart)).getTime(),
        end: atMinutes(day, timeToMinutes(settings.workEnd)).getTime(),
      })
    }
    general = subtract(general, [...blockedBase, ...all.map((x) => ({ start: x.start, end: x.end }))])
  }

  // Hours already booked by fixed blocks count toward each task.
  const booked = new Map<string, number>()
  for (const b of input.fixedBlocks) {
    const end = new Date(b.end).getTime()
    if (end <= now.getTime()) continue
    booked.set(b.taskId, (booked.get(b.taskId) ?? 0) + (end - new Date(b.start).getTime()))
  }

  const weekEndStr = addDays(weekStart, 6)
  const candidates = input.tasks
    .filter((t) => t.status !== 'done' && t.estimateHours > 0)
    .filter((t) => {
      const hasSessions = freeByProject.has(t.projectId)
      const dueSoon = !!t.dueDate && parseYmd(t.dueDate) <= weekEndStr
      return hasSessions || t.thisWeek || dueSoon
    })
    .sort(compareUrgency)

  const blocks: PlanBlock[] = []
  const overbooked: Shortfall[] = []

  const take = (pool: Interval[], need: number, limit: number, general: boolean, taskId: string): number => {
    for (let i = 0; i < pool.length && need > 0; i++) {
      const gap = pool[i]
      if (gap.start >= limit) break
      const usable = Math.min(gap.end, limit) - gap.start
      if (usable < Math.min(minChunk, need)) continue
      const len = Math.min(usable, need)
      blocks.push({ taskId, start: gap.start, end: gap.start + len, general })
      need -= len
      gap.start += len
    }
    // drop exhausted gaps
    for (let i = pool.length - 1; i >= 0; i--) if (pool[i].end - pool[i].start < MIN) pool.splice(i, 1)
    return need
  }

  for (const t of candidates) {
    let need = roundUpQuarter(t.estimateHours * 60 * MIN) - (booked.get(t.id) ?? 0)
    if (need <= 0) continue
    const dueLimit = t.dueDate ? addDays(parseYmd(t.dueDate), 1).getTime() : weekEnd
    // Overdue tasks are scheduled as soon as possible instead of skipped.
    const limit = dueLimit > floor ? Math.min(dueLimit, weekEnd) : weekEnd
    const pool = freeByProject.get(t.projectId)
    if (pool) need = take(pool, need, limit, false, t.id)
    const allowGeneral = t.thisWeek || (!!t.dueDate && dueLimit <= weekEnd) || !pool
    if (need > 0 && allowGeneral && settings.useGeneralTime) need = take(general, need, limit, true, t.id)
    if (need > 0) {
      const dueInWeek = !!t.dueDate && dueLimit <= weekEnd
      overbooked.push({
        taskId: t.id,
        missingHours: Math.round((need / (60 * MIN)) * 100) / 100,
        reason: dueInWeek ? 'due' : 'no-room',
      })
    }
  }

  return { blocks, overbooked }
}
