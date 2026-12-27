/**
 * Templates: save a project's setup, or one routine, and stamp it out again.
 *  - A project template carries its workstreams (names, colours, icons), its
 *    routines (with worksheets and prompts), its work sessions and slots, its
 *    email scan, its cloud folder links and, if chosen, its open tasks as a
 *    starter checklist. A new client, launch or tax year is set up in one go.
 *  - A routine template is one routine, worksheet included.
 * Nothing done is copied: no history, checks, logged time or links to email.
 */
import { newId, store } from './store'
import { createProject, createTask, createWorkstream, logActivity } from './actions'
import { todayStr } from './dates'
import type { Cadence, MailCriteria, MailScan, Project, RoutineItem, RoutineSession, Task, Template } from './types'

type WsT = { key: string; name: string; color: string | null; icon: string | null; sortOrder: number }
type RoutineT = Omit<RoutineItem, 'id' | 'updatedAt' | 'projectId' | 'workstreamId' | 'taskId' | 'lastRunAt' | 'startDate'> & { wsKey: string | null }
type SessionT = Omit<RoutineSession, 'id' | 'updatedAt' | 'projectId' | 'workstreamId'> & { wsKey: string | null }
type TaskT = Pick<Task, 'title' | 'notes' | 'estimateHours' | 'priority'> & { wsKey: string }

export interface ProjectTemplateData {
  project: Pick<Project, 'color' | 'icon' | 'goal' | 'weeklyHours' | 'keyInfo' | 'gmailQuery'> & { mailCriteria: MailCriteria | null; defaultWsKey: string | null; mailScans?: MailScan[] | null }
  workstreams: WsT[]
  routines: RoutineT[]
  sessions: SessionT[]
  folders: { kind: 'gdrive' | 'onedrive'; label: string; ref: string }[]
  tasks: TaskT[]
}

export interface RoutineTemplateData {
  routine: Omit<RoutineT, 'wsKey'>
}

export function templatesOf(kind: Template['kind']): Template[] {
  return store
    .list('templates')
    .filter((t) => t.kind === kind)
    .sort((a, b) => a.name.localeCompare(b.name))
}

function stripRoutine(r: RoutineItem): Omit<RoutineT, 'wsKey'> {
  const { id: _i, updatedAt: _u, projectId: _p, workstreamId: _w, taskId: _t, lastRunAt: _l, startDate: _s, ...rest } = r
  return rest
}

/** What a project's template would hold. */
export function projectTemplateData(projectId: string, withTasks: boolean): ProjectTemplateData {
  const pr = store.get('projects', projectId)!
  const ws = store.list('workstreams').filter((w) => w.projectId === projectId).sort((a, b) => a.sortOrder - b.sortOrder)
  const { defaultWorkstreamId, ...crit } = pr.mailCriteria ?? ({} as MailCriteria)
  return {
    project: {
      color: pr.color,
      icon: pr.icon,
      goal: pr.goal,
      weeklyHours: pr.weeklyHours,
      keyInfo: pr.keyInfo,
      gmailQuery: pr.gmailQuery,
      mailCriteria: pr.mailCriteria ? (crit as MailCriteria) : null,
      defaultWsKey: defaultWorkstreamId ?? null,
      mailScans: pr.mailScans?.length ? pr.mailScans.map((x) => ({ ...x, criteria: { ...x.criteria, defaultWorkstreamId: null } })) : null,
    },
    workstreams: ws.map((w) => ({ key: w.id, name: w.name, color: w.color ?? null, icon: w.icon ?? null, sortOrder: w.sortOrder })),
    // Routines that only track a repeating task come back with that task, so leave them out.
    routines: store
      .list('routineItems')
      .filter((r) => r.projectId === projectId && !r.taskId)
      .map((r) => ({ ...stripRoutine(r), wsKey: r.workstreamId ?? null })),
    sessions: store
      .list('routineSessions')
      .filter((s) => s.projectId === projectId)
      .map(({ id: _i, updatedAt: _u, projectId: _p, workstreamId, ...rest }) => ({ ...rest, wsKey: workstreamId ?? null })),
    // Folders on this computer can't travel; cloud folders can.
    folders: store
      .list('fileSources')
      .filter((f) => f.projectId === projectId && (f.kind === 'gdrive' || f.kind === 'onedrive'))
      .map((f) => ({ kind: f.kind as 'gdrive' | 'onedrive', label: f.label, ref: f.ref })),
    tasks: withTasks
      ? store
          .list('tasks')
          .filter((t) => t.projectId === projectId && t.status !== 'done' && !t.routineId)
          .map((t) => ({ title: t.title, notes: t.notes, estimateHours: t.estimateHours, priority: t.priority, wsKey: t.workstreamId }))
      : [],
  }
}

export function saveProjectTemplate(projectId: string, name: string, description: string, withTasks: boolean): Template {
  const pr = store.get('projects', projectId)!
  return store.put(
    'templates',
    {
      id: newId(),
      updatedAt: new Date().toISOString(),
      kind: 'project',
      name,
      icon: pr.icon || '📁',
      description,
      data: projectTemplateData(projectId, withTasks) as unknown as Record<string, unknown>,
    },
    `Saved template ${name}`,
  )
}

export function saveRoutineTemplate(item: RoutineItem, name = item.title): Template {
  return store.put(
    'templates',
    {
      id: newId(),
      updatedAt: new Date().toISOString(),
      kind: 'routine',
      name,
      icon: item.outputKind === 'worksheet' ? '🧾' : '🔁',
      description: `${item.cadence} routine${item.outputKind === 'worksheet' ? ' with a worksheet' : ''}`,
      data: { routine: stripRoutine(item) } as unknown as Record<string, unknown>,
    },
    `Saved routine template ${name}`,
  )
}

/** A short line on what a project template holds. */
export function describeProjectTemplate(t: Template): string {
  const d = t.data as unknown as ProjectTemplateData
  const n = (k: number, w: string) => (k ? `${k} ${w}${k === 1 ? '' : 's'}` : '')
  return [
    n(d.workstreams?.length ?? 0, 'workstream'),
    n(d.routines?.length ?? 0, 'routine'),
    n(d.sessions?.length ?? 0, 'work session'),
    d.project?.mailScans?.length ? `${d.project.mailScans.length} email scan${d.project.mailScans.length > 1 ? 's' : ''}` : d.project?.mailCriteria ? 'email scan' : '',
    n(d.folders?.length ?? 0, 'folder'),
    n(d.tasks?.length ?? 0, 'starter task'),
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Make a new project from a template. Returns the project. */
export function createFromTemplate(t: Template, name: string, extra: Partial<Project> = {}): Project {
  const d = t.data as unknown as ProjectTemplateData
  return store.transact(`New project ${name} from ${t.name}`, () => {
    const pr = createProject(name, {
      color: d.project.color,
      icon: d.project.icon,
      goal: d.project.goal ?? '',
      weeklyHours: d.project.weeklyHours ?? 0,
      keyInfo: d.project.keyInfo ?? '',
      gmailQuery: d.project.gmailQuery ?? '',
      ...extra,
    })
    // createProject adds "General"; reuse it when the template has one.
    const general = store.list('workstreams').find((w) => w.projectId === pr.id)
    const wsIds = new Map<string, string>()
    let usedGeneral = false
    for (const w of [...(d.workstreams ?? [])].sort((a, b) => a.sortOrder - b.sortOrder)) {
      if (!usedGeneral && general && w.name === general.name) {
        store.patch('workstreams', general.id, { color: w.color, icon: w.icon, sortOrder: w.sortOrder })
        wsIds.set(w.key, general.id)
        usedGeneral = true
        continue
      }
      const nw = createWorkstream(pr.id, w.name)
      store.patch('workstreams', nw.id, { color: w.color, icon: w.icon, sortOrder: w.sortOrder })
      wsIds.set(w.key, nw.id)
    }
    if (general && !usedGeneral && (d.workstreams ?? []).length) store.remove('workstreams', general.id)
    const firstWs = () => wsIds.values().next().value ?? general?.id ?? store.list('workstreams').find((w) => w.projectId === pr.id)?.id
    const ws = (key: string | null) => (key ? wsIds.get(key) ?? null : null)

    if (d.project.mailCriteria) store.patch('projects', pr.id, { mailCriteria: { ...d.project.mailCriteria, defaultWorkstreamId: ws(d.project.defaultWsKey) } })
    if (d.project.mailScans?.length) store.patch('projects', pr.id, { mailScans: d.project.mailScans })
    const at = new Date().toISOString()
    for (const r of d.routines ?? []) {
      const { wsKey, ...rest } = r
      store.put('routineItems', { ...rest, id: newId(), updatedAt: at, projectId: pr.id, workstreamId: ws(wsKey), startDate: todayStr(), lastRunAt: null, taskId: null })
    }
    for (const s of d.sessions ?? []) {
      const { wsKey, ...rest } = s
      store.put('routineSessions', { ...rest, id: newId(), updatedAt: at, projectId: pr.id, workstreamId: ws(wsKey) })
    }
    for (const f of d.folders ?? []) store.put('fileSources', { id: newId(), updatedAt: at, projectId: pr.id, kind: f.kind, label: f.label, ref: f.ref })
    for (const task of d.tasks ?? []) {
      const wsId = ws(task.wsKey) ?? firstWs()
      if (wsId) createTask({ title: task.title, notes: task.notes, estimateHours: task.estimateHours, priority: task.priority, projectId: pr.id, workstreamId: wsId })
    }
    logActivity(pr.id, null, `Set up from template “${t.name}”`)
    return pr
  })
}

/** Add a routine from a template to a project (or as a personal routine). */
export function routineFromTemplate(t: Template, projectId: string | null, workstreamId: string | null = null): RoutineItem {
  const d = t.data as unknown as RoutineTemplateData
  const max = store.list('routineItems').filter((r) => (r.projectId ?? null) === projectId).reduce((m, r) => Math.max(m, r.sortOrder), 0)
  return store.put(
    'routineItems',
    {
      ...d.routine,
      cadence: d.routine.cadence as Cadence,
      id: newId(),
      updatedAt: new Date().toISOString(),
      projectId,
      workstreamId,
      taskId: null,
      lastRunAt: null,
      startDate: todayStr(),
      sortOrder: max + 1,
    },
    `Added routine ${d.routine.title} from a template`,
  )
}
