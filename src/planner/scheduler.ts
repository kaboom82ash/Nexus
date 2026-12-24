import { addDays, atMinutes, parseYmd, timeToMinutes } from './dates'
import { compareUrgency } from './actions'
import type { PlannerSettings, RoutineSession, ScheduledBlock, Task } from './types'

/**
 * "Plan my week": fill each workstream's time slots with that workstream's
 * open tasks, then each project's work sessions with the project's tasks, by
 * estimated hours, around real calendar events.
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
  /** Workstream id → position (project order, then workstream order). */
  workstreamOrder?: Map<string, number>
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
  const wsSlots = all.filter((x) => x.session.projectId && x.session.workstreamId)
  const asIv = (x: { start: number; end: number }) => ({ start: x.start, end: x.end })

  // Free time per workstream slot, and per project session. A workstream's
  // slot is reserved for that workstream, so project sessions lose that time.
  const pools = new Map<string, Interval[]>()
  const addTo = (key: string, iv: Interval) => pools.set(key, [...(pools.get(key) ?? []), iv])
  for (const x of all) {
    if (!x.session.projectId) continue
    if (x.session.workstreamId) addTo(`w:${x.session.workstreamId}`, asIv(x))
    else addTo(`p:${x.session.projectId}`, asIv(x))
  }
  for (const [key, list] of pools) {
    const cut = [...blockedBase, ...personal.map(asIv), ...(key.startsWith('p:') ? wsSlots.map(asIv) : [])]
    pools.set(key, subtract(list, cut).sort((a, b) => a.start - b.start))
  }

  // General working time: work hours minus every session and event.
  if (settings.useGeneralTime) {
    let general: Interval[] = []
    for (let i = 0; i < 7; i++) {
      const day = addDays(weekStart, i)
      if (!settings.workDays.includes(day.getDay())) continue
      general.push({
        start: atMinutes(day, timeToMinutes(settings.workStart)).getTime(),
        end: atMinutes(day, timeToMinutes(settings.workEnd)).getTime(),
      })
    }
    general = subtract(general, [...blockedBase, ...all.map(asIv)])
    pools.set('general', general)
  }

  // Hours already booked by fixed blocks count toward each task.
  const booked = new Map<string, number>()
  for (const b of input.fixedBlocks) {
    const end = new Date(b.end).getTime()
    if (end <= now.getTime()) continue
    booked.set(b.taskId, (booked.get(b.taskId) ?? 0) + (end - new Date(b.start).getTime()))
  }

  const weekLast = addDays(weekStart, 6)
  const dueThisWeek = (t: Task) => !!t.dueDate && parseYmd(t.dueDate) <= weekLast
  const order = input.workstreamOrder ?? new Map<string, number>()
  const candidates = input.tasks
    .filter((t) => t.status !== 'done' && t.estimateHours > 0)
    .filter((t) => pools.has(`w:${t.workstreamId}`) || pools.has(`p:${t.projectId}`) || t.thisWeek || dueThisWeek(t))
    // Deadlines first; then the rest grouped workstream by workstream, so a
    // session works through one stream at a time instead of hopping around.
    .sort((a, b) => {
      const da = dueThisWeek(a) ? 0 : 1
      const db = dueThisWeek(b) ? 0 : 1
      if (da !== db) return da - db
      if (da === 1) {
        const oa = order.get(a.workstreamId) ?? 0
        const ob = order.get(b.workstreamId) ?? 0
        if (oa !== ob) return oa - ob
        if (a.workstreamId !== b.workstreamId) return a.workstreamId < b.workstreamId ? -1 : 1
      }
      return compareUrgency(a, b)
    })

  const blocks: PlanBlock[] = []
  const overbooked: Shortfall[] = []

  // A placed block is taken out of every pool, so pools never double-book.
  const consume = (iv: Interval) => {
    for (const [key, list] of pools) pools.set(key, subtract(list, [iv]))
  }
  const take = (key: string, need: number, limit: number, general: boolean, taskId: string): number => {
    while (need > 0) {
      const gap = (pools.get(key) ?? []).find(
        (g) => g.start < limit && Math.min(g.end, limit) - g.start >= Math.min(minChunk, need),
      )
      if (!gap) break
      const len = Math.min(Math.min(gap.end, limit) - gap.start, need)
      const iv = { start: gap.start, end: gap.start + len }
      blocks.push({ taskId, ...iv, general })
      consume(iv)
      need -= len
    }
    return need
  }

  for (const t of candidates) {
    let need = roundUpQuarter(t.estimateHours * 60 * MIN) - (booked.get(t.id) ?? 0)
    if (need <= 0) continue
    const dueLimit = t.dueDate ? addDays(parseYmd(t.dueDate), 1).getTime() : weekEnd
    // Overdue tasks are scheduled as soon as possible instead of skipped.
    const limit = dueLimit > floor ? Math.min(dueLimit, weekEnd) : weekEnd
    const own = pools.has(`w:${t.workstreamId}`) || pools.has(`p:${t.projectId}`)
    need = take(`w:${t.workstreamId}`, need, limit, false, t.id)
    if (need > 0) need = take(`p:${t.projectId}`, need, limit, false, t.id)
    const allowGeneral = t.thisWeek || (!!t.dueDate && dueLimit <= weekEnd) || !own
    if (need > 0 && allowGeneral) need = take('general', need, limit, true, t.id)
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
