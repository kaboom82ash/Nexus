import { store, newId } from './store'
import { addDays, parseYmd, periodKey, stepPeriod, todayStr, ymd } from './dates'
import {
  PROJECT_COLORS,
  type Cadence,
  type Contact,
  type Project,
  type Task,
  type Workstream,
  type WsLinkKind,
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

/** Hours a running timer has counted so far (0 when none runs). */
export function timerHours(task: Task, at = Date.now()): number {
  if (!task.timerStartedAt) return 0
  return Math.max(0, (at - Date.parse(task.timerStartedAt)) / 3_600_000)
}

/**
 * Stop a task's timer and log the time as work on its workstream (under a
 * minute is not logged). `hours` overrides what the timer counted. Returns
 * the hours logged.
 */
export function stopTimer(task: Task, hours?: number | null): number {
  const cur = store.get('tasks', task.id) ?? task
  if (!cur.timerStartedAt) return 0
  const raw = hours ?? timerHours(cur)
  const h = Math.round(Math.max(0, raw) * 100) / 100
  return store.transact(`Logged time on “${cur.title}”`, () => {
    store.patch('tasks', cur.id, { timerStartedAt: null, lastWorkedAt: now() })
    if (h < 1 / 60) return 0
    store.put('activity', {
      id: newId(),
      updatedAt: now(),
      projectId: cur.projectId,
      taskId: cur.id,
      workstreamId: cur.workstreamId,
      kind: 'work',
      hours: h,
      text: `Worked on “${cur.title}”`,
      at: now(),
    })
    return h
  })
}

/** Tasks with a timer running now. */
export function runningTimers(): Task[] {
  return store.list('tasks').filter((t) => !!t.timerStartedAt && t.status !== 'done')
}

/**
 * Start work on a task now: it shows as in progress, counts as worked on and
 * its timer starts. One timer runs at a time: another task's timer stops
 * (and logs its time), though that task stays in progress.
 */
export function startTask(task: Task) {
  store.transact(`Started “${task.title}”`, () => {
    for (const t of runningTimers()) if (t.id !== task.id) stopTimer(t)
    store.patch('tasks', task.id, { status: 'doing', lastWorkedAt: now(), timerStartedAt: task.timerStartedAt ?? now() })
    logActivity(task.projectId, task.id, `Started “${task.title}”`)
  })
}

/** Stop working on a task for now (back to to-do); its timer's time is logged. */
export function pauseTask(task: Task, hours?: number | null) {
  store.transact(`Paused “${task.title}”`, () => {
    stopTimer(task, hours)
    store.patch('tasks', task.id, { status: 'todo', lastWorkedAt: now() })
    logActivity(task.projectId, task.id, `Paused “${task.title}”`)
  })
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
  /** The routine a repeating task belongs to (set when the next copy is made). */
  routineId?: string | null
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
      routineId: input.routineId ?? null,
    })
    logActivity(t.projectId, t.id, `Created “${t.title}”`)
    if (t.recurrence !== 'none') {
      if (t.routineId && store.get('routineItems', t.routineId)) store.patch('routineItems', t.routineId, { taskId: t.id })
      else return linkTaskRoutine(t)
    }
    return t
  })
}

function nextOccurrence(date: string | null, rec: Task['recurrence']): string {
  const base = date ? parseYmd(date) : new Date()
  if (rec === 'daily') return ymd(addDays(base, 1))
  if (rec === 'weekly') return ymd(addDays(base, 7))
  if (rec === 'none') return ymd(base)
  return ymd(stepPeriod(rec, base))
}

/** Give a repeating task its routine (same title, workstream, cadence and hours). Returns the task as saved. */
export function linkTaskRoutine(task: Task): Task {
  if (task.recurrence === 'none') return task
  return store.transact(`Tracking “${task.title}” as a routine`, () => {
    const existing = task.routineId ? store.get('routineItems', task.routineId) : undefined
    if (existing) {
      store.patch('routineItems', existing.id, { cadence: task.recurrence as Cadence, taskId: task.id, workstreamId: task.workstreamId, projectId: task.projectId })
      return store.get('tasks', task.id) ?? task
    }
    const siblings = store.list('routineItems').filter((r) => r.projectId === task.projectId)
    const r = store.put('routineItems', {
      id: newId(),
      updatedAt: now(),
      projectId: task.projectId,
      workstreamId: task.workstreamId,
      taskId: task.id,
      cadence: task.recurrence as Cadence,
      section: 'core',
      title: task.title,
      estimateHours: task.estimateHours || null,
      startDate: task.dueDate && task.dueDate < todayStr() ? task.dueDate : todayStr(),
      sortOrder: siblings.length,
    })
    return store.patch('tasks', task.id, { routineId: r.id }) ?? task
  })
}

/**
 * Turn repeating on, change it or turn it off. On: the task gets a routine.
 * Off: the routine goes too, unless it already has a history, then it stays as a plain routine.
 */
export function setTaskRepeat(task: Task, rec: Task['recurrence']) {
  store.transact(rec === 'none' ? `“${task.title}” no longer repeats` : `“${task.title}” repeats ${rec}`, () => {
    const saved = store.patch('tasks', task.id, { recurrence: rec })
    if (rec !== 'none') {
      const linked = saved ? linkTaskRoutine(saved) : undefined
      // A finished task turned into a routine: its completion is the first
      // entry in the history, and the next occurrence is opened.
      if (linked && task.recurrence === 'none' && task.status === 'done' && linked.routineId) {
        const r = store.get('routineItems', linked.routineId)!
        const doneAt = task.completedAt ?? now()
        const period = periodKey(r.cadence, new Date(doneAt))
        if (r.startDate && r.startDate > doneAt.slice(0, 10)) store.patch('routineItems', r.id, { startDate: doneAt.slice(0, 10) })
        tickRoutine(r.id, period, task.estimateHours || null, doneAt)
        recordOutput(r.id, period, linked)
        const next = spawnNextCopy({ ...linked, dueDate: linked.dueDate ?? doneAt.slice(0, 10) }, r.id)
        store.patch('routineItems', r.id, { taskId: next.id })
      }
      return
    }
    const r = task.routineId ? store.get('routineItems', task.routineId) : undefined
    if (!r) return
    const hasHistory = store.list('routineChecks').some((c) => c.itemId === r.id)
    for (const t of store.list('tasks')) if (t.routineId === r.id) store.patch('tasks', t.id, { routineId: null })
    if (hasHistory) store.patch('routineItems', r.id, { taskId: null })
    else store.remove('routineItems', r.id)
  })
}

/** The period a repeating task's tick counts for: its due date's period when that has come, else now. */
export function taskRoutinePeriod(task: Task, cadence: Cadence): string {
  const today = todayStr()
  const d = task.dueDate && task.dueDate <= today ? parseYmd(task.dueDate) : new Date()
  const key = periodKey(cadence, d)
  // Done ahead of time: when this period is already ticked, it counts for the period it is due in.
  if (task.dueDate && task.dueDate > today && task.routineId) {
    const done = store.list('routineChecks').some((c) => c.itemId === task.routineId && c.period === key && (!c.status || c.status === 'done'))
    if (done) return periodKey(cadence, parseYmd(task.dueDate))
  }
  return key
}

/** Tick a routine's period as done (no-op when it already is). */
function tickRoutine(routineId: string, period: string, hours: number | null, completedAt = now()) {
  const r = store.get('routineItems', routineId)
  if (!r) return
  const ch = store.list('routineChecks').find((c) => c.itemId === routineId && c.period === period)
  if (ch && (!ch.status || ch.status === 'done')) return
  store.put('routineChecks', {
    ...(ch ?? { id: newId(), itemId: routineId, period }),
    updatedAt: now(),
    status: 'done',
    hours: ch?.hours ?? hours ?? r.estimateHours ?? null,
    completedAt,
  })
}

/** Keep the task's output file on the routine's record for that period, so the history shows it. */
function recordOutput(routineId: string, period: string, task: Task) {
  const o = task.output
  if (!o || !(o.url || o.ref)) return
  const ch = store.list('routineChecks').find((c) => c.itemId === routineId && c.period === period)
  if (!ch || ch.outputUrl || ch.outputName) return
  store.patch('routineChecks', ch.id, { outputUrl: o.url ?? null, outputName: o.name ?? null })
}

/**
 * The next copy of a repeating task. Time booked for later periods moves to it
 * (time left in the finished period is freed), and it is due on its first
 * booked session when there is one.
 */
function spawnNextCopy(task: Task, routineId: string | null) {
  const rec = task.recurrence === 'none' ? 'weekly' : task.recurrence
  // The occurrence this copy stood for: its due date's period (done early or late), else now.
  const donePeriod = periodKey(rec, task.dueDate ? parseYmd(task.dueDate) : new Date())
  const nowMs = Date.now()
  const later = store
    .list('blocks')
    .filter((b) => b.taskId === task.id && new Date(b.start).getTime() > nowMs && periodKey(rec, new Date(b.start)) > donePeriod)
    .sort((a, b) => a.start.localeCompare(b.start))
  const next = createTask({
    title: task.title,
    projectId: task.projectId,
    workstreamId: task.workstreamId,
    estimateHours: task.estimateHours,
    priority: task.priority,
    dueDate: later.length ? ymd(new Date(later[0].start)) : nextOccurrence(task.dueDate, rec),
    recurrence: rec,
    contactIds: task.contactIds,
    notes: task.notes,
    routineId,
  })
  // The next copy keeps what the output should be, not the finished file.
  if (task.output && (task.output.expected || task.output.name)) {
    store.patch('tasks', next.id, { output: { expected: task.output.expected ?? null, name: task.output.name ?? null } })
  }
  for (const b of later) store.patch('blocks', b.id, { taskId: next.id })
  nextCopyHook?.(next.id)
  return store.get('tasks', next.id) ?? next
}

/** Runs after a repeating task's next copy is made (the cadence planner keeps its sessions topped up). */
let nextCopyHook: ((taskId: string) => void) | null = null
export function setNextCopyHook(fn: (taskId: string) => void) {
  nextCopyHook = fn
}

/**
 * Complete or reopen a task. A repeating task also ticks its routine for the
 * period (pass routinePeriod null when the routine was already ticked) and
 * gets its next copy.
 */
export function toggleDone(task: Task, opts: { routinePeriod?: string | null; hours?: number | null } = {}) {
  const done = task.status !== 'done'
  store.transact(done ? `Completed “${task.title}”` : `Reopened “${task.title}”`, () => {
    // A running timer stops with the task; its time is what this occurrence took.
    const timed = done ? stopTimer(task, opts.hours) : 0
    store.patch('tasks', task.id, {
      status: done ? 'done' : 'todo',
      completedAt: done ? now() : null,
    })
    if (done) {
      const routine = task.routineId ? store.get('routineItems', task.routineId) : undefined
      if (routine) {
        const period = opts.routinePeriod ?? taskRoutinePeriod(task, routine.cadence)
        if (opts.routinePeriod !== null) tickRoutine(routine.id, period, timed || task.estimateHours || null)
        recordOutput(routine.id, opts.routinePeriod === null ? taskRoutinePeriod(task, routine.cadence) : period, task)
      }
      if (task.recurrence !== 'none') spawnNextCopy(task, routine?.id ?? null)
      // Free the time this task still had booked in the future (later periods moved on above).
      const nowIso = now()
      for (const b of store.list('blocks')) {
        if (b.taskId === task.id && b.start > nowIso) store.remove('blocks', b.id)
      }
    }
    logActivity(task.projectId, task.id, `${done ? 'Completed' : 'Reopened'} “${task.title}”`)
  })
}

/** Done occurrences of a routine, newest first, with the task copy that did each one when known. */
export function routineHistory(routineId: string) {
  const r = store.get('routineItems', routineId)
  const tasks = store.list('tasks').filter((t) => t.routineId === routineId && t.status === 'done' && t.completedAt)
  const used = new Set<string>()
  const pickTask = (period: string, day: string) => {
    const byDue = r ? tasks.find((t) => !used.has(t.id) && t.dueDate && periodKey(r.cadence, parseYmd(t.dueDate)) === period) : undefined
    const t = byDue ?? tasks.find((x) => !used.has(x.id) && !x.dueDate && x.completedAt!.slice(0, 10) === day)
    if (t) used.add(t.id)
    return t
  }
  return store
    .list('routineChecks')
    .filter((c) => c.itemId === routineId && (!c.status || c.status === 'done' || c.status === 'skipped'))
    .sort((a, b) => b.period.localeCompare(a.period))
    .map((c) => {
      const at = c.completedAt ?? c.updatedAt
      const task = pickTask(c.period, at.slice(0, 10))
      return { check: c, at, task }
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
    // A repeating task's routine follows it.
    if (task.routineId && store.get('routineItems', task.routineId)?.taskId === taskId) {
      store.patch('routineItems', task.routineId, { workstreamId, projectId: ws.projectId })
    }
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
    for (const r of store.list('routineItems')) if (r.taskId === taskId) store.patch('routineItems', r.id, { taskId: null })
    for (const o of store.list('tasks')) if (o.dependsOn?.includes(taskId)) store.patch('tasks', o.id, { dependsOn: o.dependsOn.filter((x) => x !== taskId) })
    store.remove('tasks', taskId)
  })
}

export function deleteWorkstream(id: string) {
  const ws = store.get('workstreams', id)
  if (!ws) return
  store.transact(`Deleted workstream “${ws.name}”`, () => {
    for (const t of store.list('tasks')) if (t.workstreamId === id) deleteTask(t.id)
    for (const s of store.list('routineSessions')) if (s.workstreamId === id) store.remove('routineSessions', s.id)
    // Routines stay with the project.
    for (const r of store.list('routineItems')) if (r.workstreamId === id) store.patch('routineItems', r.id, { workstreamId: null, taskId: null })
    // Bookmarks stay with the project.
    for (const b of store.list('bookmarks')) if (b.workstreamId === id) store.put('bookmarks', { ...b, workstreamId: null })
    for (const w of store.list('workstreams')) if (w.links?.some((l) => l.id === id)) store.put('workstreams', { ...w, links: w.links.filter((l) => l.id !== id) })
    store.remove('workstreams', id)
  })
}

/** Drag-and-drop type for moving a project (to nest it). */
export const PROJECT_MIME = 'application/x-nexus-project'

/** Direct sub-projects, in sidebar order. */
export function childProjects(id: string): Project[] {
  return sortedProjects().filter((x) => x.parentId === id)
}

/** True when `ancestorId` is `id` itself or sits above it. */
export function isWithin(id: string, ancestorId: string): boolean {
  let cur: string | null | undefined = id
  for (let guard = 0; cur && guard < 100; guard++) {
    if (cur === ancestorId) return true
    cur = store.get('projects', cur)?.parentId
  }
  return false
}

/**
 * Nest a project under another (or back to the top with null). Refuses to put
 * a project inside itself or one of its own sub-projects. Returns false then.
 */
export function setProjectParent(id: string, parentId: string | null): boolean {
  const pr = store.get('projects', id)
  if (!pr) return false
  if (parentId && (parentId === id || isWithin(parentId, id))) return false
  if ((pr.parentId ?? null) === parentId) return true
  const parent = parentId ? store.get('projects', parentId) : undefined
  store.patch('projects', id, { parentId }, parent ? `Moved “${pr.name}” under “${parent.name}”` : `Moved “${pr.name}” to the top level`)
  return true
}

/** Projects as a tree: each with its depth, parents before children. */
export function projectTree(filter: (p: Project) => boolean = () => true): { project: Project; depth: number }[] {
  const all = sortedProjects().filter(filter)
  const ids = new Set(all.map((x) => x.id))
  const out: { project: Project; depth: number }[] = []
  const walk = (parent: string | null, depth: number) => {
    for (const pr of all) {
      const pid = pr.parentId && ids.has(pr.parentId) ? pr.parentId : null
      if (pid !== parent) continue
      out.push({ project: pr, depth })
      if (depth < 20) walk(pr.id, depth + 1)
    }
  }
  walk(null, 0)
  return out
}

export function deleteProject(id: string) {
  const p = store.get('projects', id)
  if (!p) return
  store.transact(`Deleted project “${p.name}”`, () => {
    // Sub-projects move up a level rather than being deleted.
    for (const c of childProjects(id)) store.patch('projects', c.id, { parentId: p.parentId ?? null })
    for (const w of workstreamsOf(id)) deleteWorkstream(w.id)
    for (const r of store.list('routineItems')) {
      if (r.projectId !== id) continue
      for (const ch of store.list('routineChecks')) if (ch.itemId === r.id) store.remove('routineChecks', ch.id)
      store.remove('routineItems', r.id)
    }
    for (const c of ['links', 'fileSources', 'routineSessions', 'activity', 'bookmarks', 'feed', 'reminders'] as const) {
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


/** All sub-projects under a project, at any depth. */
export function descendants(id: string): Project[] {
  const out: Project[] = []
  const walk = (pid: string, guard: number) => {
    if (guard > 50) return
    for (const c of childProjects(pid)) {
      out.push(c)
      walk(c.id, guard + 1)
    }
  }
  walk(id, 0)
  return out
}

/** Projects a dashboard covers: just this one, or with its sub-projects when it is a parent. */
export function projectFamily(id: string): string[] {
  const pr = store.get('projects', id)
  if (!pr?.isParent) return [id]
  return [id, ...descendants(id).map((d) => d.id)]
}

export interface WsRelations {
  /** Must be finished before this one. */
  prereqs: Workstream[]
  /** Come after this one. */
  posts: Workstream[]
  related: Workstream[]
}

/** Links of a workstream in both directions (a prereq of B is stored once, on either side). */
export function wsRelations(id: string): WsRelations {
  const me = store.get('workstreams', id)
  const r: WsRelations = { prereqs: [], posts: [], related: [] }
  const add = (list: Workstream[], w?: Workstream) => w && !list.some((x) => x.id === w.id) && list.push(w)
  for (const l of me?.links ?? []) {
    const w = store.get('workstreams', l.id)
    add(l.kind === 'prereq' ? r.prereqs : l.kind === 'post' ? r.posts : r.related, w)
  }
  for (const w of store.list('workstreams')) {
    for (const l of w.links ?? []) {
      if (l.id !== id) continue
      add(l.kind === 'prereq' ? r.posts : l.kind === 'post' ? r.prereqs : r.related, w)
    }
  }
  return r
}

/** Open tasks left in a workstream. */
export const openTaskCount = (wsId: string) => store.list('tasks').filter((t) => t.workstreamId === wsId && t.status !== 'done').length

/** Prerequisites that still have open tasks. */
export function blockingPrereqs(id: string): Workstream[] {
  return wsRelations(id).prereqs.filter((w) => openTaskCount(w.id) > 0)
}

export function linkWorkstreams(id: string, otherId: string, kind: WsLinkKind): boolean {
  if (id === otherId) return false
  const me = store.get('workstreams', id)
  const other = store.get('workstreams', otherId)
  if (!me || !other) return false
  // A prereq that is also a follow-on (directly or through a chain) would be a loop.
  if (kind !== 'related') {
    const before = kind === 'prereq' ? otherId : id
    const after = kind === 'prereq' ? id : otherId
    if (comesAfter(before, after)) return false
  }
  store.transact(`Linked “${me.name}” and “${other.name}”`, () => {
    unlinkWorkstreams(id, otherId, true)
    store.put('workstreams', { ...store.get('workstreams', id)!, links: [...(store.get('workstreams', id)!.links ?? []), { id: otherId, kind }] })
  })
  return true
}

/** True when `a` already has to come after `b` through prereq / follow-on links. */
function comesAfter(a: string, b: string): boolean {
  const seen = new Set<string>()
  const stack = [a]
  while (stack.length) {
    const cur = stack.pop()!
    if (cur === b) return true
    if (seen.has(cur)) continue
    seen.add(cur)
    for (const w of wsRelations(cur).prereqs) stack.push(w.id)
  }
  return false
}

export function unlinkWorkstreams(id: string, otherId: string, quiet = false) {
  const run = () => {
    for (const [a, b] of [
      [id, otherId],
      [otherId, id],
    ]) {
      const w = store.get('workstreams', a)
      if (w?.links?.some((l) => l.id === b)) store.put('workstreams', { ...w, links: w.links.filter((l) => l.id !== b) })
    }
  }
  if (quiet) run()
  else store.transact('Removed workstream link', run)
}

// ---- Task dependencies ------------------------------------------------------------

/** Tasks this task waits on. */
export function taskPrereqs(task: Task): Task[] {
  return (task.dependsOn ?? []).map((id) => store.get('tasks', id)).filter((t): t is Task => !!t)
}

/** Tasks waiting on this one. */
export function taskDependents(taskId: string): Task[] {
  return store.list('tasks').filter((t) => t.dependsOn?.includes(taskId))
}

/** Prerequisites not done yet. */
export function openPrereqs(task: Task): Task[] {
  return taskPrereqs(task).filter((t) => t.status !== 'done')
}

/** Would `taskId` waiting on `prereqId` close a loop? */
function dependsTransitively(fromId: string, targetId: string, seen = new Set<string>()): boolean {
  if (fromId === targetId) return true
  if (seen.has(fromId)) return false
  seen.add(fromId)
  const t = store.get('tasks', fromId)
  return (t?.dependsOn ?? []).some((id) => dependsTransitively(id, targetId, seen))
}

/** Make `taskId` wait on `prereqId`. Returns an error message, or null when done. */
export function addTaskDependency(taskId: string, prereqId: string): string | null {
  const t = store.get('tasks', taskId)
  const pre = store.get('tasks', prereqId)
  if (!t || !pre) return 'That task no longer exists.'
  if (taskId === prereqId) return 'A task cannot wait on itself.'
  if (t.dependsOn?.includes(prereqId)) return null
  if (dependsTransitively(prereqId, taskId)) return `“${pre.title}” already waits on this task, so that would make a loop.`
  store.patch('tasks', taskId, { dependsOn: [...(t.dependsOn ?? []), prereqId] }, `“${t.title}” waits on “${pre.title}”`)
  return null
}

export function removeTaskDependency(taskId: string, prereqId: string) {
  const t = store.get('tasks', taskId)
  if (!t?.dependsOn) return
  store.patch('tasks', taskId, { dependsOn: t.dependsOn.filter((x) => x !== prereqId) }, 'Removed dependency')
}
