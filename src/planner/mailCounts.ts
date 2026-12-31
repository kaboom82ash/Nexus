import { useEffect, useSyncExternalStore } from 'react'
import { inboxUnread } from './google'
import { allInboxes } from './mailAccounts'

/** How far back the Email page's triage looks, in hours (its 24h / 48h / 72h / 7d / 14d switch). */
export const MAIL_HOURS_KEY = 'nexus.planner.inboxHours'
export const MAIL_WINDOWS = [24, 48, 72, 168, 336]
export function mailHours(): number {
  const h = Number(localStorage.getItem(MAIL_HOURS_KEY))
  if (MAIL_WINDOWS.includes(h)) return h
  return localStorage.getItem('nexus.planner.inboxDays') === '14' ? 336 : 168
}
/** "24 hours", "3 days", "7 days". */
export const windowText = (h: number) => (h <= 48 ? `${h} hours` : `${h / 24} days`)
export const windowShort = (h: number) => (h < 168 ? `${h}h` : `${h / 24}d`)

/**
 * Unread counts per inbox from the chosen window, read quietly (no sign-in pop-up) and shared by the
 * Email page's inbox tabs and the sidebar's Email badge. Only numbers are kept,
 * in memory.
 */

let counts: Record<string, number> = {}
let lastAt = 0
let running: Promise<void> | null = null
const listeners = new Set<() => void>()
const REFRESH_MS = 5 * 60_000

export function refreshMailCounts(): Promise<void> {
  if (running) return running
  running = (async () => {
    const inboxes = allInboxes()
    const hours = mailHours()
    const parts = await Promise.allSettled(inboxes.map((a) => inboxUnread(a, hours)))
    const next: Record<string, number> = {}
    parts.forEach((r, i) => {
      if (r.status === 'fulfilled') next[inboxes[i]] = Math.max(0, r.value)
    })
    counts = next
    lastAt = Date.now()
    listeners.forEach((f) => f())
  })().finally(() => {
    running = null
  })
  return running
}

/** Lower one inbox's count right away after marking an email read or archiving it. */
export function bumpMailCount(inbox: string, by: number) {
  if (counts[inbox] === undefined) return
  counts = { ...counts, [inbox]: Math.max(0, counts[inbox] + by) }
  listeners.forEach((f) => f())
}

export function useMailCounts(): { byInbox: Record<string, number>; total: number | null; hours: number } {
  const snap = useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => counts,
  )
  useEffect(() => {
    if (Date.now() - lastAt > REFRESH_MS) void refreshMailCounts()
    const id = setInterval(() => void refreshMailCounts(), REFRESH_MS)
    return () => clearInterval(id)
  }, [])
  const vals = Object.values(snap)
  return { byInbox: snap, total: vals.length ? vals.reduce((s, n) => s + n, 0) : null, hours: mailHours() }
}
