import { store } from './store'
import type { Task } from './types'

/**
 * How recently work happened, on a 30-day scale: every workstream should be
 * worked on at least once a month.
 * green: within 14 days · yellow: 15–30 days · red: over 30 days or never.
 * A workstream with no open tasks has nothing to do and shows grey.
 */
export const FRESH_GREEN_DAYS = 14
export const FRESH_RED_DAYS = 30

export type Light = 'green' | 'yellow' | 'red' | 'none'

export const LIGHT_LABEL: Record<Light, string> = {
  green: 'Worked on in the last 2 weeks',
  yellow: 'Not worked on for over 2 weeks: due a touch this month',
  red: 'Not worked on for over 30 days',
  none: 'No open tasks',
}

const DAY = 86_400_000

export function daysSince(iso: string | null | undefined, now = Date.now()): number | null {
  if (!iso) return null
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / DAY))
}

export function lightFor(iso: string | null | undefined, now = Date.now()): Light {
  const d = daysSince(iso, now)
  if (d === null || d > FRESH_RED_DAYS) return 'red'
  return d > FRESH_GREEN_DAYS ? 'yellow' : 'green'
}

/** "today", "yesterday", "5 days ago", "never". */
export function agoText(iso: string | null | undefined, now = Date.now()): string {
  const d = daysSince(iso, now)
  if (d === null) return 'never'
  if (d === 0) return 'today'
  if (d === 1) return 'yesterday'
  return `${d} days ago`
}

function latest(tasks: Task[]): Task | undefined {
  let best: Task | undefined
  for (const t of tasks) if (t.lastWorkedAt && (!best || t.lastWorkedAt > best.lastWorkedAt!)) best = t
  return best
}

/** The task most recently worked on in a project, if any. */
export function lastWorkedTask(projectId: string): Task | undefined {
  return latest(store.list('tasks').filter((t) => t.projectId === projectId))
}

export interface WorkstreamFreshness {
  light: Light
  lastAt: string | null
  task?: Task
  open: number
}

export function workstreamFreshness(workstreamId: string, now = Date.now()): WorkstreamFreshness {
  const tasks = store.list('tasks').filter((t) => t.workstreamId === workstreamId)
  const open = tasks.filter((t) => t.status !== 'done').length
  const task = latest(tasks)
  const lastAt = task?.lastWorkedAt ?? null
  return { light: open ? lightFor(lastAt, now) : 'none', lastAt, task, open }
}

export function projectFreshness(projectId: string, now = Date.now()) {
  const task = lastWorkedTask(projectId)
  const lastAt = task?.lastWorkedAt ?? null
  const open = store.list('tasks').some((t) => t.projectId === projectId && t.status !== 'done')
  return { light: (open ? lightFor(lastAt, now) : 'none') as Light, lastAt, task }
}
