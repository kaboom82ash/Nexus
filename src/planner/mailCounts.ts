import { useEffect, useSyncExternalStore } from 'react'
import { inboxUnread } from './google'
import { allInboxes } from './mailAccounts'

/** The days the Email page's triage looks back (its Last 7 / Last 14 days switch). */
export const MAIL_DAYS_KEY = 'nexus.planner.inboxDays'
export const mailDays = () => (localStorage.getItem(MAIL_DAYS_KEY) === '14' ? 14 : 7)

/**
 * Unread counts per inbox from the last 7 or 14 days, read quietly (no sign-in pop-up) and shared by the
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
    const days = mailDays()
    const parts = await Promise.allSettled(inboxes.map((a) => inboxUnread(a, days)))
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

export function useMailCounts(): { byInbox: Record<string, number>; total: number | null; days: number } {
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
  return { byInbox: snap, total: vals.length ? vals.reduce((s, n) => s + n, 0) : null, days: mailDays() }
}
