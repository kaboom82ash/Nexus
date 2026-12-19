import { useSyncExternalStore } from 'react'
import { listCalendars, type CalendarInfo } from './google'

/**
 * Which calendars show on the planner's calendar, kept on this device.
 * Google calendars: ticked ones are shown and their events are planned
 * around. Planner layers: the work blocks and time slots can be overlaid or
 * hidden like any other calendar.
 */
export type PlannerLayer = 'blocks' | 'slots'

/** Colours of the planner's own items on the calendar. */
export type PlannerColorKey = 'planned' | 'confirmed' | 'slots' | 'sessions'
export const DEFAULT_PLANNER_COLORS: Record<PlannerColorKey, string> = {
  planned: '#f5ff3b', // neon yellow: planned, not yet on Google Calendar
  confirmed: '#39ff14', // neon green: copied to Google Calendar and still in step
  slots: '#f5ff3b',
  sessions: '#f5ff3b',
}
export const PLANNER_COLOR_LABELS: Record<PlannerColorKey, string> = {
  planned: 'Planned work blocks',
  confirmed: 'Confirmed on Google Calendar',
  slots: 'Workstream time slots',
  sessions: 'Project work sessions',
}

interface State {
  shown: Record<string, boolean>
  layers: Record<PlannerLayer, boolean>
  /** Calendar the "Copy to Google Calendar" dialog last used. */
  copyTarget: string | null
  /** Colour chosen here for a Google calendar (id → colour); unset = Google's colour. */
  colors: Record<string, string>
  /** Colours of planned blocks, confirmed blocks, slots and sessions. */
  plannerColors: Record<PlannerColorKey, string>
  /** Colour blocks by status (yellow planned, green confirmed) or by project. */
  blockColorBy: 'status' | 'project'
  /** Calendars linked to a project: its dashboard shows these (project id → calendar ids). */
  projectCals: Record<string, string[]>
}

const KEY = 'nexus.planner.calendars.v1'

function load(): State {
  let raw: Partial<State> = {}
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? '{}')
  } catch {
    /* start fresh */
  }
  return {
    shown: raw.shown ?? {},
    layers: { blocks: true, slots: true, ...(raw.layers ?? {}) },
    copyTarget: raw.copyTarget ?? null,
    colors: raw.colors ?? {},
    plannerColors: { ...DEFAULT_PLANNER_COLORS, ...(raw.plannerColors ?? {}) },
    blockColorBy: raw.blockColorBy === 'project' ? 'project' : 'status',
    projectCals: raw.projectCals ?? {},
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

/** A Google calendar's colour: the one picked here, else Google's. */
export function calColor(c: { id: string; color: string }): string {
  return state.colors[c.id] ?? c.color
}

export function setCalColor(id: string, color: string | null) {
  const colors = { ...state.colors }
  if (color) colors[id] = color
  else delete colors[id]
  save({ ...state, colors })
}

export function plannerColor(key: PlannerColorKey): string {
  return state.plannerColors[key]
}

export function setPlannerColor(key: PlannerColorKey, color: string | null) {
  save({ ...state, plannerColors: { ...state.plannerColors, [key]: color ?? DEFAULT_PLANNER_COLORS[key] } })
}

export function setBlockColorBy(by: 'status' | 'project') {
  save({ ...state, blockColorBy: by })
}

export function blockColorBy(): 'status' | 'project' {
  return state.blockColorBy
}

/** Calendars linked to a project, or [] when it follows the Calendar page. */
export function linkedCalendars(projectId: string): string[] {
  return state.projectCals[projectId] ?? []
}

export function setProjectCalendars(projectId: string, ids: string[] | null) {
  const projectCals = { ...state.projectCals }
  if (ids) projectCals[projectId] = [...new Set(ids)].sort()
  else delete projectCals[projectId]
  save({ ...state, projectCals })
}

/** Projects a calendar is linked to. */
export function projectsOfCalendar(calId: string): string[] {
  return Object.entries(state.projectCals)
    .filter(([, ids]) => ids.includes(calId))
    .map(([pid]) => pid)
}
