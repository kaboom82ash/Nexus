import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Keeps this device's setup in step with your account: dashboards and their
 * tiles, planner settings, calendar choices and tile layouts. Planner data
 * (projects, tasks…) syncs separately, row by row, in planner/sync.ts.
 *
 * Only the keys listed here ever leave the device. API keys, Google tokens,
 * passcodes and the Supabase connection itself are never sent.
 *
 * Rule: a setting changed on this device since it last synced is uploaded;
 * one unchanged here but newer on the server is downloaded.
 */
export const SYNCED_KEYS = [
  'nexus.dashboard.v1',
  'nexus.planner.settings.v1',
  'nexus.planner.calendars.v1',
  'nexus.planner.layout.v1',
  'nexus.planner.wsLayout.v1',
  'nexus.microsoft.clientId',
  'nexus.planner.triage.v1',
  'nexus.planner.review.v1',
  'nexus.planner.navOrder.v1',
  'nexus.planner.siteVisits.v1',
  'nexus.planner.mailFilters.v1',
] as const

const META_KEY = 'nexus.prefs.meta'
const USER_KEY = 'nexus.prefs.user'
interface Meta {
  [key: string]: { h: string; at: string }
}

function fnv(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36) + ':' + s.length
}
function readMeta(): Meta {
  try {
    return JSON.parse(localStorage.getItem(META_KEY) ?? '{}') as Meta
  } catch {
    return {}
  }
}
function writeMeta(m: Meta) {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(m))
  } catch {
    /* ignore */
  }
}
const local = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
function toJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}
const toRaw = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v))

let busy: Promise<string[]> | null = null

/**
 * Download newer settings, then upload changed ones. Returns the keys that
 * were replaced on this device (the app must reload to show them).
 */
export function syncPrefs(c: SupabaseClient, userId: string): Promise<string[]> {
  if (busy) return busy
  busy = (async () => {
    // Another account on this device: start over, so nothing crosses over.
    if (local(USER_KEY) !== userId) {
      resetPrefsMeta()
      try {
        localStorage.setItem(USER_KEY, userId)
      } catch {
        /* ignore */
      }
    }
    const meta = readMeta()
    // Changed here = edited since this device last synced it. A device that
    // has never synced a setting takes the account's copy instead, so a new
    // browser never overwrites your setup with its empty defaults.
    const changedHere = (k: string) => {
      const raw = local(k)
      if (raw === null || !meta[k]) return false
      return meta[k].h !== fnv(raw)
    }
    const replaced: string[] = []
    const { data, error } = await c.from('user_prefs').select('key, value, updated_at').in('key', [...SYNCED_KEYS])
    if (error) throw error
    const remote = new Map((data ?? []).map((r) => [r.key as string, r as { key: string; value: unknown; updated_at: string }]))

    for (const k of SYNCED_KEYS) {
      const r = remote.get(k)
      if (!r || r.value === null || changedHere(k)) continue
      const newer = !meta[k] || new Date(r.updated_at).getTime() > new Date(meta[k].at).getTime()
      if (!newer) continue
      const raw = toRaw(r.value)
      if (local(k) !== raw) {
        try {
          localStorage.setItem(k, raw)
          replaced.push(k)
        } catch {
          continue
        }
      }
      meta[k] = { h: fnv(raw), at: r.updated_at }
    }

    const ups: { user_id: string; key: string; value: unknown; updated_at: string }[] = []
    for (const k of SYNCED_KEYS) {
      const raw = local(k)
      if (raw === null) continue
      if (!changedHere(k) && remote.has(k)) continue
      const at = new Date().toISOString()
      ups.push({ user_id: userId, key: k, value: toJson(raw), updated_at: at })
      meta[k] = { h: fnv(raw), at }
    }
    if (ups.length) {
      const { error: upErr } = await c.from('user_prefs').upsert(ups, { onConflict: 'user_id,key' })
      if (upErr) throw upErr
    }
    writeMeta(meta)
    return replaced
  })().finally(() => {
    busy = null
  })
  return busy
}

/** Forget what was synced (after signing out, or another account signs in). */
export function resetPrefsMeta(): void {
  try {
    localStorage.removeItem(META_KEY)
  } catch {
    /* ignore */
  }
}
