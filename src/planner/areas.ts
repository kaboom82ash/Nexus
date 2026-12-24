/**
 * Areas: top-level groups such as Work, Family or Finances. An area holds
 * projects and only rolls them up (hours, open work, routines). A sub-project
 * belongs to the area of the project it sits in.
 */
import { newId, store } from './store'
import { addDays, startOfWeek } from './dates'
import { logActivity } from './actions'
import type { Area, Project } from './types'

export const AREA_COLORS = ['#6366f1', '#0ea5e9', '#22c55e', '#f59e0b', '#ec4899', '#14b8a6', '#a855f7', '#ef4444']

export function sortedAreas(): Area[] {
  return store.list('areas').sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
}

export function createArea(name: string, extra: Partial<Area> = {}): Area {
  const all = store.list('areas')
  return store.put(
    'areas',
    {
      id: newId(),
      updatedAt: new Date().toISOString(),
      name,
      icon: '',
      color: AREA_COLORS[all.length % AREA_COLORS.length],
      sortOrder: all.reduce((m, a) => Math.max(m, a.sortOrder), 0) + 1,
      targetHours: null,
      ...extra,
    },
    `Added area ${name}`,
  )
}

/** The area a project counts under: its own, else the one of the project it sits in. */
export function areaIdOf(project: Project | undefined): string | null {
  let p = project
  for (let guard = 0; p && guard < 20; guard++) {
    if (p.areaId && store.get('areas', p.areaId)) return p.areaId
    p = p.parentId ? store.get('projects', p.parentId) : undefined
  }
  return null
}

export function areaProjects(areaId: string): Project[] {
  return store.list('projects').filter((p) => areaIdOf(p) === areaId)
}

export function setProjectArea(projectId: string, areaId: string | null) {
  const pr = store.get('projects', projectId)
  if (!pr) return
  const area = areaId ? store.get('areas', areaId) : null
  store.transact(area ? `Moved ${pr.name} to ${area.name}` : `Took ${pr.name} out of its area`, () => {
    // A sub-project moved to another area leaves its parent.
    const parentArea = pr.parentId ? areaIdOf(store.get('projects', pr.parentId)) : null
    store.patch('projects', projectId, { areaId, ...(pr.parentId && parentArea !== areaId ? { parentId: null } : {}) })
    logActivity(projectId, null, area ? `Moved into area ${area.name}` : 'Taken out of its area')
  })
}

export function deleteArea(id: string) {
  const a = store.get('areas', id)
  if (!a) return
  store.transact(`Deleted area ${a.name}`, () => {
    for (const p of store.list('projects')) if (p.areaId === id) store.patch('projects', p.id, { areaId: null })
    store.remove('areas', id)
  })
}

/** Turn a parent project's family into an area: its sub-projects move into the area (the parent too). */
export function areaFromParent(projectId: string): Area | null {
  const pr = store.get('projects', projectId)
  if (!pr) return null
  return store.transact(`Made area ${pr.name}`, () => {
    const area = createArea(pr.name, { icon: pr.icon || '', color: pr.color })
    for (const kid of store.list('projects').filter((x) => x.parentId === projectId)) store.patch('projects', kid.id, { parentId: null, areaId: area.id })
    store.patch('projects', projectId, { areaId: area.id, isParent: false })
    return area
  })
}

/** Hours actually spent per project in a week: work logged by hand and routine time ticked off. */
export function hoursByProject(weekStart = startOfWeek(new Date())): Map<string, number> {
  const from = weekStart.getTime()
  const to = addDays(weekStart, 7).getTime()
  const out = new Map<string, number>()
  const add = (when: string | null | undefined, pid: string | null | undefined, h: number | null | undefined) => {
    if (!when || !pid || !h || h <= 0) return
    const t = Date.parse(when)
    if (t < from || t >= to) return
    out.set(pid, (out.get(pid) ?? 0) + h)
  }
  for (const a of store.list('activity')) {
    if (a.kind !== 'work') continue
    add(a.at, a.projectId ?? (a.workstreamId ? store.get('workstreams', a.workstreamId)?.projectId : null), a.hours)
  }
  for (const c of store.list('routineChecks')) {
    if (c.status && c.status !== 'done') continue
    add(c.completedAt, store.get('routineItems', c.itemId)?.projectId, c.hours)
  }
  return out
}

/** Hours spent per area this week (key '' = no area). */
export function hoursByArea(weekStart = startOfWeek(new Date())): Map<string, number> {
  const byProject = hoursByProject(weekStart)
  const out = new Map<string, number>()
  for (const [pid, h] of byProject) {
    const key = areaIdOf(store.get('projects', pid)) ?? ''
    out.set(key, (out.get(key) ?? 0) + h)
  }
  return out
}

/** Project tree entries grouped under their areas, areas in order, then those with none. */
export function areaGroups<T extends { project: Project }>(entries: T[]): { key: string; area: Area | null; entries: T[] }[] {
  const areas = sortedAreas()
  if (!areas.length) return [{ key: 'all', area: null, entries }]
  const groups = areas.map((a) => ({ key: a.id, area: a as Area | null, entries: [] as T[] }))
  const none = { key: 'none', area: null as Area | null, entries: [] as T[] }
  for (const e of entries) {
    const id = areaIdOf(e.project)
    const g = id ? groups.find((x) => x.key === id) : undefined
    ;(g ?? none).entries.push(e)
  }
  return [...groups, none].filter((g) => g.entries.length || g.area)
}
