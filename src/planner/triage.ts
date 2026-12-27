/**
 * One triage queue: everything new that needs a decision, in one list.
 *  - email: threads from each project's saved inbox scan and from the people
 *    on each workstream, that aren't tagged or linked anywhere yet;
 *  - digest: unread updates from digested sites;
 *  - notifications whose time has come;
 *  - follow-ups: open tasks whose follow-up date has arrived.
 * Each item gets the same choices: make a task, tag it, snooze it or dismiss it.
 *
 * Nothing from Gmail is stored here: only which threads you dismissed or
 * snoozed (by id), kept in this browser and synced with your setup.
 */
import { useEffect, useState } from 'react'
import { store, usePlanner } from './store'
import { addDays, todayStr, ymd } from './dates'
import { dueReminders } from './reminders'
import { allInboxes } from './mailAccounts'
import { GoogleAuthNeeded, listGmailLabels, searchThreads, type GmailLabel, type ThreadSummary } from './google'
import { buildMailQuery, scansOf } from './components/ProjectMailSearch'
import { wsMailQuery } from './components/WsMail'
import type { FeedItem, Reminder, Task } from './types'

export type TriageKind = 'email' | 'digest' | 'notice' | 'followup'

export const KIND_LABEL: Record<TriageKind, string> = {
  email: 'Email',
  digest: 'Digest',
  notice: 'Notifications',
  followup: 'Follow-ups',
}
export const KIND_ICON: Record<TriageKind, string> = { email: '✉️', digest: '📰', notice: '🔔', followup: '↩️' }

export type TriageItem =
  | {
      key: string
      kind: 'email'
      at: string
      projectId: string | null
      workstreamId: string | null
      thread: ThreadSummary
      /** Why it is here: it matched a project's scan, came from a workstream's people, or Gmail marks it important. */
      why: 'scan' | 'people' | 'important'
      /** Higher is more relevant. */
      score: number
    }
  | { key: string; kind: 'digest'; at: string; projectId: string; feed: FeedItem }
  | { key: string; kind: 'notice'; at: string; projectId: string | null; reminder: Reminder }
  | { key: string; kind: 'followup'; at: string; projectId: string; task: Task }

// ---- dismissed / snoozed, by key ----------------------------------------------

export const TRIAGE_KEY = 'nexus.planner.triage.v1'
interface TriageState {
  /** key → when it was dismissed. */
  dismissed: Record<string, string>
  /** key → ISO time it comes back. */
  snoozed: Record<string, string>
}
const KEEP_MS = 90 * 86_400_000

function readState(): TriageState {
  try {
    const s = JSON.parse(localStorage.getItem(TRIAGE_KEY) ?? '{}') as Partial<TriageState>
    return { dismissed: s.dismissed ?? {}, snoozed: s.snoozed ?? {} }
  } catch {
    return { dismissed: {}, snoozed: {} }
  }
}
function writeState(s: TriageState) {
  // Drop old entries so the list stays small.
  const cutoff = Date.now() - KEEP_MS
  for (const [k, v] of Object.entries(s.dismissed)) if (Date.parse(v) < cutoff) delete s.dismissed[k]
  for (const [k, v] of Object.entries(s.snoozed)) if (Date.parse(v) < Date.now() - 86_400_000) delete s.snoozed[k]
  localStorage.setItem(TRIAGE_KEY, JSON.stringify(s))
  changed()
}

const listeners = new Set<() => void>()
const changed = () => listeners.forEach((l) => l())

/** When a snooze should end. */
export function snoozeUntil(choice: 'later' | 'tomorrow' | 'week'): Date {
  const now = new Date()
  if (choice === 'later') return new Date(now.getTime() + 3 * 3_600_000)
  const d = addDays(now, choice === 'tomorrow' ? 1 : 7)
  d.setHours(8, 0, 0, 0)
  return d
}

/** Hide an item until a time (email and digest; the others snooze themselves). */
export function snoozeKey(key: string, until: Date) {
  const s = readState()
  s.snoozed[key] = until.toISOString()
  writeState(s)
}
export function dismissKey(key: string) {
  const s = readState()
  s.dismissed[key] = new Date().toISOString()
  delete s.snoozed[key]
  writeState(s)
}
export function undismissKey(key: string) {
  const s = readState()
  delete s.dismissed[key]
  delete s.snoozed[key]
  writeState(s)
}

// ---- email -------------------------------------------------------------------

const TTL = 10 * 60_000
type Entry = { at: number; data: ThreadSummary[] | null; error: unknown; pending: boolean }
const mail = new Map<string, Entry>()
let labels: GmailLabel[] | null = null
let labelsAsked = false
let queue: Promise<void> = Promise.resolve()

function fetchQuery(key: string, max = 8) {
  const hit = mail.get(key)
  if (hit && (hit.pending || Date.now() - hit.at < TTL)) return
  mail.set(key, { at: Date.now(), data: hit?.data ?? null, error: null, pending: true })
  const cut = key.indexOf('|')
  const inboxes = key.slice(0, cut).split(',')
  const q = key.slice(cut + 1)
  // One search at a time and never a sign-in pop-up: this runs in the background.
  queue = queue.then(async () => {
    try {
      const data = await searchThreads(q, max, false, inboxes)
      mail.set(key, { at: Date.now(), data, error: null, pending: false })
    } catch (error) {
      mail.set(key, { at: Date.now(), data: null, error, pending: false })
    }
    changed()
  })
}

function loadLabels() {
  if (labelsAsked) return
  labelsAsked = true
  listGmailLabels(false).then(
    (l) => {
      labels = l
      changed()
    },
    () => {
      labels = []
      changed()
    },
  )
}

/** Force the next look at Gmail to search again. */
export function refreshTriageMail() {
  mail.clear()
  labelsAsked = false
  changed()
}

/** How far back Triage looks for email. */
const MAIL_DAYS = 14

/** Catch-all per inbox: mail Gmail sorted into the main inbox, minus promotions, social, updates and forums. */
const IMPORTANT_Q = `in:inbox newer_than:${MAIL_DAYS}d -category:promotions -category:social -category:updates -category:forums`

/** A search limited to Triage's window, whatever dates the saved scan had (or didn't have). */
const recent = (q: string) => {
  const bare = q.replace(/\s*\b(newer_than|older_than):\d+[dmy]\b/g, '').trim()
  return bare ? `(${bare}) newer_than:${MAIL_DAYS}d` : ''
}

/** The background searches: each project's saved scan and each workstream's people, last MAIL_DAYS days. */
function mailQueries(): { q: string; projectId: string; workstreamId: string | null }[] {
  const out: { q: string; projectId: string; workstreamId: string | null }[] = []
  const projects = store.list('projects').map((p) => ({ p, scans: scansOf(p) })).filter((x) => x.scans.length)
  if (projects.some((x) => x.scans.some((sc) => sc.criteria.labels.length))) loadLabels()
  for (const { p, scans } of projects) {
    for (const { criteria: c } of scans) {
      const q = buildMailQuery({ ...c, newerThanDays: c.newerThanDays && c.newerThanDays < MAIL_DAYS ? c.newerThanDays : MAIL_DAYS }, labels ?? [])
      const lim = recent(q)
      if (lim) {
        scanQueries.add(lim)
        out.push({ q: lim, projectId: p.id, workstreamId: null })
      }
    }
  }
  for (const w of store.list('workstreams')) {
    const q = wsMailQuery(w.id)
    const lim = q && recent(q)
    if (lim) out.push({ q: lim, projectId: w.projectId, workstreamId: w.id })
  }
  return out
}

/** Queries that came from a project's saved scan (as opposed to a workstream's people). */
const scanQueries = new Set<string>()
const projectScanQuery = (q: string) => scanQueries.has(q)

/** Gmail is not connected (or not reachable) for every search we tried. */
function mailProblem(): 'auth' | 'error' | null {
  const entries = [...mail.values()].filter((e) => !e.pending)
  if (!entries.length || entries.some((e) => e.data)) return null
  return entries.some((e) => e.error instanceof GoogleAuthNeeded) ? 'auth' : 'error'
}

// ---- the queue ---------------------------------------------------------------

/** Everything waiting for a decision, newest first. */
export function triageItems(now = new Date()): TriageItem[] {
  const st = readState()
  const hidden = (key: string) => !!st.dismissed[key] || (st.snoozed[key] ? Date.parse(st.snoozed[key]) > now.getTime() : false)
  const items: TriageItem[] = []

  // Email from every connected inbox, whatever projects use it: what matches a project's scan or a
  // workstream's people, plus what Gmail itself marks important or starred, or comes from a contact.
  // Anything already tagged to a project or linked to a task is left out.
  const known = new Set(store.list('links').filter((l) => l.kind === 'email' && l.externalId).map((l) => l.externalId))
  const contacts = new Set(store.list('contacts').flatMap((c) => c.emails.map((e) => e.toLowerCase())))
  const byId = new Map<string, Extract<TriageItem, { kind: 'email' }>>()
  const ageDays = (d: string) => Math.max(0, (now.getTime() - Date.parse(d)) / 86_400_000)
  const add = (t: ThreadSummary, why: 'scan' | 'people' | 'important', projectId: string | null, workstreamId: string | null) => {
    const key = `mail:${t.id}`
    // Backstop: never anything older than the window, whatever a search returned.
    if (known.has(t.id) || hidden(key) || !(ageDays(t.date) <= MAIL_DAYS + 1)) return
    const labels = t.labelIds ?? []
    const score =
      (why === 'scan' ? 4 : why === 'people' ? 4 : 0) +
      (labels.includes('STARRED') ? 3 : 0) +
      (labels.includes('IMPORTANT') ? 2 : 0) +
      (labels.includes('UNREAD') ? 1 : 0) +
      (contacts.has(t.fromEmail.toLowerCase()) ? 2 : 0) +
      Math.max(0, 2 - ageDays(t.date) / 4) // newer counts a little more
    const prev = byId.get(t.id)
    if (prev && prev.score >= score) return
    byId.set(t.id, { key, kind: 'email', at: t.date, projectId: projectId ?? prev?.projectId ?? null, workstreamId: workstreamId ?? prev?.workstreamId ?? null, thread: t, why: prev && prev.why !== 'important' ? prev.why : why, score })
  }
  const inboxes = allInboxes()
  const queries = mailQueries()
  for (const inbox of inboxes) {
    for (const { q, projectId, workstreamId } of queries) {
      const key = `${inbox}|${q}`
      fetchQuery(key, 6)
      for (const t of mail.get(key)?.data ?? []) add(t, workstreamId && !projectScanQuery(q) ? 'people' : 'scan', projectId, workstreamId)
    }
    const key = `${inbox}|${IMPORTANT_Q}`
    fetchQuery(key, 25)
    for (const t of mail.get(key)?.data ?? []) {
      const labels = t.labelIds ?? []
      // Only what looks important: Gmail's own importance marker, a star, or a sender in Contacts.
      if (labels.includes('IMPORTANT') || labels.includes('STARRED') || contacts.has(t.fromEmail.toLowerCase())) add(t, 'important', null, null)
    }
  }
  items.push(...[...byId.values()].sort((a, b) => b.score - a.score))

  for (const f of store.list('feed')) {
    const key = `feed:${f.id}`
    if (f.readAt || hidden(key)) continue
    items.push({ key, kind: 'digest', at: f.fetchedAt, projectId: f.projectId, feed: f })
  }

  for (const r of dueReminders(now)) items.push({ key: `rem:${r.id}`, kind: 'notice', at: r.at, projectId: r.projectId ?? null, reminder: r })

  const today = todayStr()
  for (const t of store.list('tasks')) {
    if (t.status === 'done' || !t.followUpDate || t.followUpDate > today) continue
    const key = `fu:${t.id}:${t.followUpDate}`
    if (hidden(key)) continue
    items.push({ key, kind: 'followup', at: `${t.followUpDate}T08:00:00`, projectId: t.projectId, task: t })
  }

  // Due things first (notifications, follow-ups), then the newest.
  const rank: Record<TriageKind, number> = { notice: 0, followup: 1, email: 2, digest: 3 }
  return items.sort(
    (a, b) =>
      rank[a.kind] - rank[b.kind] ||
      (a.kind === 'email' && b.kind === 'email' ? b.score - a.score : 0) ||
      String(b.at).localeCompare(String(a.at)),
  )
}

/** The queue, kept current as data, mail and the clock change. */
export function useTriage() {
  usePlanner()
  const [, bump] = useState(0)
  useEffect(() => {
    const l = () => bump((n) => n + 1)
    listeners.add(l)
    const t = setInterval(l, 60_000)
    const onStorage = (e: StorageEvent) => e.key === TRIAGE_KEY && l()
    window.addEventListener('storage', onStorage)
    return () => {
      listeners.delete(l)
      clearInterval(t)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  const items = triageItems()
  const loading = [...mail.values()].some((e) => e.pending)
  return { items, loading, mailProblem: mailProblem() }
}

/** Move a follow-up date on by some days. */
export function followUpLater(task: Task, days: number) {
  store.patch('tasks', task.id, { followUpDate: ymd(addDays(new Date(), days)) }, `Follow up later: ${task.title}`)
}
