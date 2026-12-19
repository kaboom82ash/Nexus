import { createClient, type SupabaseClient, type Session } from '@supabase/supabase-js'
import { useSyncExternalStore } from 'react'
import { COLLECTIONS, TABLES, type CollectionName } from './types'
import { store, type PendingOp } from './store'

/**
 * Supabase persistence for the planner.
 *
 * Only the project URL and the public "anon" (publishable) key are ever used
 * in the browser. Never paste the service-role key here.
 */

const URL_KEY = 'nexus.supabase.url'
const KEY_KEY = 'nexus.supabase.anonKey'
const SYNCED_USER_KEY = 'nexus.supabase.syncedUser'

export type SyncState =
  | 'off' // not configured
  | 'signed-out'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'error'

interface Status {
  state: SyncState
  message: string
  email: string | null
  pending: number
  lastSynced: string | null
}

let status: Status = {
  state: 'off',
  message: '',
  email: null,
  pending: store.queue.length,
  lastSynced: null,
}
const listeners = new Set<() => void>()
function setStatus(next: Partial<Status>) {
  status = { ...status, ...next, pending: store.queue.length }
  for (const l of listeners) l()
}
export function useSyncStatus(): Status {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => status,
  )
}

// ---- configuration --------------------------------------------------------
export function getSupabaseConfig(): { url: string; key: string } {
  const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? ''
  const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? ''
  let url = envUrl.trim()
  let key = envKey.trim()
  try {
    url = url || (localStorage.getItem(URL_KEY) ?? '').trim()
    key = key || (localStorage.getItem(KEY_KEY) ?? '').trim()
  } catch {
    /* ignore */
  }
  return { url, key }
}

export function looksLikeServiceKey(key: string): boolean {
  // Legacy JWT keys carry the role in their payload; new keys use a prefix.
  if (key.startsWith('sb_secret_')) return true
  try {
    const payload = JSON.parse(atob(key.split('.')[1] ?? ''))
    return payload?.role === 'service_role'
  } catch {
    return false
  }
}

export function setSupabaseConfig(url: string, key: string) {
  if (looksLikeServiceKey(key)) {
    throw new Error(
      'That is a secret (service-role) key. Use the anon / publishable key instead — the secret key must never be put in a web page.',
    )
  }
  localStorage.setItem(URL_KEY, url.trim())
  localStorage.setItem(KEY_KEY, key.trim())
  client = null
  void startSync()
}

let client: SupabaseClient | null = null
function getClient(): SupabaseClient | null {
  const { url, key } = getSupabaseConfig()
  if (!url || !key) return null
  if (!client) {
    client = createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  }
  return client
}

// ---- auth -----------------------------------------------------------------
function redirectUrl(): string {
  return window.location.origin + window.location.pathname
}

export async function signInWithGoogle() {
  const c = getClient()
  if (!c) throw new Error('Add your Supabase URL and anon key first')
  const { error } = await c.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: redirectUrl() },
  })
  if (error) throw error
}

export async function signInWithEmail(email: string) {
  const c = getClient()
  if (!c) throw new Error('Add your Supabase URL and anon key first')
  const { error } = await c.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: redirectUrl() },
  })
  if (error) throw error
}

export async function signOut() {
  const c = getClient()
  await c?.auth.signOut()
  stopRealtime()
  setStatus({ state: 'signed-out', email: null })
}

// ---- field mapping ----------------------------------------------------------
const toSnake = (k: string) => k.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase())
const toCamel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())

function rowToDb(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) out[toSnake(k)] = v === undefined ? null : v
  return out
}
function rowFromDb(row: Record<string, unknown>): Record<string, unknown> & { id: string } {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    if (k === 'user_id') continue
    out[toCamel(k)] = v
  }
  // Normalise timestamps to the same ISO format the client writes.
  if (typeof out.updatedAt === 'string') out.updatedAt = new Date(out.updatedAt).toISOString()
  if (typeof out.estimateHours === 'string') out.estimateHours = Number(out.estimateHours)
  if (typeof out.weeklyHours === 'string') out.weeklyHours = Number(out.weeklyHours)
  return out as Record<string, unknown> & { id: string }
}

const collectionByTable = Object.fromEntries(
  COLLECTIONS.map((c) => [TABLES[c], c]),
) as Record<string, CollectionName>

// ---- pull / push ------------------------------------------------------------
let session: Session | null = null
/** The signed-in user's Supabase access token, for calling Edge Functions. */
export function currentAccessToken(): string | null {
  return session?.access_token ?? null
}
const signedInListeners = new Set<() => void>()
/** Called each time a Supabase session becomes available. */
export function onSupabaseSignedIn(fn: () => void): () => void {
  signedInListeners.add(fn)
  return () => signedInListeners.delete(fn)
}
let flushing = false
let flushAgain = false

async function pullAll(c: SupabaseClient) {
  let changed = false
  for (const col of COLLECTIONS) {
    const rows: Record<string, unknown>[] = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await c.from(TABLES[col]).select('*').range(from, from + 999)
      if (error) throw new Error(`${TABLES[col]}: ${error.message}`)
      rows.push(...(data ?? []))
      if (!data || data.length < 1000) break
    }
    const serverIds = new Set<string>()
    for (const r of rows) {
      const row = rowFromDb(r)
      serverIds.add(row.id)
      if (store.applyRemote(col, row)) changed = true
    }
    // Rows that exist here but not on the server, and are not waiting to be
    // uploaded, were deleted on another device.
    for (const id of Object.keys(store.data[col])) {
      if (!serverIds.has(id) && store.applyRemoteDelete(col, id)) changed = true
    }
  }
  if (changed) store.remoteChanged()
}

export async function flush(): Promise<void> {
  const c = getClient()
  if (!c || !session) return
  if (!navigator.onLine) {
    setStatus({ state: 'offline', message: 'Offline — changes are saved on this device and will sync later.' })
    return
  }
  if (flushing) {
    flushAgain = true
    return
  }
  flushing = true
  setStatus({ state: 'syncing' })
  try {
    do {
      flushAgain = false
      const ops = store.queue.slice()
      // Parents first for upserts, children first for deletes.
      for (const col of COLLECTIONS) {
        const ups = ops.filter((o) => o.collection === col && o.op === 'upsert')
        const rows = ups
          .map((o) => store.data[col][o.id] as unknown as Record<string, unknown> | undefined)
          .filter(Boolean)
          .map((r) => rowToDb(r!))
        for (let i = 0; i < rows.length; i += 500) {
          const { error } = await c.from(TABLES[col]).upsert(rows.slice(i, i + 500))
          if (error) throw new Error(`${TABLES[col]}: ${error.message}`)
        }
        store.dequeue(ups)
      }
      for (const col of [...COLLECTIONS].reverse()) {
        const dels = ops.filter((o) => o.collection === col && o.op === 'delete')
        const ids = dels.map((o) => o.id)
        for (let i = 0; i < ids.length; i += 200) {
          const { error } = await c.from(TABLES[col]).delete().in('id', ids.slice(i, i + 200))
          if (error) throw new Error(`${TABLES[col]}: ${error.message}`)
        }
        store.dequeue(dels as PendingOp[])
      }
    } while (flushAgain)
    setStatus({ state: 'synced', message: '', lastSynced: new Date().toISOString() })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    const hint = /relation .* does not exist|schema cache/i.test(msg)
      ? ' — run supabase/migrations/0001_planner.sql in your Supabase SQL editor.'
      : ''
    setStatus({ state: 'error', message: msg + hint })
  } finally {
    flushing = false
  }
}

let flushTimer: ReturnType<typeof setTimeout> | null = null
function scheduleFlush() {
  setStatus({})
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = setTimeout(() => void flush(), 600)
}

// ---- realtime -----------------------------------------------------------------
let channel: ReturnType<SupabaseClient['channel']> | null = null
function startRealtime(c: SupabaseClient) {
  stopRealtime()
  channel = c.channel('planner-sync')
  channel.on(
    'postgres_changes' as never,
    { event: '*', schema: 'public' },
    (payload: { eventType: string; table: string; new: Record<string, unknown>; old: Record<string, unknown> }) => {
      const col = collectionByTable[payload.table]
      if (!col) return
      if (payload.eventType === 'DELETE') {
        const id = payload.old?.id as string | undefined
        if (id && store.applyRemoteDelete(col, id)) store.remoteChanged()
      } else if (payload.new) {
        if (store.applyRemote(col, rowFromDb(payload.new))) store.remoteChanged()
      }
    },
  )
  channel.subscribe()
}
function stopRealtime() {
  if (channel && client) void client.removeChannel(channel)
  channel = null
}

// ---- lifecycle ------------------------------------------------------------------
async function onSignedIn(c: SupabaseClient, s: Session) {
  session = s
  for (const fn of signedInListeners) fn()
  setStatus({ state: 'syncing', email: s.user.email ?? null, message: '' })
  try {
    const synced = localStorage.getItem(SYNCED_USER_KEY)
    if (synced !== s.user.id) {
      // First sign-in on this device for this account: upload what is here,
      // then merge in what is already in the cloud.
      store.queueEverything()
      await flush()
      localStorage.setItem(SYNCED_USER_KEY, s.user.id)
    }
    await pullAll(c)
    await flush()
    startRealtime(c)
  } catch (e) {
    setStatus({ state: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}

let started = false
export async function startSync() {
  const c = getClient()
  if (!c) {
    setStatus({ state: 'off' })
    return
  }
  store.onQueued = scheduleFlush
  if (!started) {
    started = true
    window.addEventListener('online', () => {
      void (async () => {
        const cl = getClient()
        if (cl && session) {
          await flush()
          await pullAll(cl).catch(() => {})
        }
      })()
    })
    window.addEventListener('offline', () => setStatus({ state: 'offline', message: 'Offline — changes are kept on this device.' }))
    c.auth.onAuthStateChange((event, s) => {
      if (event === 'SIGNED_IN' && s && s.user.id !== session?.user.id) void onSignedIn(c, s)
      if (event === 'TOKEN_REFRESHED' && s) session = s
      if (event === 'SIGNED_OUT') {
        session = null
        setStatus({ state: 'signed-out', email: null })
      }
    })
  }
  const { data } = await c.auth.getSession()
  if (data.session) await onSignedIn(c, data.session)
  else setStatus({ state: 'signed-out' })
}

export function syncNow() {
  const c = getClient()
  if (!c || !session) return
  void flush().then(() => pullAll(c).catch((e) => setStatus({ state: 'error', message: String(e) })))
}
