import { store, newId } from './store'
import { addDays, startOfWeek } from './dates'
import { listEvents, type CalEvent } from './google'
import { planWeek, type Interval, type PlanResult } from './scheduler'
import { logActivity } from './actions'

/** Calendar events per week (Monday ISO date → events), shared by views. */
const eventCache = new Map<string, CalEvent[]>()

export async function weekEvents(weekStart: Date, interactive = false): Promise<CalEvent[]> {
  const key = weekStart.toISOString()
  const cached = eventCache.get(key)
  if (cached && !interactive) return cached
  const events = await listEvents(weekStart, addDays(weekStart, 7), interactive)
  eventCache.set(key, events)
  return events
}

export function cachedWeekEvents(weekStart: Date): CalEvent[] {
  return eventCache.get(weekStart.toISOString()) ?? []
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
  let booked = 0
  for (const b of store.list('blocks')) {
    const t = store.get('tasks', b.taskId)
    if (!t || t.projectId !== projectId) continue
    const s = new Date(b.start)
    if (s >= weekStart && s < weekEnd) booked += (new Date(b.end).getTime() - s.getTime()) / 3_600_000
  }
  return { available, booked }
}
