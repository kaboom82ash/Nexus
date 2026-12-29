import { store, newId } from './store'
import { addDays, atMinutes, startOfDay, startOfWeek, timeToMinutes } from './dates'
import { listEvents, type CalEvent } from './google'
import { calColor, getCalendars, shownCalendarIds } from './calendars'
import { planWeek, sessionIntervals, subtract, type Interval, type PlanResult } from './scheduler'
import { logActivity, sortedProjects, workstreamsOf } from './actions'

/** Calendar events per week (Monday ISO date → events from the shown calendars), shared by views. */
const eventCache = new Map<string, CalEvent[]>()
let lastKey = new Map<string, string>()
/** Events of an explicit set of calendars (a project's linked calendars), by week and calendar set. */
const setCache = new Map<string, CalEvent[]>()

/**
 * A week's events. Without calIds: the calendars shown on the Calendar page
 * (what planning works around). With calIds: exactly those calendars.
 */
export async function weekEvents(weekStart: Date, interactive = false, calIds?: string[]): Promise<CalEvent[]> {
  const cals = await getCalendars(interactive)
  const ids = calIds ? cals.filter((c) => calIds.includes(c.id)).map((c) => c.id).sort() : shownCalendarIds(cals)
  const key = weekStart.toISOString()
  const full = `${key}|${ids.join(',')}`
  if (calIds) {
    const hit = setCache.get(full)
    if (hit && !interactive) return hit.map((e) => ({ ...e, color: recolor(cals, e.calendarId) }))
  } else {
    const cached = eventCache.get(key)
    if (cached && !interactive && lastKey.get(key) === full) return cached.map((e) => ({ ...e, color: recolor(cals, e.calendarId) }))
  }
  const lists = await Promise.all(ids.map((id) => listEvents(weekStart, addDays(weekStart, 7), interactive, undefined, id)))
  // The same meeting can sit on several calendars: keep one copy.
  const seen = new Set<string>()
  const events: CalEvent[] = []
  for (const [i, list] of lists.entries()) {
    for (const e of list) {
      const k = `${e.title}|${e.start}|${e.end}`
      if (seen.has(k)) continue
      seen.add(k)
      events.push({ ...e, calendarId: ids[i], color: recolor(cals, ids[i]) })
    }
  }
  events.sort((a, b) => a.start.localeCompare(b.start))
  if (calIds) setCache.set(full, events)
  else {
    eventCache.set(key, events)
    lastKey = new Map(lastKey).set(key, full)
  }
  return events
}

function recolor(cals: { id: string; color: string }[], id?: string): string | undefined {
  const c = cals.find((x) => x.id === id)
  return c ? calColor(c) : undefined
}

/** Change or add an event in the cached weeks, after moving or creating it on Google. */
export function patchCachedEvent(ev: CalEvent) {
  const wk = startOfWeek(new Date(ev.start)).toISOString()
  for (const cache of [eventCache, setCache]) {
    for (const [k, list] of cache) {
      const old = list.find((e) => e.id === ev.id)
      const rest = list.filter((e) => e.id !== ev.id)
      if (k.startsWith(wk)) rest.push({ ...old, ...ev })
      rest.sort((a, b) => a.start.localeCompare(b.start))
      cache.set(k, rest)
    }
  }
}

export function cachedWeekEvents(weekStart: Date): CalEvent[] {
  return eventCache.get(weekStart.toISOString()) ?? []
}

/** Workstreams in board order: project by project, column by column. */
export function workstreamOrder(): Map<string, number> {
  const order = new Map<string, number>()
  for (const pr of sortedProjects()) for (const w of workstreamsOf(pr.id)) order.set(w.id, order.size)
  return order
}

function busyOf(events: CalEvent[]): Interval[] {
  return events
    .filter((e) => !e.allDay)
    .map((e) => ({ start: new Date(e.start).getTime(), end: new Date(e.end).getTime() }))
}

/**
 * Re-plan a week: drop the week's auto-placed future blocks (and past blocks
 * of unfinished tasks, which roll forward), then place tasks again.
 */
export function replanWeek(weekStart: Date, events: CalEvent[]): PlanResult {
  const now = new Date()
  const weekEnd = addDays(weekStart, 7)
  const blocks = store.list('blocks')
  const inWeek = (b: { start: string }) => {
    const s = new Date(b.start)
    return s >= weekStart && s < weekEnd
  }
  const toDrop = blocks.filter((b) => {
    if (!inWeek(b) || b.pinned) return false
    const task = store.get('tasks', b.taskId)
    if (!task) return true
    if (new Date(b.start) >= now) return true
    return task.status !== 'done' // unfinished past work rolls forward
  })
  const fixed = blocks.filter((b) => !toDrop.includes(b) && new Date(b.end) > now)

  const result = planWeek({
    weekStart,
    now,
    tasks: store.list('tasks'),
    sessions: store.list('routineSessions'),
    busy: busyOf(events),
    fixedBlocks: fixed,
    settings: store.settings,
    workstreamOrder: workstreamOrder(),
  })

  store.transact('Planned the week', () => {
    for (const b of toDrop) store.remove('blocks', b.id)
    for (const b of result.blocks) {
      store.put('blocks', {
        id: newId(),
        updatedAt: new Date().toISOString(),
        taskId: b.taskId,
        start: new Date(b.start).toISOString(),
        end: new Date(b.end).toISOString(),
        pinned: false,
      })
    }
  })
  return result
}

/** Put one task in the next free slot (keyboard "s"). */
export function scheduleSoon(taskId: string): string | null {
  const task = store.get('tasks', taskId)
  if (!task || task.status === 'done') return null
  for (let w = 0; w < 3; w++) {
    const weekStart = addDays(startOfWeek(new Date()), 7 * w)
    const events = cachedWeekEvents(weekStart)
    const now = new Date()
    const fixed = store.list('blocks').filter((b) => new Date(b.end) > now)
    const res = planWeek({
      weekStart,
      now,
      tasks: [{ ...task, thisWeek: true }],
      sessions: store.list('routineSessions'),
      busy: busyOf(events),
      fixedBlocks: fixed,
      settings: { ...store.settings, useGeneralTime: true },
    })
    if (res.blocks.length) {
      store.transact(`Scheduled “${task.title}”`, () => {
        for (const b of res.blocks) {
          store.put('blocks', {
            id: newId(),
            updatedAt: new Date().toISOString(),
            taskId,
            start: new Date(b.start).toISOString(),
            end: new Date(b.end).toISOString(),
            pinned: true,
          })
        }
        logActivity(task.projectId, taskId, `Scheduled “${task.title}”`)
      })
      return new Date(res.blocks[0].start).toLocaleString(undefined, {
        weekday: 'short',
        hour: 'numeric',
        minute: '2-digit',
      })
    }
  }
  return null
}

/** Hours booked vs available in project sessions this week. */
export function projectWeekLoad(projectId: string, weekStart = startOfWeek(new Date())) {
  const weekEnd = addDays(weekStart, 7)
  let available = 0
  for (const s of store.list('routineSessions')) {
    if (s.projectId === projectId) available += (s.weekdays.length * s.minutes) / 60
  }
  // Workstream slots usually sit inside a project session; don't count twice.
  available = Math.max(available - overlapHours(projectId), 0)
  let booked = 0
  for (const b of store.list('blocks')) {
    const t = store.get('tasks', b.taskId)
    if (!t || t.projectId !== projectId) continue
    const s = new Date(b.start)
    if (s >= weekStart && s < weekEnd) booked += (new Date(b.end).getTime() - s.getTime()) / 3_600_000
  }
  return { available, booked }
}

/** Hours a week where a project's workstream slots overlap its project sessions. */
function overlapHours(projectId: string): number {
  const ss = store.list('routineSessions').filter((s) => s.projectId === projectId)
  const proj = ss.filter((s) => !s.workstreamId)
  const ws = ss.filter((s) => s.workstreamId)
  let minutes = 0
  for (const a of ws)
    for (const b of proj)
      for (const d of a.weekdays) {
        if (!b.weekdays.includes(d)) continue
        const s1 = timeToMinutes(a.startTime)
        const s2 = timeToMinutes(b.startTime)
        minutes += Math.max(0, Math.min(s1 + a.minutes, s2 + b.minutes) - Math.max(s1, s2))
      }
  return minutes / 60
}

// ---------------------------------------------------------------------------
// Plot work on a chosen day (timeline click)

const HOUR = 3_600_000

/** Hours of this task already booked from now on. */
export function futureBookedHours(taskId: string, now = Date.now()): number {
  let h = 0
  for (const b of store.list('blocks')) {
    if (b.taskId !== taskId) continue
    const s = Math.max(new Date(b.start).getTime(), now)
    const e = new Date(b.end).getTime()
    if (e > s) h += (e - s) / HOUR
  }
  return h
}

/** Hours of a task not yet on the calendar. */
export function unscheduledHours(taskId: string): number {
  const t = store.get('tasks', taskId)
  if (!t || t.status === 'done') return 0
  return Math.max(0, Math.round((t.estimateHours - futureBookedHours(taskId)) * 100) / 100)
}

export interface PlotResult {
  placed: { taskId: string; start: number; end: number }[]
  /** Task id → hours that did not fit. */
  leftover: Map<string, number>
  days: number
}

/** Free time on one day, best pool first for this task: its workstream's slot, its project's sessions, then open work hours. */
export function dayPools(day: Date, busy: Interval[], projectId: string, workstreamId: string): Interval[][] {
  const settings = store.settings
  const all = sessionIntervals(store.list('routineSessions'), startOfDay(day), 1)
  const iv = (x: { start: number; end: number }) => ({ start: x.start, end: x.end })
  const personal = all.filter((x) => !x.session.projectId).map(iv)
  const blocked = [...busy, ...personal]
  const ws = all.filter((x) => x.session.workstreamId === workstreamId).map(iv)
  const otherWs = all.filter((x) => x.session.workstreamId && x.session.workstreamId !== workstreamId).map(iv)
  const proj = all.filter((x) => x.session.projectId === projectId && !x.session.workstreamId).map(iv)
  const anySession = all.filter((x) => x.session.projectId).map(iv)
  const window = [{ start: atMinutes(day, timeToMinutes(settings.workStart)).getTime(), end: atMinutes(day, timeToMinutes(settings.workEnd)).getTime() }]
  return [subtract(ws, blocked), subtract(proj, [...blocked, ...otherWs]), subtract(window, [...blocked, ...anySession])]
}

/**
 * Place tasks' unscheduled hours on `day` (and, with `spill`, the following
 * work days, up to `maxDays`), around calendar events and existing blocks.
 * Blocks are pinned so "Plan my week" leaves them where you put them.
 * With `move`, a task that is already fully booked has its future blocks
 * taken off first, so it moves to this day.
 */
export function plotOnDay(taskIds: string[], day: Date, opts: { spill: boolean; move: boolean; maxDays?: number }): PlotResult {
  const now = Date.now()
  const floor = Math.ceil(now / (15 * 60_000)) * 15 * 60_000
  const minChunk = Math.max(15, store.settings.minChunkMinutes) * 60_000
  const tasks = taskIds.map((id) => store.get('tasks', id)).filter((t): t is NonNullable<typeof t> => !!t && t.status !== 'done')
  const removeBlocks: string[] = []
  const need = new Map<string, number>()
  for (const t of tasks) {
    let h = unscheduledHours(t.id)
    if (h <= 0 && opts.move) {
      for (const b of store.list('blocks')) if (b.taskId === t.id && new Date(b.end).getTime() > now) removeBlocks.push(b.id)
      h = t.estimateHours
    }
    if (h > 0) need.set(t.id, h * HOUR)
  }
  const placed: PlotResult['placed'] = []
  const maxDays = opts.spill ? (opts.maxDays ?? 14) : 1
  let daysUsed = 0
  for (let d = 0; d < maxDays && [...need.values()].some((v) => v > 0); d++) {
    const date = addDays(startOfDay(day), d)
    if (d > 0 && !store.settings.workDays.includes(date.getDay())) continue
    const dayStart = date.getTime()
    const dayEnd = addDays(date, 1).getTime()
    const events = cachedWeekEvents(startOfWeek(date))
      .filter((e) => !e.allDay)
      .map((e) => ({ start: new Date(e.start).getTime(), end: new Date(e.end).getTime() }))
    const blocks = store
      .list('blocks')
      .filter((b) => !removeBlocks.includes(b.id))
      .map((b) => ({ start: new Date(b.start).getTime(), end: new Date(b.end).getTime() }))
    const busy: Interval[] = [...events, ...blocks, ...placed, { start: dayStart, end: Math.max(dayStart, floor) }]
    let usedToday = false
    for (const t of tasks) {
      let left = need.get(t.id) ?? 0
      if (left <= 0) continue
      for (let k = 0; k < 3; k++) {
        // Recompute after each pool: a project session can contain the workstream's slot.
        const pool = dayPools(date, busy, t.projectId, t.workstreamId)[k]
        for (const iv of pool) {
          if (left <= 0) break
          const s = Math.max(iv.start, dayStart)
          const e = Math.min(iv.end, dayEnd)
          const len = Math.min(e - s, left)
          if (len < Math.min(minChunk, left) || len <= 0) continue
          const b = { taskId: t.id, start: s, end: s + len }
          placed.push(b)
          busy.push({ start: b.start, end: b.end })
          left -= len
          usedToday = true
        }
        if (left <= 0) break
      }
      need.set(t.id, left)
    }
    if (usedToday) daysUsed++
  }
  if (placed.length || removeBlocks.length) {
    store.transact(`Plotted ${tasks.length === 1 ? `“${tasks[0].title}”` : `${tasks.length} tasks`} on ${day.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}`, () => {
      for (const id of removeBlocks) store.remove('blocks', id)
      for (const b of placed) {
        store.put('blocks', { id: newId(), updatedAt: new Date().toISOString(), taskId: b.taskId, start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString(), pinned: true })
      }
    })
  }
  const leftover = new Map<string, number>()
  for (const [id, ms] of need) if (ms > 60_000) leftover.set(id, Math.round((ms / HOUR) * 100) / 100)
  return { placed, leftover, days: daysUsed }
}
