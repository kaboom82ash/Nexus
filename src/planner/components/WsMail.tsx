import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Modal } from '../../components/Modal'
import { store, usePlanner } from '../store'
import { createTask, ensureContact } from '../actions'
import { buildMailQuery, criteriaIsSet } from './ProjectMailSearch'
import { searchThreads, type ThreadSummary } from '../google'
import { inboxesFor } from '../mailAccounts'
import { ByInbox, InboxBadge } from './Inboxes'
import { linkThread } from './TaskPanel'
import { agoText } from '../freshness'
import { useNav } from '../ui'

/**
 * New email for a workstream: recent Gmail threads with the people on its tasks
 * (their contacts, and senders of emails already linked to its tasks). Nothing
 * is stored in the planner; "seen" is a time kept in this browser.
 */

const SEEN_KEY = 'nexus.planner.wsMailSeen'
const TTL = 10 * 60_000
/** Without a "seen" time, mail from the last few days counts as new. */
const DEFAULT_WINDOW = 3 * 86_400_000

type Entry = { at: number; data: ThreadSummary[] | null; error: unknown; pending: boolean }
const cache = new Map<string, Entry>()
const listeners = new Set<() => void>()
let queue: Promise<void> = Promise.resolve()

/** Cache key: the inboxes searched and the query. */
function wsKey(wsId: string): string {
  const q = wsMailQuery(wsId)
  return q ? `${inboxesFor(store.get('workstreams', wsId)?.projectId).join(',')}|${q}` : ''
}

function fetchQuery(key: string) {
  const hit = cache.get(key)
  if (hit && (hit.pending || Date.now() - hit.at < TTL)) return
  cache.set(key, { at: Date.now(), data: hit?.data ?? null, error: null, pending: true })
  const cut = key.indexOf('|')
  const inboxes = key.slice(0, cut).split(',')
  const q = key.slice(cut + 1)
  // One search at a time, never a sign-in popup: the icons are a background hint.
  queue = queue.then(async () => {
    try {
      const data = await searchThreads(q, 6, false, inboxes)
      cache.set(key, { at: Date.now(), data, error: null, pending: false })
    } catch (error) {
      cache.set(key, { at: Date.now(), data: null, error, pending: false })
    }
    listeners.forEach((l) => l())
  })
}

function seenMap(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
}
function markSeen(wsId: string) {
  const m = seenMap()
  m[wsId] = new Date().toISOString()
  localStorage.setItem(SEEN_KEY, JSON.stringify(m))
  listeners.forEach((l) => l())
}

/** The Gmail search for a workstream, or '' when no one is attached to it yet. */
export function wsMailQuery(wsId: string): string {
  const own = store.get('workstreams', wsId)?.mailCriteria
  if (criteriaIsSet(own)) return buildMailQuery(own!, [])
  const tasks = store.list('tasks').filter((t) => t.workstreamId === wsId)
  const ids = new Set(tasks.map((t) => t.id))
  const people = new Set<string>()
  for (const t of tasks) for (const cid of t.contactIds) for (const e of store.get('contacts', cid)?.emails ?? []) people.add(e.toLowerCase())
  for (const l of store.list('links')) {
    const from = (l.meta as { fromEmail?: string } | null)?.fromEmail
    if (l.kind === 'email' && l.taskId && ids.has(l.taskId) && from) people.add(from.toLowerCase())
  }
  const list = [...people].sort().slice(0, 8)
  return list.length ? `(${list.map((e) => `from:${e}`).join(' OR ')}) newer_than:14d` : ''
}

export function useWsMail(wsId: string) {
  usePlanner()
  const [, bump] = useState(0)
  useEffect(() => {
    const l = () => bump((n) => n + 1)
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  }, [])
  const q = wsMailQuery(wsId)
  const key = wsKey(wsId)
  useEffect(() => {
    if (key) fetchQuery(key)
  }, [key])
  const entry = key ? cache.get(key) : undefined
  const threads = entry?.data ?? []
  const seen = seenMap()[wsId]
  const since = seen ? Date.parse(seen) : Date.now() - DEFAULT_WINDOW
  const fresh = threads.filter((t) => Date.parse(t.date) > since)
  return { query: q, threads, fresh, error: entry?.error ?? null }
}

/** Re-render when any workstream's mail arrives. */
export function useMailVersion() {
  const [v, bump] = useState(0)
  useEffect(() => {
    const l = () => bump((n) => n + 1)
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  }, [])
  return v
}

/** New-mail count for a workstream from what's cached (starts a search when needed). Pair with useMailVersion. */
export function wsFreshCount(wsId: string): number {
  const key = wsKey(wsId)
  if (!key) return 0
  fetchQuery(key)
  const seen = seenMap()[wsId]
  const since = seen ? Date.parse(seen) : Date.now() - DEFAULT_WINDOW
  return (cache.get(key)?.data ?? []).filter((t) => Date.parse(t.date) > since).length
}

/** ✉ with a count when a workstream has new email; click to read the list. Renders nothing otherwise. */
export function WsMailIcon({ wsId, always = false }: { wsId: string; /** Show a quiet icon even with nothing new. */ always?: boolean }) {
  const { fresh, threads, query } = useWsMail(wsId)
  const [open, setOpen] = useState(false)
  if (!query || (!fresh.length && !(always && threads.length))) return null
  const show = (e: React.SyntheticEvent) => {
    e.stopPropagation()
    e.preventDefault()
    setOpen(true)
  }
  return (
    <>
      <span
        role="button"
        tabIndex={0}
        className={`wsmail ${fresh.length ? 'is-new' : ''}`}
        title={fresh.length ? `${fresh.length} new email${fresh.length > 1 ? 's' : ''} for this workstream` : 'Recent email for this workstream'}
        aria-label={fresh.length ? `${fresh.length} new emails` : 'Recent emails'}
        onClick={show}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && show(e)}
      >
        ✉{fresh.length > 0 && <b>{fresh.length}</b>}
      </span>
      {open && createPortal(<WsMailDialog wsId={wsId} onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}

function WsMailDialog({ wsId, onClose }: { wsId: string; onClose: () => void }) {
  const ws = store.get('workstreams', wsId)
  return (
    <Modal onClose={onClose}>
      <div className="wsmaild" onClick={(e) => e.stopPropagation()}>
        <div className="wsmaild__head">
          <h3>✉ Email for {ws?.name ?? 'workstream'}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <WsMailList wsId={wsId} onDone={onClose} />
      </div>
    </Modal>
  )
}

/** The workstream's recent email, with + Task and Mark as seen. */
export function WsMailList({ wsId, onDone, compact = false }: { wsId: string; onDone?: () => void; compact?: boolean }) {
  const nav = useNav()
  const ws = store.get('workstreams', wsId)
  const { threads, fresh, query, error } = useWsMail(wsId)
  const freshIds = new Set(fresh.map((t) => t.id))
  const makeTask = (t: ThreadSummary) => {
    if (!ws) return
    const id = store.transact(`Task from “${t.subject}”`, () => {
      const contact = ensureContact(t.from || t.fromEmail, t.fromEmail)
      const task = createTask({ title: t.subject, projectId: ws.projectId, workstreamId: ws.id, contactIds: [contact.id], notes: t.snippet })
      linkThread(task, t)
      return task.id
    })
    onDone?.()
    nav.openTask(id)
  }
  if (!query) return <p className="small dim">Add people with email addresses to this workstream’s tasks, or link an email to one of its tasks, and their recent mail shows here.</p>
  return (
    <>
      {!compact && <p className="small dim">From the people on this workstream’s tasks, last 14 days. Opens in Gmail; nothing is copied into the planner.</p>}
      {error && !threads.length ? (
        <div className="dim small">Gmail is not connected (Settings → Google).</div>
      ) : threads.length === 0 ? (
        <div className="dim">No recent email.</div>
      ) : (
        <ByInbox items={threads} inboxOf={(t) => t.account} render={(part) => (
        <ul className="wsmaild__list">
          {part.map((t) => (
            <li key={t.id} className={freshIds.has(t.id) ? 'is-new' : ''}>
              <div className="grow">
                <a href={t.url} target="_blank" rel="noopener noreferrer" className="wsmaild__subj">
                  {freshIds.has(t.id) && <span className="wsmaild__dot" />}
                  {t.subject || '(no subject)'}
                </a>
                <div className="small dim">
                  {t.from} · {agoText(t.date)} <InboxBadge account={t.account} />
                </div>
                {!compact && <div className="small wsmaild__snip">{t.snippet}</div>}
              </div>
              <button className="btn btn--sm" onClick={() => makeTask(t)} title="Make a task in this workstream, linked to the email">
                + Task
              </button>
            </li>
          ))}
        </ul>
        )} />
      )}
      {fresh.length > 0 && (
        <div className="row wsmaild__foot">
          <button
            className="btn btn--primary btn--sm"
            onClick={() => {
              markSeen(wsId)
              onDone?.()
            }}
          >
            ✓ Mark {fresh.length} as seen
          </button>
        </div>
      )}
    </>
  )
}
