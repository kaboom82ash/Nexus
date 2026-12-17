import { store, newId } from './store'
import { addDays, parseYmd, todayStr, ymd } from './dates'
import {
  PROJECT_COLORS,
  type Contact,
  type Project,
  type Task,
  type Workstream,
} from './types'

/** Domain operations. Each one is a single undoable step. */

const now = () => new Date().toISOString()

export function logActivity(projectId: string | null, taskId: string | null, text: string) {
  store.put('activity', { id: newId(), updatedAt: now(), projectId, taskId, text, at: now() })
}

/** Mark a task as worked on now (for work that doesn't change its own fields, like linking a file). */
export function touchTask(id: string) {
  store.patch('tasks', id, { lastWorkedAt: now() }, 'Worked on task')
}

export function sortedProjects(): Project[] {
  return store.list('projects').sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
}

export function workstreamsOf(projectId: string): Workstream[] {
  return store
    .list('workstreams')
    .filter((w) => w.projectId === projectId)
    .sort((a, b) => a.sortOrder - b.sortOrder)
}

export function tasksOf(filter: (t: Task) => boolean): Task[] {
  return store.list('tasks').filter(filter).sort(compareTasks)
}

const PRIO = { high: 0, med: 1, low: 2 } as const
export function compareTasks(a: Task, b: Task): number {
  if ((a.status === 'done') !== (b.status === 'done')) return a.status === 'done' ? 1 : -1
  return a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt)
}

/** Order used by "what should I do next": due, priority, this week, age. */
export function compareUrgency(a: Task, b: Task): number {
  const ad = a.dueDate ?? '9999'
  const bd = b.dueDate ?? '9999'
  if (ad !== bd) return ad < bd ? -1 : 1
  if (a.priority !== b.priority) return PRIO[a.priority] - PRIO[b.priority]
  if (a.thisWeek !== b.thisWeek) return a.thisWeek ? -1 : 1
  return a.createdAt.localeCompare(b.createdAt)
}

export function isOverdue(t: Task): boolean {
  return t.status !== 'done' && !!t.dueDate && t.dueDate < todayStr()
}

export function createProject(name: string, extra: Partial<Project> = {}): Project {
  return store.transact(`Added project “${name}”`, () => {
    const count = store.list('projects').length
    const project = store.put('projects', {
      id: newId(),
      updatedAt: now(),
      name,
      color: PROJECT_COLORS[count % PROJECT_COLORS.length],
      icon: '📁',
      goal: '',
      status: 'active',
      weeklyHours: 0,
      keyInfo: '',
      gmailQuery: '',
      sortOrder: count,
      ...extra,
    })
    if (!extra.id) createWorkstream(project.id, 'General')
    return project
  })
}

export function createWorkstream(projectId: string, name: string): Workstream {
  const order = workstreamsOf(projectId).length
  return store.put(
    'workstreams',
    { id: newId(), updatedAt: now(), projectId, name, sortOrder: order },
    `Added workstream “${name}”`,
  )
}

export function findProjectByName(name: string): Project | undefined {
  const n = name.trim().toLowerCase()
  return store.list('projects').find((p) => p.name.toLowerCase() === n)
}

export function findWorkstream(projectId: string, name: string): Workstream | undefined {
  const n = name.trim().toLowerCase()
  return workstreamsOf(projectId).find((w) => w.name.toLowerCase() === n)
}

export function ensureProject(name: string): Project {
  return findProjectByName(name) ?? createProject(name)
}

export function ensureWorkstream(projectId: string, name?: string | null): Workstream {
  if (name) return findWorkstream(projectId, name) ?? createWorkstream(projectId, name)
  return workstreamsOf(projectId)[0] ?? createWorkstream(projectId, 'General')
}

export function ensureContact(name: string, email?: string): Contact {
  const n = name.trim().toLowerCase()
  const e = email?.toLowerCase()
  const existing = store
    .list('contacts')
    .find((c) => c.name.toLowerCase() === n || (e && c.emails.some((x) => x.toLowerCase() === e)))
  if (existing) {
    if (e && !existing.emails.some((x) => x.toLowerCase() === e)) {
      return store.patch('contacts', existing.id, { emails: [...existing.emails, email!] })!
    }
    return existing
  }
  return store.put(
    'contacts',
    {
      id: newId(),
      updatedAt: now(),
      name: name.trim(),
      emails: email ? [email] : [],
      phone: '',
      company: '',
      role: '',
      notes: '',
    },
    `Added contact ${name}`,
  )
}

export interface NewTaskInput {
  title: string
  projectId: string
  workstreamId?: string
  estimateHours?: number
  priority?: Task['priority']
  dueDate?: string | null
  followUpDate?: string | null
  thisWeek?: boolean
  recurrence?: Task['recurrence']
  contactIds?: string[]
  notes?: string
  status?: Task['status']
  starred?: boolean
  completedAt?: string | null
}

export function createTask(input: NewTaskInput): Task {
  return store.transact(`Added “${input.title}”`, () => {
    const ws = input.workstreamId
      ? store.get('workstreams', input.workstreamId)!
      : ensureWorkstream(input.projectId)
    const siblings = store.list('tasks').filter((t) => t.workstreamId === ws.id)
    const t = store.put('tasks', {
      id: newId(),
      updatedAt: now(),
      projectId: input.projectId,
      workstreamId: ws.id,
      title: input.title,
      notes: input.notes ?? '',
      estimateHours: input.estimateHours ?? 0.5,
      priority: input.priority ?? 'med',
      status: input.status ?? 'todo',
      dueDate: input.dueDate ?? null,
      followUpDate: input.followUpDate ?? null,
      thisWeek: input.thisWeek ?? false,
      starred: input.starred ?? false,
      recurrence: input.recurrence ?? 'none',
      subtasks: [],
      contactIds: input.contactIds ?? [],
      sortOrder: siblings.length ? Math.max(...siblings.map((s) => s.sortOrder)) + 1 : 0,
      createdAt: now(),
      completedAt: input.completedAt ?? null,
    })
    logActivity(t.projectId, t.id, `Created “${t.title}”`)
    return t
  })
}

function nextOccurrence(date: string | null, rec: Task['recurrence']): string {
  const base = date ? parseYmd(date) : new Date()
  if (rec === 'daily') return ymd(addDays(base, 1))
  if (rec === 'weekly') return ymd(addDays(base, 7))
  const d = new Date(base)
  d.setMonth(d.getMonth() + 1)
  return ymd(d)
}

export function toggleDone(task: Task) {
  const done = task.status !== 'done'
  store.transact(done ? `Completed “${task.title}”` : `Reopened “${task.title}”`, () => {
    store.patch('tasks', task.id, {
      status: done ? 'done' : 'todo',
      completedAt: done ? now() : null,
    })
    if (done) {
      // Free the time this task still had booked in the future.
      const nowIso = now()
      for (const b of store.list('blocks')) {
        if (b.taskId === task.id && b.start > nowIso) store.remove('blocks', b.id)
      }
      if (task.recurrence !== 'none') {
        createTask({
          title: task.title,
          projectId: task.projectId,
          workstreamId: task.workstreamId,
          estimateHours: task.estimateHours,
          priority: task.priority,
          dueDate: nextOccurrence(task.dueDate, task.recurrence),
          recurrence: task.recurrence,
          contactIds: task.contactIds,
          notes: task.notes,
        })
      }
    }
    logActivity(task.projectId, task.id, `${done ? 'Completed' : 'Reopened'} “${task.title}”`)
  })
}

export function moveTask(taskId: string, workstreamId: string, beforeTaskId?: string | null) {
  const ws = store.get('workstreams', workstreamId)
  const task = store.get('tasks', taskId)
  if (!ws || !task) return
  const siblings = tasksOf((t) => t.workstreamId === workstreamId && t.id !== taskId)
  let sortOrder: number
  const idx = beforeTaskId ? siblings.findIndex((t) => t.id === beforeTaskId) : -1
  if (idx < 0) sortOrder = siblings.length ? siblings[siblings.length - 1].sortOrder + 1 : 0
  else if (idx === 0) sortOrder = siblings[0].sortOrder - 1
  else sortOrder = (siblings[idx - 1].sortOrder + siblings[idx].sortOrder) / 2
  store.transact(`Moved “${task.title}”`, () => {
    store.patch('tasks', taskId, { workstreamId, projectId: ws.projectId, sortOrder })
    // Links that belong to the task follow it to the new project.
    if (ws.projectId !== task.projectId) {
      for (const l of store.list('links')) {
        if (l.taskId === taskId) store.patch('links', l.id, { projectId: ws.projectId })
      }
    }
  })
}

export function moveWorkstream(workstreamId: string, projectId: string) {
  const ws = store.get('workstreams', workstreamId)
  if (!ws) return
  store.transact(`Moved workstream “${ws.name}”`, () => {
    store.patch('workstreams', workstreamId, {
      projectId,
      sortOrder: workstreamsOf(projectId).length,
    })
    for (const t of store.list('tasks')) {
      if (t.workstreamId === workstreamId) store.patch('tasks', t.id, { projectId })
    }
    for (const s of store.list('routineSessions')) {
      if (s.workstreamId === workstreamId) store.patch('routineSessions', s.id, { projectId })
    }
  })
}

export function deleteTask(taskId: string) {
  const t = store.get('tasks', taskId)
  if (!t) return
  store.transact(`Deleted “${t.title}”`, () => {
    for (const b of store.list('blocks')) if (b.taskId === taskId) store.remove('blocks', b.id)
    for (const l of store.list('links')) if (l.taskId === taskId) store.remove('links', l.id)
    store.remove('tasks', taskId)
  })
}

export function deleteWorkstream(id: string) {
  const ws = store.get('workstreams', id)
  if (!ws) return
  store.transact(`Deleted workstream “${ws.name}”`, () => {
    for (const t of store.list('tasks')) if (t.workstreamId === id) deleteTask(t.id)
    for (const s of store.list('routineSessions')) if (s.workstreamId === id) store.remove('routineSessions', s.id)
    store.remove('workstreams', id)
  })
}

export function deleteProject(id: string) {
  const p = store.get('projects', id)
  if (!p) return
  store.transact(`Deleted project “${p.name}”`, () => {
    for (const w of workstreamsOf(id)) deleteWorkstream(w.id)
    for (const r of store.list('routineItems')) {
      if (r.projectId !== id) continue
      for (const ch of store.list('routineChecks')) if (ch.itemId === r.id) store.remove('routineChecks', ch.id)
      store.remove('routineItems', r.id)
    }
    for (const c of ['links', 'fileSources', 'routineSessions', 'activity'] as const) {
      for (const r of store.list(c)) {
        if ((r as { projectId: string | null }).projectId === id) store.remove(c, r.id)
      }
    }
    store.remove('projects', id)
  })
}

export function projectStats(projectId: string) {
  const tasks = store.list('tasks').filter((t) => t.projectId === projectId)
  const done = tasks.filter((t) => t.status === 'done')
  const open = tasks.filter((t) => t.status !== 'done')
  return {
    total: tasks.length,
    done: done.length,
    open: open.length,
    overdue: open.filter(isOverdue).length,
    hoursOpen: open.reduce((s, t) => s + (t.estimateHours || 0), 0),
    hoursDone: done.reduce((s, t) => s + (t.estimateHours || 0), 0),
    thisWeek: open.filter((t) => t.thisWeek).length,
  }
}

/** "Call back" = tasks in a workstream/project named Call Back, or waiting with a follow-up due. */
export function callBackTasks(): Task[] {
  const today = todayStr()
  return store
    .list('tasks')
    .filter((t) => {
      if (t.status === 'done') return false
      const ws = store.get('workstreams', t.workstreamId)
      const pr = store.get('projects', t.projectId)
      const named = /call\s*-?\s*back/i.test(ws?.name ?? '') || /call\s*-?\s*back/i.test(pr?.name ?? '')
      return named || (t.status === 'waiting' && !!t.followUpDate && t.followUpDate <= today)
    })
    .sort(compareUrgency)
}

