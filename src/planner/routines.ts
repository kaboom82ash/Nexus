import { store, newId } from './store'
import { addDays, periodKey } from './dates'
import type { Cadence, RoutineItem } from './types'

/** How many recent periods a routine's ring covers. */
export const RING_WINDOW: Record<Cadence, number> = { daily: 7, weekly: 4, monthly: 3 }
export const RING_WINDOW_LABEL: Record<Cadence, string> = { daily: 'last 7 days', weekly: 'last 4 weeks', monthly: 'last 3 months' }

export function stepBack(d: Date, cadence: Cadence): Date {
  if (cadence === 'daily') return addDays(d, -1)
  if (cadence === 'weekly') return addDays(d, -7)
  const x = new Date(d)
  x.setDate(1)
  x.setMonth(x.getMonth() - 1)
  return x
}

/** Ticks in the recent window (current period included) and whether this period is done. */
export function routineProgress(item: RoutineItem, now = new Date()) {
  const ticked = new Set(store.list('routineChecks').filter((c) => c.itemId === item.id).map((c) => c.period))
  const window = RING_WINDOW[item.cadence]
  let done = 0
  let d = now
  for (let i = 0; i < window; i++) {
    if (ticked.has(periodKey(item.cadence, d))) done++
    d = stepBack(d, item.cadence)
  }
  return { done, of: window, current: ticked.has(periodKey(item.cadence, now)) }
}

export function toggleRoutineNow(item: RoutineItem) {
  const period = periodKey(item.cadence)
  const ch = store.list('routineChecks').find((c) => c.itemId === item.id && c.period === period)
  if (ch) store.remove('routineChecks', ch.id, `Unticked ${item.title}`)
  else store.put('routineChecks', { id: newId(), updatedAt: new Date().toISOString(), itemId: item.id, period }, `Ticked ${item.title}`)
}

export function markRoutineDone(item: RoutineItem) {
  const period = periodKey(item.cadence)
  if (store.list('routineChecks').some((c) => c.itemId === item.id && c.period === period)) return
  store.put('routineChecks', { id: newId(), updatedAt: new Date().toISOString(), itemId: item.id, period }, `Ticked ${item.title}`)
}

export function projectRoutines(projectId: string): RoutineItem[] {
  const order: Record<Cadence, number> = { daily: 0, weekly: 1, monthly: 2 }
  return store
    .list('routineItems')
    .filter((i) => i.projectId === projectId)
    .sort((a, b) => order[a.cadence] - order[b.cadence] || a.sortOrder - b.sortOrder)
}
