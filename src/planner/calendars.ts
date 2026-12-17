import { useSyncExternalStore } from 'react'
import { listCalendars, type CalendarInfo } from './google'

/**
 * Which calendars show on the planner's calendar, kept on this device.
 * Google calendars: ticked ones are shown and their events are planned
 * around. Planner layers: the work blocks and time slots can be overlaid or
 * hidden like any other calendar.
 */
export type PlannerLayer = 'blocks' | 'slots'

interface State {
  shown: Record<string, boolean>
  layers: Record<PlannerLayer, boolean>
  /** Calendar the "Copy to Google Calendar" dialog last used. */
  copyTarget: string | null
}

const KEY = 'nexus.planner.calendars.v1'

function load(): State {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return { shown: raw.shown ?? {}, layers: { blocks: true, slots: true, ...(raw.layers ?? {}) }, copyTarget: raw.copyTarget ?? null }
  } catch {
    return { shown: {}, layers: { blocks: true, slots: true }, copyTarget: null }
  }
}

let state = load()
let calendars: CalendarInfo[] | null = null
let calendarsPromise: Promise<CalendarInfo[]> | null = null
const listeners = new Set<() => void>()
let version = 0

function emit() {
  version++
  for (const l of listeners) l()
}
function save(next: State) {
  state = next
  localStorage.setItem(KEY, JSON.stringify(state))
  emit()
}

export function useCalendarState() {
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version,
  )
  return { state, calendars }
}

/** Shown unless turned off here; before that, follow Google's own tick (and always the main calendar). */
export function isShown(c: CalendarInfo): boolean {
  return state.shown[c.id] ?? (c.primary || c.googleSelected)
}

export function setShown(id: string, on: boolean) {
  save({ ...state, shown: { ...state.shown, [id]: on } })
}

export function setLayer(layer: PlannerLayer, on: boolean) {
  save({ ...state, layers: { ...state.layers, [layer]: on } })
}

export function layerOn(layer: PlannerLayer): boolean {
  return state.layers[layer]
}

export function setCopyTarget(id: string) {
  save({ ...state, copyTarget: id })
}

/** The account's calendar list, fetched once per session (or again with refresh). */
export async function getCalendars(interactive = false, refresh = false): Promise<CalendarInfo[]> {
  if (calendars && !refresh) return calendars
  if (!calendarsPromise || refresh || interactive) {
    calendarsPromise = listCalendars(interactive).then(
      (list) => {
        calendars = list
        emit()
        return list
      },
      (e) => {
        calendarsPromise = null
        throw e
      },
    )
  }
  return calendarsPromise
}

/** Ids of the calendars to load, in a stable order (for cache keys). */
export function shownCalendarIds(list: CalendarInfo[]): string[] {
  return list
    .filter(isShown)
    .map((c) => c.id)
    .sort()
}
