import { useSyncExternalStore } from 'react'
import {
  COLLECTIONS,
  DEFAULT_SETTINGS,
  type CollectionName,
  type Collections,
  type PlannerData,
  type PlannerSettings,
} from './types'

/** Task fields whose change counts as working on the task. */
const WORK_FIELDS = ['status', 'subtasks', 'notes'] as const

/**
 * The planner's single source of truth on this device.
 *
 * - Everything lives in memory and is cached in localStorage, so the app
 *   works offline and loads instantly.
 * - Every change is also queued for Supabase (see sync.ts), which flushes the
 *   queue whenever it is signed in and online.
 * - Every change can be undone.
 */

const DATA_KEY = 'nexus.planner.data.v1'
const SETTINGS_KEY = 'nexus.planner.settings.v1'
const QUEUE_KEY = 'nexus.planner.queue.v1'

export interface PendingOp {
  collection: CollectionName
  id: string
  op: 'upsert' | 'delete'
}

interface UndoEntry {
  label: string
  changes: { collection: CollectionName; id: string; before: unknown | null }[]
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  // RFC4122-ish fallback
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

function emptyData(): PlannerData {
  const d = {} as PlannerData
  for (const c of COLLECTIONS) (d as Record<string, unknown>)[c] = {}
  return d
}

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

class PlannerStore {
  data: PlannerData
  settings: PlannerSettings
  queue: PendingOp[]
  private undoStack: UndoEntry[] = []
  private batch: UndoEntry | null = null
  private listeners = new Set<() => void>()
  private version = 0
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  /** Called after local changes are queued (sync.ts hooks in here). */
  onQueued: (() => void) | null = null
  /** Last action that can be undone, for the toast. */
  lastAction: { label: string; at: number } | null = null

  constructor() {
    const loaded = load<Partial<PlannerData>>(DATA_KEY, {})
    this.data = { ...emptyData(), ...loaded }
    this.settings = { ...DEFAULT_SETTINGS, ...load<Partial<PlannerSettings>>(SETTINGS_KEY, {}) }
    this.queue = load<PendingOp[]>(QUEUE_KEY, [])
    // Another window of the planner (a pop-out) saved: take its copy so both windows match.
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.storageArea !== localStorage || !e.newValue) return
        try {
          if (e.key === DATA_KEY) this.data = { ...emptyData(), ...(JSON.parse(e.newValue) as Partial<PlannerData>) }
          else if (e.key === SETTINGS_KEY) this.settings = { ...DEFAULT_SETTINGS, ...(JSON.parse(e.newValue) as Partial<PlannerSettings>) }
          else if (e.key === QUEUE_KEY) this.queue = JSON.parse(e.newValue) as PendingOp[]
          else return
        } catch {
          return
        }
        this.version++
        for (const l of this.listeners) l()
      })
    }
  }

  // ---- subscription --------------------------------------------------------
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getVersion = () => this.version

  private emit() {
    this.version++
    for (const l of this.listeners) l()
    this.scheduleSave()
  }

  private scheduleSave() {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.persist()
    }, 250)
  }

  persist() {
    try {
      localStorage.setItem(DATA_KEY, JSON.stringify(this.data))
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings))
      localStorage.setItem(QUEUE_KEY, JSON.stringify(this.queue))
    } catch {
      // storage full — data stays in memory and in Supabase
    }
  }

  // ---- reads ---------------------------------------------------------------
  list<K extends CollectionName>(c: K): Collections[K][] {
    return Object.values(this.data[c]) as Collections[K][]
  }
  get<K extends CollectionName>(c: K, id: string | null | undefined): Collections[K] | undefined {
    if (!id) return undefined
    return this.data[c][id] as Collections[K] | undefined
  }

  // ---- writes --------------------------------------------------------------
  private record(c: CollectionName, id: string) {
    const before = this.data[c][id] ?? null
    const entry = this.batch
    if (entry) {
      if (!entry.changes.some((x) => x.collection === c && x.id === id)) {
        entry.changes.push({ collection: c, id, before: before ? structuredClone(before) : null })
      }
    }
  }

  private enqueue(c: CollectionName, id: string, op: 'upsert' | 'delete') {
    this.queue = this.queue.filter((q) => !(q.collection === c && q.id === id))
    this.queue.push({ collection: c, id, op })
    this.onQueued?.()
  }

  /**
   * Group several writes into one undoable action.
   * Nested calls join the outer action.
   */
  transact<T>(label: string, fn: () => T): T {
    if (this.batch) return fn()
    this.batch = { label, changes: [] }
    try {
      return fn()
    } finally {
      const entry = this.batch
      this.batch = null
      if (entry.changes.length) {
        this.undoStack.push(entry)
        if (this.undoStack.length > 100) this.undoStack.shift()
        this.lastAction = { label, at: Date.now() }
      }
      this.emit()
    }
  }

  put<K extends CollectionName>(c: K, row: Collections[K], label = 'Saved'): Collections[K] {
    return this.transact(label, () => {
      const at = new Date().toISOString()
      const next = { ...row, updatedAt: at } as Collections[K]
      if (c === 'tasks') {
        // Real work on an existing task (not a move, re-plan or import) marks it worked on.
        const prev = this.data.tasks[row.id] as Collections['tasks'] | undefined
        const t = next as Collections['tasks']
        if (prev && WORK_FIELDS.some((f) => JSON.stringify(prev[f]) !== JSON.stringify(t[f])) && t.lastWorkedAt === prev.lastWorkedAt) {
          t.lastWorkedAt = at
        }
      }
      this.record(c, row.id)
      ;(this.data[c] as Record<string, Collections[K]>)[row.id] = next
      this.enqueue(c, row.id, 'upsert')
      return next
    })
  }

  /** Save a record without an undo step (for logs such as AI calls). */
  log<K extends CollectionName>(c: K, row: Collections[K]): Collections[K] {
    const next = { ...row, updatedAt: new Date().toISOString() } as Collections[K]
    ;(this.data[c] as Record<string, Collections[K]>)[row.id] = next
    this.enqueue(c, row.id, 'upsert')
    this.emit()
    return next
  }

  patch<K extends CollectionName>(
    c: K,
    id: string,
    changes: Partial<Collections[K]>,
    label = 'Updated',
  ): Collections[K] | undefined {
    const cur = this.get(c, id)
    if (!cur) return undefined
    return this.put(c, { ...cur, ...changes }, label)
  }

  remove(c: CollectionName, id: string, label = 'Deleted') {
    if (!this.data[c][id]) return
    this.transact(label, () => {
      this.record(c, id)
      delete this.data[c][id]
      this.enqueue(c, id, 'delete')
    })
  }

  canUndo() {
    return this.undoStack.length > 0
  }

  undo() {
    const entry = this.undoStack.pop()
    if (!entry) return
    for (const ch of entry.changes.reverse()) {
      const table = this.data[ch.collection] as Record<string, unknown>
      if (ch.before) {
        table[ch.id] = { ...(ch.before as object), updatedAt: new Date().toISOString() }
        this.enqueue(ch.collection, ch.id, 'upsert')
      } else {
        delete table[ch.id]
        this.enqueue(ch.collection, ch.id, 'delete')
      }
    }
    this.lastAction = null
    this.emit()
  }

  setSettings(changes: Partial<PlannerSettings>) {
    this.settings = { ...this.settings, ...changes }
    this.emit()
  }

  // ---- used by sync --------------------------------------------------------
  /** Apply a row from the server unless a newer local edit is waiting. */
  applyRemote(c: CollectionName, row: Record<string, unknown> & { id: string }) {
    const local = this.data[c][row.id] as { updatedAt?: string } | undefined
    const pending = this.queue.some((q) => q.collection === c && q.id === row.id)
    if (pending && local) return false
    if (local && local.updatedAt && String(row.updatedAt) <= local.updatedAt) return false
    ;(this.data[c] as Record<string, unknown>)[row.id] = row
    return true
  }

  applyRemoteDelete(c: CollectionName, id: string) {
    const pending = this.queue.some((q) => q.collection === c && q.id === id)
    if (pending) return false
    if (!this.data[c][id]) return false
    delete this.data[c][id]
    return true
  }

  /** Notify listeners after a batch of remote changes. */
  remoteChanged() {
    this.emit()
  }

  dequeue(ops: PendingOp[]) {
    const done = new Set(ops.map((o) => `${o.collection}:${o.id}:${o.op}`))
    this.queue = this.queue.filter((q) => !done.has(`${q.collection}:${q.id}:${q.op}`))
    this.scheduleSave()
  }

  /** Queue every local row for upload (first sign-in on this device). */
  queueEverything() {
    for (const c of COLLECTIONS) {
      for (const id of Object.keys(this.data[c])) this.enqueue(c, id, 'upsert')
    }
    this.scheduleSave()
  }

  /** Replace all data (JSON import). Undoable as a single step is not offered. */
  replaceAll(data: Partial<PlannerData>) {
    const prevIds: PendingOp[] = []
    for (const c of COLLECTIONS) {
      for (const id of Object.keys(this.data[c])) prevIds.push({ collection: c, id, op: 'delete' })
    }
    this.data = { ...emptyData(), ...data }
    this.queue = []
    for (const p of prevIds) {
      if (!this.data[p.collection][p.id]) this.queue.push(p)
    }
    for (const c of COLLECTIONS) {
      for (const id of Object.keys(this.data[c])) this.queue.push({ collection: c, id, op: 'upsert' })
    }
    this.undoStack = []
    this.onQueued?.()
    this.emit()
  }
}

export const store = new PlannerStore()

/** Re-render the calling component whenever planner data changes. */
export function usePlanner(): PlannerStore {
  useSyncExternalStore(store.subscribe, store.getVersion)
  return store
}

export type { PlannerStore }
