import { dropGoogleToken, getGoogleToken, isMockMode } from '../lib/gmail'
import { addDays } from './dates'
import { PRIMARY, accountToken, dropAccountToken, isLiveOutlook } from './mailAccounts'
import * as ol from './outlook'

/**
 * Gmail, Google Calendar and Google Drive lookups for the planner.
 * All read-only, except creating calendar events (only on an explicit click,
 * after confirmation). With no Google Client ID set, returns sample data.
 */

export const SCOPES = {
  gmail: 'https://www.googleapis.com/auth/gmail.readonly',
  gmailModify: 'https://www.googleapis.com/auth/gmail.modify',
  calendarRead: 'https://www.googleapis.com/auth/calendar.readonly',
  calendarWrite: 'https://www.googleapis.com/auth/calendar.events',
  drive: 'https://www.googleapis.com/auth/drive.readonly',
  youtube: 'https://www.googleapis.com/auth/youtube.readonly',
}

export class GoogleAuthNeeded extends Error {
  constructor(public scope: string) {
    super('Google sign-in needed')
  }
}

export class GoogleApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

/** An extra inbox could not be reached (not connected, revoked…). */
export class InboxUnavailable extends Error {
  constructor(public account: string, message: string) {
    super(message)
  }
}

async function gfetch<T>(scope: string, url: string, interactive: boolean, init?: RequestInit, account?: string): Promise<T> {
  const extra = !!account && account !== PRIMARY
  let token: string
  if (extra) {
    try {
      token = await accountToken(account!)
    } catch (e) {
      throw new InboxUnavailable(account!, e instanceof Error ? e.message : String(e))
    }
  } else {
    try {
      token = await getGoogleToken(scope, interactive)
    } catch {
      throw new GoogleAuthNeeded(scope)
    }
  }
  const res = await fetch(url, {
    ...init,
    headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${token}` },
  })
  if (res.status === 401) {
    if (extra) {
      dropAccountToken(account!)
      throw new InboxUnavailable(account!, 'Google refused this inbox’s key. Try again, or add the inbox again in Settings.')
    }
    dropGoogleToken(scope)
    throw new GoogleAuthNeeded(scope)
  }
  if (!res.ok) {
    let msg = `Google API error (${res.status})`
    try {
      const j = await res.json()
      msg = j?.error?.message ?? msg
    } catch {
      /* ignore */
    }
    throw new GoogleApiError(res.status, msg)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export const googleMock = () => isMockMode()

// ---- Gmail ------------------------------------------------------------------
export interface ThreadSummary {
  id: string
  subject: string
  from: string
  fromEmail: string
  participants: { name: string; email: string }[]
  snippet: string
  date: string
  url: string
  attachments: { name: string; mimeType: string }[]
  /** Gmail label ids on any message of the thread. */
  labelIds?: string[]
  /** How many messages the thread has (when the whole thread was read). */
  messageCount?: number
  /** Which inbox it came from: an extra inbox's address, or absent for the main one. */
  account?: string
}

function parseAddress(raw: string): { name: string; email: string } {
  const m = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/)
  if (m) return { name: m[1].trim() || m[2], email: m[2].trim() }
  return { name: raw.trim(), email: raw.trim() }
}

function splitAddresses(v: string): { name: string; email: string }[] {
  return v
    .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map(parseAddress)
}

const MOCK_THREADS: ThreadSummary[] = [
  {
    id: 'mock-t1',
    subject: 'Dealer pricing for next quarter',
    from: 'Miron Sales',
    fromEmail: 'sales@example.com',
    participants: [{ name: 'Miron Sales', email: 'sales@example.com' }],
    snippet: 'Attached is the updated dealer price sheet we discussed on the call…',
    date: new Date(Date.now() - 86400000).toISOString(),
    url: 'https://mail.google.com/',
    attachments: [{ name: 'Dealer price sheet.pdf', mimeType: 'application/pdf' }],
  },
  {
    id: 'mock-t2',
    subject: 'Re: Website launch checklist',
    from: 'Jordan Lee',
    fromEmail: 'jordan@example.com',
    participants: [{ name: 'Jordan Lee', email: 'jordan@example.com' }],
    snippet: 'Looks good — two small things before we go live on Friday…',
    date: new Date(Date.now() - 3 * 86400000).toISOString(),
    url: 'https://mail.google.com/',
    attachments: [],
  },
  {
    id: 'mock-t3',
    subject: 'Sales tax filing changed to quarterly',
    from: 'State Revenue Dept',
    fromEmail: 'noreply@example.gov',
    participants: [{ name: 'State Revenue Dept', email: 'noreply@example.gov' }],
    snippet: 'Your filing frequency has been updated. Your next return is due…',
    date: new Date(Date.now() - 6 * 86400000).toISOString(),
    url: 'https://mail.google.com/',
    attachments: [],
  },
]

/** Gmail search across one or more inboxes (default: the main one), newest first. */
export async function searchThreads(query: string, max = 8, interactive = false, inboxes: string[] = [PRIMARY]): Promise<ThreadSummary[]> {
  if (!inboxes.length) return []
  if (inboxes.length > 1) {
    const parts = await Promise.allSettled(inboxes.map((a) => searchThreads(query, max, interactive, [a])))
    const ok = parts.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    if (!ok.length) {
      const bad = parts.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      const auth = bad.find((r) => r.reason instanceof GoogleAuthNeeded)
      if (bad.length) throw (auth ?? bad[0]).reason
    }
    return ok.sort((a, b) => b.date.localeCompare(a.date)).slice(0, max)
  }
  const account = inboxes[0] === PRIMARY ? undefined : inboxes[0]
  if (isLiveOutlook(account)) return (await ol.outlookSearchPage(query, max, undefined, account!, interactive)).threads.slice(0, max)
  if (googleMock()) {
    const q = query.toLowerCase().split(/\s+/).filter((w) => w.length > 2 && !w.includes(':'))
    const hits = MOCK_THREADS.filter((t) =>
      q.length === 0 || q.some((w) => (t.subject + ' ' + t.snippet + ' ' + t.from).toLowerCase().includes(w)),
    )
    return tagMock(hits.length ? hits : MOCK_THREADS.slice(0, 2), account)
  }
  const list = await gfetch<{ threads?: { id: string }[] }>(
    SCOPES.gmail,
    `https://gmail.googleapis.com/gmail/v1/users/me/threads?maxResults=${max}&q=${encodeURIComponent(query)}`,
    interactive,
    undefined,
    account,
  )
  const ids = (list.threads ?? []).map((t) => t.id)
  return Promise.all(ids.map((id) => getThread(id, interactive, account)))
}

/** Sample threads, marked as coming from an extra inbox (ids kept apart). */
/** Sample threads marked read in this session. */
const mockRead = new Set<string>()
/** Sample threads archived in this session. */
const mockArchived = new Set<string>()
/** Sample reply drafts made in this session. */
export const mockDrafts: { id: string; messageId: string; threadId: string; to: string; subject: string; body: string; at: string; account?: string }[] = []

function tagMock(list: ThreadSummary[], account?: string): ThreadSummary[] {
  const read = (t: ThreadSummary) => (mockRead.has(t.id) ? { ...t, labelIds: (t.labelIds ?? []).filter((l) => l !== 'UNREAD') } : t)
  if (!account) return list.map(read)
  return list.map((t) => ({ ...t, id: `${t.id}~${account}`, account, date: new Date(new Date(t.date).getTime() - 3600_000).toISOString() })).map(read)
}

/** Gmail's link to a thread in the right inbox. */
export const threadUrl = (id: string, account?: string) => isLiveOutlook(account) ? 'https://outlook.live.com/mail/' : `https://mail.google.com/mail/u/${account ? encodeURIComponent(account) : '0'}/#all/${id}`

interface GmailPart {
  filename?: string
  mimeType?: string
  parts?: GmailPart[]
}

/**
 * Emails already read this session, kept in memory only (never saved): a
 * thread is fetched again only when Gmail says it changed (its historyId).
 */
const threadMemo = new Map<string, { history: string; t: ThreadSummary }>()
const THREAD_MEMO_MAX = 600
function rememberThread(key: string, history: string, t: ThreadSummary) {
  threadMemo.delete(key)
  threadMemo.set(key, { history, t })
  if (threadMemo.size > THREAD_MEMO_MAX) threadMemo.delete(threadMemo.keys().next().value as string)
}

/** Runs fn over items with at most `limit` running at once, keeping their order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let i = 0
  const worker = async () => {
    while (i < items.length) {
      const n = i++
      out[n] = await fn(items[n])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

export async function getThread(id: string, interactive = false, account?: string, history?: string): Promise<ThreadSummary> {
  if (account === PRIMARY) account = undefined
  const key = `${account ?? PRIMARY}|${id}`
  const memo = threadMemo.get(key)
  if (memo && history && memo.history === history) return memo.t
  if (isLiveOutlook(account)) return ol.outlookThread(id, account!, interactive)
  if (googleMock()) {
    const m = MOCK_THREADS.find((x) => x.id === id.split('~')[0]) ?? MOCK_THREADS[0]
    return { ...m, id, messageCount: 3, ...(account ? { account } : {}) }
  }
  const t = await gfetch<{
    id: string
    historyId?: string
    messages: {
      id: string
      snippet: string
      internalDate: string
      labelIds?: string[]
      payload: { headers: { name: string; value: string }[]; parts?: GmailPart[] }
    }[]
  }>(
    SCOPES.gmail,
    `https://gmail.googleapis.com/gmail/v1/users/me/threads/${id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc`,
    interactive,
    undefined,
    account,
  )
  const first = t.messages[0]
  const last = t.messages[t.messages.length - 1]
  const header = (m: typeof first, n: string) =>
    m.payload.headers.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value ?? ''
  const from = parseAddress(header(last, 'From'))
  const people = new Map<string, { name: string; email: string }>()
  for (const m of t.messages) {
    for (const h of ['From', 'To', 'Cc']) {
      for (const a of splitAddresses(header(m, h))) people.set(a.email.toLowerCase(), a)
    }
  }
  const attachments: ThreadSummary['attachments'] = []
  const walk = (parts?: GmailPart[]) => {
    for (const p of parts ?? []) {
      if (p.filename) attachments.push({ name: p.filename, mimeType: p.mimeType ?? '' })
      walk(p.parts)
    }
  }
  for (const m of t.messages) walk(m.payload.parts)
  const summary: ThreadSummary = {
    id: t.id,
    subject: header(first, 'Subject') || '(no subject)',
    from: from.name,
    fromEmail: from.email,
    participants: Array.from(people.values()),
    snippet: last.snippet,
    date: new Date(Number(last.internalDate)).toISOString(),
    url: threadUrl(t.id, account),
    attachments,
    labelIds: [...new Set(t.messages.flatMap((m) => m.labelIds ?? []))],
    messageCount: t.messages.length,
    ...(account ? { account } : {}),
  }
  if (t.historyId) rememberThread(key, t.historyId, summary)
  return summary
}

export interface GmailLabel {
  id: string
  name: string
  /** 'system' (Inbox, Starred…) or 'user' (your own labels). */
  type: 'system' | 'user'
}

const SYSTEM_LABELS: GmailLabel[] = [
  { id: 'INBOX', name: 'Inbox', type: 'system' },
  { id: 'UNREAD', name: 'Unread', type: 'system' },
  { id: 'STARRED', name: 'Starred', type: 'system' },
  { id: 'IMPORTANT', name: 'Important', type: 'system' },
]
const MOCK_LABELS: GmailLabel[] = [...SYSTEM_LABELS, { id: 'L1', name: 'Clients', type: 'user' }, { id: 'L2', name: 'Invoices', type: 'user' }, { id: 'L3', name: 'Vendors', type: 'user' }, { id: 'L4', name: 'Follow up', type: 'user' }]

/** Your Gmail labels (tags), with the main system ones first. */
export async function listGmailLabels(interactive = false, inboxes: string[] = [PRIMARY]): Promise<GmailLabel[]> {
  if (!inboxes.length) return []
  if (inboxes.length > 1) {
    // Labels are matched by name in searches, so merge them by name.
    const parts = await Promise.allSettled(inboxes.map((a) => listGmailLabels(interactive, [a])))
    const ok = parts.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    if (!ok.length && parts[0]?.status === 'rejected') throw parts[0].reason
    const user = [...new Map(ok.filter((l) => l.type === 'user').map((l) => [l.name.toLowerCase(), l])).values()].sort((a, b) => a.name.localeCompare(b.name))
    return [...SYSTEM_LABELS, ...user]
  }
  const account = inboxes[0] === PRIMARY ? undefined : inboxes[0]
  if (isLiveOutlook(account)) return SYSTEM_LABELS.filter((l) => l.id !== 'IMPORTANT')
  if (googleMock()) return account ? [...SYSTEM_LABELS, { id: 'L1', name: 'Clients', type: 'user' }, { id: 'LX', name: 'Partners', type: 'user' }, { id: 'LY', name: 'Receipts', type: 'user' }] : MOCK_LABELS
  const key = account ?? PRIMARY
  const hit = labelMemo.get(key)
  if (hit && Date.now() - hit.at < LABEL_MEMO_MS) return hit.p
  const p = gfetch<{ labels?: { id: string; name: string; type: string }[] }>(SCOPES.gmail, 'https://gmail.googleapis.com/gmail/v1/users/me/labels?fields=labels(id,name,type)', interactive, undefined, account).then((r) => {
    const user = (r.labels ?? []).filter((l) => l.type === 'user').map((l) => ({ id: l.id, name: l.name, type: 'user' as const })).sort((a, b) => a.name.localeCompare(b.name))
    return [...SYSTEM_LABELS, ...user]
  })
  labelMemo.set(key, { at: Date.now(), p })
  p.catch(() => labelMemo.get(key)?.p === p && labelMemo.delete(key))
  return p
}
const labelMemo = new Map<string, { at: number; p: Promise<GmailLabel[]> }>()
const LABEL_MEMO_MS = 10 * 60_000

/** Each inbox's own labels (an inbox that can't be read gets none). */
export async function listLabelsByInbox(interactive = false, inboxes: string[] = [PRIMARY]): Promise<Record<string, GmailLabel[]>> {
  if (!inboxes.length) return {}
  const parts = await Promise.allSettled(inboxes.map((a) => listGmailLabels(interactive, [a])))
  if (parts.every((r) => r.status === 'rejected')) throw (parts[0] as PromiseRejectedResult).reason
  return Object.fromEntries(inboxes.map((a, i) => [a, parts[i].status === 'fulfilled' ? (parts[i] as PromiseFulfilledResult<GmailLabel[]>).value : []]))
}

/** All inboxes' labels as one list, user labels merged by name. */
export function mergeLabels(byInbox: Record<string, GmailLabel[]>): GmailLabel[] {
  const all = Object.values(byInbox).flat()
  const user = [...new Map(all.filter((l) => l.type === 'user').map((l) => [l.name.toLowerCase(), l])).values()].sort((a, b) => a.name.localeCompare(b.name))
  return all.length ? [...SYSTEM_LABELS, ...user] : []
}

/** Gmail search words for "any of these tags" (empty when none). */
export function tagsQuery(labels: GmailLabel[], names: string[]): string {
  const ls = names.map((n) => labels.find((l) => l.name === n)).filter(Boolean) as GmailLabel[]
  if (!ls.length) return ''
  return ls.length === 1 ? labelSearchTerm(ls[0]) : `{${ls.map(labelSearchTerm).join(' ')}}`
}

/**
 * Mark a whole thread read in Gmail. Needs permission to change mail: the main
 * sign-in asks Google for it the first time; an extra inbox must be allowed
 * first (mailAccounts.allowChanges).
 */
export async function markThreadRead(threadId: string, account?: string): Promise<void> {
  if (isLiveOutlook(account)) return ol.outlookMarkRead(threadId, account!)
  if (googleMock()) {
    mockRead.add(threadId)
    return
  }
  const id = threadId.split('~')[0]
  await gfetch<unknown>(
    SCOPES.gmailModify,
    `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(id)}/modify`,
    true,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ removeLabelIds: ['UNREAD'] }) },
    account && account !== PRIMARY ? account : undefined,
  )
}

/** Archive a thread: take it out of the inbox (it stays in All Mail). */
export async function archiveThread(threadId: string, account?: string): Promise<void> {
  if (isLiveOutlook(account)) return ol.outlookMove(threadId, account!, 'archive')
  if (googleMock()) {
    mockArchived.add(threadId)
    return
  }
  const id = threadId.split('~')[0]
  await gfetch<unknown>(
    SCOPES.gmailModify,
    `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(id)}/modify`,
    true,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ removeLabelIds: ['INBOX'] }) },
    account && account !== PRIMARY ? account : undefined,
  )
}

/** Move a thread to Gmail's Trash (Gmail deletes it for good after 30 days). */
export async function trashThread(threadId: string, account?: string): Promise<void> {
  if (isLiveOutlook(account)) return ol.outlookMove(threadId, account!, 'deleteditems')
  if (googleMock()) {
    mockArchived.add(threadId)
    return
  }
  const id = threadId.split('~')[0]
  await gfetch<unknown>(
    SCOPES.gmailModify,
    `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(id)}/trash`,
    true,
    { method: 'POST' },
    account && account !== PRIMARY ? account : undefined,
  )
}

/** A Gmail search term for "the last N hours" (Gmail's newer_than only knows days). */
export const sinceTerm = (hours: number) => (hours % 24 === 0 && hours >= 168 ? `newer_than:${hours / 24}d` : `after:${Math.floor((Date.now() - hours * 3600_000) / 1000)}`)

/** Open one email thread on its own page and print it (choose “Save as PDF” to keep a file). Nothing is stored. */
export function printThread(threadId: string, account?: string): Promise<void> {
  return printThreads([{ id: threadId, account }])
}

/** Print several email threads on one page, each starting on a new sheet. */
export async function printThreads(items: { id: string; account?: string }[]): Promise<void> {
  // Open the window first, while the click still counts, then fill it in.
  const w = window.open('', '_blank', 'width=820,height=900')
  if (!w) throw new Error('The browser blocked the print window. Allow pop-ups for this site and try again.')
  w.document.write('<p style="font:14px system-ui;padding:20px">Loading the email…</p>')
  try {
    const ctxs = await Promise.all(items.map((x) => getReplyContext(x.id, x.account)))
    const esc = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
    const one = (ctx: ReplyContext) =>
      `<article><h1>${esc(ctx.subject)}</h1>${ctx.messages
        .map((m) => `<section><div class="h"><b>${esc(m.from)}</b><span>${esc(new Date(m.date).toLocaleString())}</span></div><pre>${esc(m.text)}</pre></section>`)
        .join('')}</article>`
    const ctx = { subject: ctxs.length === 1 ? ctxs[0].subject : `${ctxs.length} emails` }
    const msgs = ctxs.map(one).join('')
    w.document.open()
    w.document.write(
      `<!doctype html><html><head><meta charset="utf-8"><title>${esc(ctx.subject)}</title><style>article+article{break-before:page}body{font:14px/1.5 system-ui,sans-serif;color:#111;max-width:760px;margin:24px auto;padding:0 16px}h1{font-size:20px}section{border-top:1px solid #ccc;padding:10px 0}.h{display:flex;justify-content:space-between;gap:12px;font-size:13px}pre{white-space:pre-wrap;font:inherit;margin:8px 0 0}</style></head><body>${msgs}<script>window.onload=()=>{window.print()}<\/script></body></html>`,
    )
    w.document.close()
  } catch (e) {
    w.close()
    throw e
  }
}

/** Sample tags added or taken off in this session, by thread. */
const mockTags = new Map<string, Set<string>>()
export const mockTagsOf = (threadId: string) => [...(mockTags.get(threadId) ?? [])]

/** Add or take off one Gmail label (tag) on a thread. */
export async function setThreadLabel(threadId: string, labelId: string, on: boolean, account?: string): Promise<void> {
  if (isLiveOutlook(account)) throw new Error('Gmail labels don’t apply to an Outlook inbox.')
  if (googleMock()) {
    const s = mockTags.get(threadId) ?? new Set<string>()
    if (on) s.add(labelId)
    else s.delete(labelId)
    mockTags.set(threadId, s)
    return
  }
  const id = threadId.split('~')[0]
  await gfetch<unknown>(
    SCOPES.gmailModify,
    `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(id)}/modify`,
    true,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(on ? { addLabelIds: [labelId] } : { removeLabelIds: [labelId] }) },
    account && account !== PRIMARY ? account : undefined,
  )
}

/** A calendar invite found in an email. */
export interface MailInvite {
  title: string
  start: Date
  end: Date
  allDay: boolean
  location: string
  organizer: string
}

/** True when an email looks like it carries a calendar invite. */
export const hasInvite = (t: ThreadSummary) => t.attachments.some((a) => a.mimeType === 'text/calendar' || a.mimeType === 'application/ics' || /\.ics$/i.test(a.name))

function icsDate(v: string, params: string): { d: Date; allDay: boolean } | null {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/)
  if (!m) return null
  const [, y, mo, da, h, mi, se, z] = m
  if (!h || /VALUE=DATE(?!-)/.test(params)) return { d: new Date(+y, +mo - 1, +da), allDay: true }
  // UTC when it ends in Z; otherwise taken as this computer's time (time zones named by TZID are rare in invites sent to you).
  return { d: z ? new Date(Date.UTC(+y, +mo - 1, +da, +h, +mi, +(se ?? 0))) : new Date(+y, +mo - 1, +da, +h, +mi, +(se ?? 0)), allDay: false }
}

/** Read the first event from iCalendar text. */
export function parseIcs(text: string): MailInvite | null {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const start = lines.findIndex((l) => l.trim() === 'BEGIN:VEVENT')
  if (start < 0) return null
  const get = (key: string) => {
    for (let i = start; i < lines.length && lines[i].trim() !== 'END:VEVENT'; i++) {
      const l = lines[i]
      const colon = l.indexOf(':')
      if (colon < 0) continue
      const head = l.slice(0, colon)
      const [name, ...params] = head.split(';')
      if (name.toUpperCase() === key) return { value: l.slice(colon + 1).trim(), params: params.join(';') }
    }
    return null
  }
  const unesc = (s: string) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1')
  const ds = get('DTSTART')
  const s = ds && icsDate(ds.value, ds.params)
  if (!s) return null
  const de = get('DTEND')
  const e = de && icsDate(de.value, de.params)
  const end = e?.d ?? new Date(s.d.getTime() + (s.allDay ? 86_400_000 : 3_600_000))
  return {
    title: unesc(get('SUMMARY')?.value ?? '(no title)'),
    start: s.d,
    end,
    allDay: s.allDay,
    location: unesc(get('LOCATION')?.value ?? ''),
    organizer: (get('ORGANIZER')?.value ?? '').replace(/^mailto:/i, ''),
  }
}

/** The calendar invite in an email, if it has one. Only read when asked; nothing is kept. */
export async function getInvite(threadId: string, account?: string): Promise<MailInvite | null> {
  if (isLiveOutlook(account)) return null
  if (account === PRIMARY) account = undefined
  const id = threadId.split('~')[0]
  if (googleMock()) {
    const d = new Date()
    d.setDate(d.getDate() + 2)
    d.setHours(14, 0, 0, 0)
    return { title: 'Design review', start: d, end: new Date(d.getTime() + 3_600_000), allDay: false, location: 'Video call', organizer: 'priya@example.com' }
  }
  type P = FullPart & { filename?: string; body?: { data?: string; attachmentId?: string } }
  const t = await gfetch<{ messages: { id: string; payload: P }[] }>(SCOPES.gmail, `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(id)}?format=full`, true, undefined, account)
  for (const m of [...t.messages].reverse()) {
    const found: P[] = []
    const walk = (p: P) => {
      if (p.mimeType === 'text/calendar' || p.mimeType === 'application/ics' || /\.ics$/i.test(p.filename ?? '')) found.push(p)
      for (const c of (p.parts ?? []) as P[]) walk(c)
    }
    walk(m.payload)
    for (const p of found) {
      let data = p.body?.data
      if (!data && p.body?.attachmentId) {
        const a = await gfetch<{ data: string }>(SCOPES.gmail, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}/attachments/${p.body.attachmentId}`, true, undefined, account)
        data = a.data
      }
      const inv = data ? parseIcs(b64urlDecode(data)) : null
      if (inv) return inv
    }
  }
  return null
}

/** What a reply needs from a thread: who to answer, the headers to thread it, and the messages as text. */
export interface ReplyContext {
  threadId: string
  account?: string
  subject: string
  to: string
  inReplyTo: string
  references: string
  /** Oldest first, each trimmed. `html` is the message's HTML part, if any (for display only). */
  messages: { from: string; date: string; text: string; html?: string }[]
}

interface FullPart {
  mimeType?: string
  body?: { data?: string }
  parts?: FullPart[]
}

const b64urlDecode = (d: string) => {
  const bin = atob(d.replace(/-/g, '+').replace(/_/g, '/'))
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
}
const htmlToText = (h: string) =>
  new DOMParser().parseFromString(h.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n'), 'text/html').body.textContent ?? ''

function partText(p: FullPart): { plain: string; html: string } {
  let plain = ''
  let html = ''
  if (p.mimeType === 'text/plain' && p.body?.data) plain += b64urlDecode(p.body.data)
  if (p.mimeType === 'text/html' && p.body?.data) html += b64urlDecode(p.body.data)
  for (const c of p.parts ?? []) {
    const r = partText(c)
    plain += r.plain
    html += r.html
  }
  return { plain, html }
}

/** Drop quoted earlier messages ("On … wrote:" and "> " lines) so each message is just its own words. */
function ownWords(text: string): string {
  const lines = text.replace(/\r/g, '').split('\n')
  const cut = lines.findIndex((l) => /^On .+wrote:\s*$/.test(l.trim()) || /^-{2,}\s*Original Message/i.test(l.trim()))
  return (cut > 0 ? lines.slice(0, cut) : lines).filter((l) => !l.startsWith('>')).join('\n').trim()
}

/** Read a thread's messages as text, to write a reply. Nothing is kept. */
export async function getReplyContext(threadId: string, account?: string): Promise<ReplyContext> {
  if (account === PRIMARY) account = undefined
  if (isLiveOutlook(account)) return ol.outlookReplyContext(threadId, account!)
  const id = threadId.split('~')[0]
  if (googleMock()) {
    const t = mockInbox().find((x) => x.id === id) ?? MOCK_THREADS[0]
    return {
      threadId,
      account,
      subject: t.subject,
      to: `${t.from} <${t.fromEmail}>`,
      inReplyTo: `<${id}@example.com>`,
      references: `<${id}@example.com>`,
      messages: [
        {
          from: `${t.from} <${t.fromEmail}>`,
          date: t.date,
          text: `${t.snippet}\n\nCould you let me know by Friday?`,
          html: `<div style="font-family:Arial,sans-serif"><h2 style="color:#1a73e8">${t.subject}</h2><p>${t.snippet}</p><p>Could you let me know by <b>Friday</b>?</p><table border="1" cellpadding="6" style="border-collapse:collapse"><tr><th>Item</th><th>Qty</th></tr><tr><td>Grill cover</td><td>12</td></tr></table><p><a href="https://example.com/order">View order</a></p><img src="https://example.com/track.gif" width="1" height="1"><script>window.top.pwned=1</script><img src="x" onerror="window.top.pwned=2"><a href="javascript:window.top.pwned=3">bad link</a><div class="gmail_quote">On Mon someone wrote: old quoted text</div></div>`,
        },
      ],
    }
  }
  const t = await gfetch<{ messages: { payload: FullPart & { headers: { name: string; value: string }[] }; internalDate: string; labelIds?: string[] }[] }>(
    SCOPES.gmail,
    `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(id)}?format=full`,
    true,
    undefined,
    account,
  )
  const h = (m: (typeof t.messages)[number], n: string) => m.payload.headers.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value ?? ''
  const msgs = t.messages.filter((m) => !m.labelIds?.includes('DRAFT'))
  // Answer the last message someone else sent; fall back to the last one.
  const lastIn = [...msgs].reverse().find((m) => !m.labelIds?.includes('SENT')) ?? msgs[msgs.length - 1]
  const subject = h(msgs[0], 'Subject') || '(no subject)'
  const msgId = h(lastIn, 'Message-ID') || h(lastIn, 'Message-Id')
  return {
    threadId,
    account,
    subject,
    to: h(lastIn, 'Reply-To') || h(lastIn, 'From'),
    inReplyTo: msgId,
    references: [h(lastIn, 'References'), msgId].filter(Boolean).join(' '),
    messages: msgs.slice(-6).map((m) => {
      const { plain, html } = partText(m.payload)
      return { from: h(m, 'From'), date: new Date(Number(m.internalDate)).toISOString(), text: ownWords(plain || htmlToText(html)).slice(0, 6000), html: html || undefined }
    }),
  }
}

const b64urlEncode = (s: string) => {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  bytes.forEach((b) => (bin += String.fromCharCode(b)))
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const encodeHeader = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(v)))}?=`)

/** Save a reply as a Gmail draft in the thread. Returns the draft's id and its message's id. */
export async function createReplyDraft(ctx: ReplyContext, body: string): Promise<{ id: string; messageId: string; subject: string }> {
  const subject = /^re:/i.test(ctx.subject) ? ctx.subject : `Re: ${ctx.subject}`
  if (isLiveOutlook(ctx.account)) return ol.outlookReplyDraft(ctx, body)
  if (googleMock()) {
    const n = mockDrafts.length + 1
    const d = { id: `mock-draft-${n}`, messageId: `mock-dmsg-${n}`, threadId: ctx.threadId, to: ctx.to, subject, body, at: new Date().toISOString(), account: ctx.account }
    mockDrafts.push(d)
    return { id: d.id, messageId: d.messageId, subject }
  }
  const raw = [
    `To: ${ctx.to}`,
    `Subject: ${encodeHeader(subject)}`,
    ctx.inReplyTo ? `In-Reply-To: ${ctx.inReplyTo}` : null,
    ctx.references ? `References: ${ctx.references}` : null,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    body,
  ]
    .filter((l): l is string => l !== null)
    .join('\r\n')
  const r = await gfetch<{ id: string; message?: { id: string } }>(
    SCOPES.gmailModify,
    'https://gmail.googleapis.com/gmail/v1/users/me/drafts',
    true,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: { raw: b64urlEncode(raw), threadId: ctx.threadId.split('~')[0] } }) },
    ctx.account,
  )
  return { id: r.id, messageId: r.message?.id ?? '', subject }
}

/** A Gmail draft, as listed on the Email page's Drafts tab (headers only). */
export interface MailDraft {
  id: string
  messageId: string
  threadId: string
  subject: string
  to: string
  snippet: string
  date: string
  /** 'primary' or an extra inbox's address. */
  account: string
}

/** Where a draft opens in Gmail. */
export const draftUrl = (messageId: string, account?: string) =>
  isLiveOutlook(account) ? ol.outlookDraftUrl(messageId) :
  `https://mail.google.com/mail/u/${account && account !== PRIMARY ? encodeURIComponent(account) : '0'}/#drafts?compose=${encodeURIComponent(messageId)}`

const MOCK_SAMPLE_DRAFTS = [
  { id: 'mock-draft-a', messageId: 'mock-dmsg-a', threadId: 'mock-g2', to: 'Priya Shah <priya@example.com>', subject: 'Re: Launch plan #101', body: 'Thanks Priya, Tuesday works for the launch review.', at: new Date(Date.now() - 3600_000).toISOString() },
  { id: 'mock-draft-b', messageId: 'mock-dmsg-b', threadId: 'mock-g5', to: 'Accounts <billing@example.com>', subject: 'Re: Invoice #104', body: 'Paid today, receipt attached.', at: new Date(Date.now() - 2 * 86_400_000).toISOString() },
]
const mockSentDrafts = new Set<string>()

/** The drafts in one inbox, newest first. */
const draftMemo = new Map<string, MailDraft>()

export async function listDrafts(account: string = PRIMARY, max = 25, interactive = false): Promise<MailDraft[]> {
  if (isLiveOutlook(account)) return ol.outlookDrafts(account, max, interactive)
  if (googleMock()) {
    const pool = account === PRIMARY ? [...MOCK_SAMPLE_DRAFTS, ...mockDrafts.filter((d) => !d.account || d.account === PRIMARY)] : mockDrafts.filter((d) => d.account === account)
    return pool
      .filter((d) => !mockSentDrafts.has(d.id))
      .map((d) => ({ id: d.id, messageId: d.messageId, threadId: d.threadId, subject: d.subject, to: d.to, snippet: d.body.slice(0, 140), date: d.at, account }))
      .sort((a, b) => b.date.localeCompare(a.date))
  }
  const acct = account === PRIMARY ? undefined : account
  const list = await gfetch<{ drafts?: { id: string; message: { id: string; threadId: string } }[] }>(SCOPES.gmail, `https://gmail.googleapis.com/gmail/v1/users/me/drafts?maxResults=${max}`, interactive, undefined, acct)
  // An edited draft gets a new message id, so one already read this session
  // (kept in memory only) is reused until it changes.
  const out = await mapLimit(list.drafts ?? [], 8, async (d): Promise<MailDraft | null> => {
      const key = `${account}|${d.id}|${d.message.id}`
      const memo = draftMemo.get(key)
      if (memo) return memo
      try {
        const g = await gfetch<{ message: { id: string; threadId: string; snippet?: string; internalDate?: string; payload?: { headers?: { name: string; value: string }[] } } }>(
          SCOPES.gmail,
          `https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(d.id)}?format=metadata&metadataHeaders=To&metadataHeaders=Subject`,
          interactive,
          undefined,
          acct,
        )
        const h = (n: string) => g.message.payload?.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? ''
        return {
          id: d.id,
          messageId: g.message.id,
          threadId: g.message.threadId,
          subject: h('subject') || '(no subject)',
          to: h('to'),
          snippet: g.message.snippet ?? '',
          date: new Date(Number(g.message.internalDate) || Date.now()).toISOString(),
          account,
        }
      } catch {
        return null
      }
    })
  for (const d of out) if (d) draftMemo.set(`${account}|${d.id}|${d.messageId}`, d)
  if (draftMemo.size > 300) draftMemo.clear()
  return out.filter((d): d is MailDraft => !!d).sort((a, b) => b.date.localeCompare(a.date))
}

/** Send a draft now (used for scheduled sends when no server is set up). */
export async function sendDraft(draftId: string, account: string = PRIMARY): Promise<{ id: string; threadId: string }> {
  if (isLiveOutlook(account)) return ol.outlookSendDraft(draftId, account)
  if (googleMock()) {
    mockSentDrafts.add(draftId)
    return { id: `mock-sent-${draftId}`, threadId: 'mock-g1' }
  }
  return gfetch<{ id: string; threadId: string }>(
    SCOPES.gmailModify,
    'https://gmail.googleapis.com/gmail/v1/users/me/drafts/send',
    true,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: draftId }) },
    account === PRIMARY ? undefined : account,
  )
}

/** What kind of email a thread is, from Gmail's inbox categories. */
export type MailCategory = 'direct' | 'notifications' | 'newsletters' | 'offers'
export const MAIL_CATEGORIES: { key: MailCategory; icon: string; label: string; query: string; hint: string }[] = [
  { key: 'direct', icon: '✉', label: 'Direct', query: 'category:primary', hint: 'Mail to you from people (Gmail Primary)' },
  { key: 'notifications', icon: '🔔', label: 'Notifications', query: 'category:updates', hint: 'Receipts, alerts and account notices (Gmail Updates)' },
  { key: 'newsletters', icon: '📰', label: 'Newsletters', query: '{category:forums category:social}', hint: 'Lists, groups and social mail (Gmail Forums and Social)' },
  { key: 'offers', icon: '🏷', label: 'Special offers', query: 'category:promotions', hint: 'Deals and marketing (Gmail Promotions)' },
]
function mailCategoryKey(t: Pick<ThreadSummary, 'labelIds'>): string {
  const l = t.labelIds ?? []
  if (l.includes('CATEGORY_PROMOTIONS')) return 'promotions'
  if (l.includes('CATEGORY_UPDATES')) return 'updates'
  if (l.includes('CATEGORY_FORUMS')) return 'forums'
  if (l.includes('CATEGORY_SOCIAL')) return 'social'
  return 'primary'
}
export function mailCategory(t: Pick<ThreadSummary, 'labelIds'>): MailCategory {
  const k = mailCategoryKey(t)
  return k === 'promotions' ? 'offers' : k === 'updates' ? 'notifications' : k === 'forums' || k === 'social' ? 'newsletters' : 'direct'
}

/** Unread conversations in an inbox from the last few days (counted up to 500). */
export async function inboxUnread(account: string = PRIMARY, hours = 168, interactive = false): Promise<number> {
  if (isLiveOutlook(account)) return ol.outlookUnread(account, hours, interactive)
  const q = `in:inbox is:unread ${sinceTerm(hours)}`
  if (googleMock()) return mockInbox().filter((t) => mockMatches(t, q)).length - (account === PRIMARY ? 0 : 1)
  const r = await gfetch<{ threads?: { id: string }[] }>(
    SCOPES.gmail,
    `https://gmail.googleapis.com/gmail/v1/users/me/threads?maxResults=500&fields=threads/id&q=${encodeURIComponent(q)}`,
    interactive,
    undefined,
    account === PRIMARY ? undefined : account,
  )
  return r.threads?.length ?? 0
}

/** How a label is written in a Gmail search. */
export function labelSearchTerm(l: Pick<GmailLabel, 'id' | 'name' | 'type'>): string {
  if (l.type === 'system') return l.id === 'UNREAD' ? 'is:unread' : l.id === 'STARRED' ? 'is:starred' : l.id === 'IMPORTANT' ? 'is:important' : 'in:inbox'
  return `label:${l.name.trim().replace(/[\s]+/g, '-')}`
}

/** Sample inbox for paging: the three sample threads plus generated ones. */
function mockInbox(): ThreadSummary[] {
  const senders = [['Jordan Lee', 'jordan@example.com'], ['Miron Sales', 'sales@example.com'], ['Priya Shah', 'priya@example.com'], ['Accounts', 'billing@example.com']]
  const topics = ['Invoice', 'Launch plan', 'Weekly update', 'Contract draft', 'Budget question', 'Meeting notes', 'Design review', 'Order confirmation']
  const extra: ThreadSummary[] = Array.from({ length: 22 }, (_, i) => {
    const [from, fromEmail] = senders[i % senders.length]
    return {
      id: `mock-g${i + 1}`,
      subject: `${topics[i % topics.length]} #${100 + i}`,
      from,
      fromEmail,
      participants: [{ name: from, email: fromEmail }],
      snippet: `Sample message ${i + 1} about ${topics[i % topics.length].toLowerCase()}.`,
      date: new Date(Date.now() - (i * 0.8 + 0.4) * 86_400_000).toISOString(),
      url: 'https://mail.google.com/',
      attachments: i === 3 ? [{ name: 'invite.ics', mimeType: 'text/calendar' }] : i % 3 === 0 ? [{ name: `File ${i + 1}.pdf`, mimeType: 'application/pdf' }] : [],
      labelIds: ['INBOX', ...(i % 2 ? ['UNREAD'] : []), ['L1', 'L2', 'L3', 'L4'][i % 4], ...(i % 5 === 1 ? ['CATEGORY_UPDATES'] : i % 5 === 2 ? ['CATEGORY_PROMOTIONS'] : i % 5 === 3 ? ['CATEGORY_FORUMS'] : ['CATEGORY_PERSONAL'])],
    }
  })
  return [...MOCK_THREADS.map((t, i) => ({ ...t, labelIds: ['INBOX', i === 0 ? 'L3' : 'L1', 'IMPORTANT'] })), ...extra].sort((a, b) => b.date.localeCompare(a.date))
}

function mockMatches(t: ThreadSummary, query: string): boolean {
  const q = query.toLowerCase()
  for (const m of q.matchAll(/label:([\w/-]+)/g)) {
    const want = m[1]
    const ids = MOCK_LABELS.filter((l) => l.type === 'user' && l.name.toLowerCase().replace(/\s+/g, '-') === want).map((l) => l.id)
    if (!ids.some((id) => t.labelIds?.includes(id))) return false
  }
  if (q.includes('is:unread') && !t.labelIds?.includes('UNREAD')) return false
  const cats = [...q.matchAll(/category:(\w+)/g)].map((m) => m[1])
  if (cats.length && !cats.includes(mailCategoryKey(t))) return false
  if (q.includes('is:starred') && !t.labelIds?.includes('STARRED')) return false
  if (q.includes('has:attachment') && !t.attachments.length) return false
  const nd = q.match(/newer_than:(\d+)d/)
  if (nd && Date.parse(t.date) < Date.now() - Number(nd[1]) * 86_400_000) return false
  const af = q.match(/after:(\d{9,})/)
  if (af && Date.parse(t.date) < Number(af[1]) * 1000) return false
  const froms = [...q.matchAll(/from:([^\s})]+)/g)].map((m) => m[1])
  if (froms.length && !froms.some((f) => t.fromEmail.toLowerCase().includes(f) || t.from.toLowerCase().includes(f))) return false
  const words = q.replace(/\{[^}]*\}|[\w_]+:[^\s)]+|[(){}"]|\bor\b/g, ' ').split(/\s+/).filter((w) => w.length > 2)
  return !words.length || words.some((w) => (t.subject + ' ' + t.snippet + ' ' + t.from).toLowerCase().includes(w))
}

/**
 * One page of a Gmail search: threads, the token for the next page, and Gmail's
 * estimate of the total. With several inboxes, each page takes up to pageSize
 * from every inbox that still has more, newest first; the token carries each
 * inbox's own place.
 */
export async function searchThreadsPage(
  query: string,
  pageSize = 10,
  pageToken?: string,
  interactive = false,
  inboxes: string[] = [PRIMARY],
  /** Extra search words for particular inboxes, e.g. their own tag filters. */
  extraFor: Record<string, string> = {},
): Promise<{ threads: ThreadSummary[]; next: string | null; estimate: number; failed?: { account: string; message: string }[] }> {
  if (!inboxes.length) return { threads: [], next: null, estimate: 0 }
  if (inboxes.length === 1 && extraFor[inboxes[0]]) query = [query, extraFor[inboxes[0]]].filter(Boolean).join(' ')
  if (inboxes.length > 1) {
    const places: Record<string, string | null> = pageToken ? JSON.parse(pageToken) : Object.fromEntries(inboxes.map((a) => [a, '']))
    const live = inboxes.filter((a) => places[a] !== null && places[a] !== undefined)
    const parts = await Promise.allSettled(live.map((a) => searchThreadsPage([query, extraFor[a] ?? ''].filter(Boolean).join(' '), pageSize, places[a] || undefined, interactive, [a])))
    const threads: ThreadSummary[] = []
    const failed: { account: string; message: string }[] = []
    let estimate = 0
    const nextPlaces: Record<string, string | null> = {}
    parts.forEach((r, i) => {
      const a = live[i]
      if (r.status === 'fulfilled') {
        threads.push(...r.value.threads)
        estimate += r.value.estimate
        nextPlaces[a] = r.value.next
      } else {
        nextPlaces[a] = null
        if (r.reason instanceof GoogleAuthNeeded && live.length === 1) throw r.reason
        failed.push({ account: a, message: r.reason instanceof Error ? r.reason.message : String(r.reason) })
      }
    })
    if (!threads.length && failed.length === live.length && parts[0]?.status === 'rejected') throw parts[0].reason
    const more = Object.values(nextPlaces).some((v) => v)
    threads.sort((a, b) => b.date.localeCompare(a.date))
    return { threads, next: more ? JSON.stringify(nextPlaces) : null, estimate, failed: failed.length ? failed : undefined }
  }
  const account = inboxes[0] === PRIMARY ? undefined : inboxes[0]
  if (isLiveOutlook(account)) return ol.outlookSearchPage(query, pageSize, pageToken, account!, interactive)
  if (googleMock()) {
    const hits = tagMock(mockInbox().filter((t) => mockMatches(t, query)), account).filter((t) => !mockArchived.has(t.id) || !/in:inbox/.test(query))
    const from = Number(pageToken ?? 0)
    const next = from + pageSize < hits.length ? String(from + pageSize) : null
    return { threads: hits.slice(from, from + pageSize), next, estimate: hits.length }
  }
  const list = await gfetch<{ threads?: { id: string; historyId?: string }[]; nextPageToken?: string; resultSizeEstimate?: number }>(
    SCOPES.gmail,
    `https://gmail.googleapis.com/gmail/v1/users/me/threads?maxResults=${pageSize}&fields=threads(id,historyId),nextPageToken,resultSizeEstimate&q=${encodeURIComponent(query)}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`,
    interactive,
    undefined,
    account,
  )
  // Unchanged emails come from memory; the rest are read 8 at a time, which
  // stays inside Gmail's per-second limit instead of being slowed by it.
  const threads = await mapLimit(list.threads ?? [], 8, (t) => getThread(t.id, interactive, account, t.historyId))
  return { threads, next: list.nextPageToken ?? null, estimate: list.resultSizeEstimate ?? threads.length }
}

// ---- Calendar -----------------------------------------------------------------
export interface CalEvent {
  id: string
  title: string
  start: string
  end: string
  allDay: boolean
  attendees: string[]
  url: string
  location: string
  /** Google Meet, Zoom or Teams link, when the event has one. */
  joinUrl?: string
  /** Which calendar it came from, and that calendar's colour. */
  calendarId?: string
  color?: string
}

export interface CalendarInfo {
  id: string
  name: string
  color: string
  primary: boolean
  /** You can add events to it. */
  writable: boolean
  /** Ticked in Google Calendar itself (used as the first default here). */
  googleSelected: boolean
}

const MOCK_CALENDARS: CalendarInfo[] = [
  { id: 'primary', name: 'My calendar', color: '#4285f4', primary: true, writable: true, googleSelected: true },
  { id: 'mock-family', name: 'Family', color: '#33b679', primary: false, writable: true, googleSelected: true },
  { id: 'mock-holidays', name: 'Holidays', color: '#e67c73', primary: false, writable: false, googleSelected: false },
]

/** Every calendar in the Google account's list (yours, shared and subscribed). */
export async function listCalendars(interactive = false): Promise<CalendarInfo[]> {
  if (googleMock()) return MOCK_CALENDARS
  const out: CalendarInfo[] = []
  let pageToken: string | undefined
  do {
    const url = new URL('https://www.googleapis.com/calendar/v3/users/me/calendarList')
    url.searchParams.set('maxResults', '250')
    if (pageToken) url.searchParams.set('pageToken', pageToken)
    const data = await gfetch<{
      items?: { id: string; summary?: string; summaryOverride?: string; backgroundColor?: string; primary?: boolean; accessRole?: string; selected?: boolean; deleted?: boolean }[]
      nextPageToken?: string
    }>(SCOPES.calendarRead, url.toString(), interactive)
    for (const c of data.items ?? []) {
      if (c.deleted) continue
      out.push({
        id: c.id,
        name: c.summaryOverride || c.summary || c.id,
        color: c.backgroundColor ?? '#4285f4',
        primary: !!c.primary,
        writable: c.accessRole === 'owner' || c.accessRole === 'writer',
        googleSelected: !!c.selected,
      })
    }
    pageToken = data.nextPageToken
  } while (pageToken)
  return out.sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name))
}

function mockEvents(from: Date): CalEvent[] {
  const mk = (dayOffset: number, h: number, len: number, title: string): CalEvent => {
    const s = new Date(from)
    s.setDate(s.getDate() + dayOffset)
    s.setHours(h, 0, 0, 0)
    const e = new Date(s.getTime() + len * 60000)
    return {
      id: `mock-${dayOffset}-${h}`,
      title,
      start: s.toISOString(),
      end: e.toISOString(),
      allDay: false,
      attendees: [],
      url: 'https://calendar.google.com/',
      location: '',
      ...(title === 'Team sync' ? { joinUrl: 'https://meet.google.com/abc-defg-hij' } : {}),
    }
  }
  return [
    mk(0, 10, 60, 'Team sync'),
    mk(1, 14, 90, 'Dealer call'),
    mk(2, 9, 30, 'Dentist'),
    mk(3, 11, 60, 'Lunch with mentor'),
    mk(4, 15, 60, 'Weekly review'),
  ]
}

export async function listEvents(from: Date, to: Date, interactive = false, q?: string, calendarId = 'primary'): Promise<CalEvent[]> {
  if (googleMock()) {
    const all =
      calendarId === 'primary'
        ? mockEvents(from)
        : calendarId === 'mock-family'
          ? mockEvents(from)
              .slice(0, 2)
              .map((e, i) => ({ ...e, id: `fam-${i}`, title: i ? 'School pickup' : 'Family dinner', start: new Date(+new Date(e.start) + 7 * 3_600_000).toISOString(), end: new Date(+new Date(e.end) + 7 * 3_600_000).toISOString() }))
          : [{ ...mockEvents(from)[2], id: 'hol-1', title: 'Public holiday', allDay: true }]
    const inRange = all.filter((e) => new Date(e.start) < to).map((e) => ({ ...e, calendarId }))
    if (!q) return inRange
    return inRange.filter((e) => e.title.toLowerCase().includes(q.toLowerCase()))
  }
  const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`)
  url.searchParams.set('timeMin', from.toISOString())
  url.searchParams.set('timeMax', to.toISOString())
  url.searchParams.set('singleEvents', 'true')
  url.searchParams.set('orderBy', 'startTime')
  url.searchParams.set('maxResults', '250')
  if (q) url.searchParams.set('q', q)
  const data = await gfetch<{
    items?: {
      id: string
      summary?: string
      start: { dateTime?: string; date?: string }
      end: { dateTime?: string; date?: string }
      attendees?: { email: string }[]
      htmlLink: string
      location?: string
      description?: string
      hangoutLink?: string
      conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] }
      transparency?: string
      status?: string
    }[]
  }>(SCOPES.calendarRead, url.toString(), interactive)
  return (data.items ?? [])
    .filter((e) => e.status !== 'cancelled')
    .map((e) => ({
      id: e.id,
      title: e.summary ?? '(busy)',
      start: e.start.dateTime ?? new Date(e.start.date + 'T00:00:00').toISOString(),
      end: e.end.dateTime ?? new Date(e.end.date + 'T00:00:00').toISOString(),
      allDay: !e.start.dateTime,
      attendees: (e.attendees ?? []).map((a) => a.email),
      url: e.htmlLink,
      location: e.location ?? '',
      joinUrl:
        e.hangoutLink ||
        e.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri ||
        findMeetingLink(`${e.location ?? ''} ${e.description ?? ''}`) ||
        undefined,
      calendarId,
    }))
}

/** The first Google Meet, Zoom, Teams or Webex link in some text. */
export function findMeetingLink(text: string): string | null {
  const m = text.match(/https:\/\/(?:meet\.google\.com|[\w.-]*zoom\.us|teams\.microsoft\.com|teams\.live\.com|[\w.-]*webex\.com)\/[^\s"'<>)]+/i)
  return m ? m[0] : null
}

/** Events in a window around now that mention any of the given words/emails. */
export async function relatedEvents(terms: string[], emails: string[], interactive = false): Promise<CalEvent[]> {
  const from = addDays(new Date(), -30)
  const to = addDays(new Date(), 60)
  const all = await listEvents(from, to, interactive)
  const ts = terms.map((t) => t.toLowerCase()).filter((t) => t.length > 2)
  const es = emails.map((e) => e.toLowerCase())
  return all.filter(
    (e) =>
      e.attendees.some((a) => es.includes(a.toLowerCase())) ||
      ts.some((t) => e.title.toLowerCase().includes(t)),
  )
}

export async function createCalendarEvent(title: string, start: Date, end: Date, description: string): Promise<string> {
  if (googleMock()) return 'https://calendar.google.com/'
  const data = await gfetch<{ htmlLink: string }>(
    SCOPES.calendarWrite,
    'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    true,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        summary: title,
        description,
        start: { dateTime: start.toISOString() },
        end: { dateTime: end.toISOString() },
        transparency: 'opaque',
      }),
    },
  )
  return data.htmlLink
}

/**
 * Create an event, or update the one copied earlier (by id). If the earlier
 * event was deleted in Google, a new one is made. Only called after the user
 * confirms the copy.
 */
export async function upsertEvent(
  calendarId: string,
  eventId: string | null | undefined,
  ev: { title: string; start: Date; end: Date; description: string },
): Promise<{ id: string; url: string }> {
  if (googleMock()) return { id: eventId || `mock-ev-${Math.random().toString(36).slice(2)}`, url: 'https://calendar.google.com/' }
  const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`
  const body = JSON.stringify({
    summary: ev.title,
    description: ev.description,
    start: { dateTime: ev.start.toISOString() },
    end: { dateTime: ev.end.toISOString() },
    transparency: 'opaque',
    status: 'confirmed',
  })
  const init = (method: string): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body })
  if (eventId) {
    try {
      const r = await gfetch<{ id: string; htmlLink: string; status?: string }>(SCOPES.calendarWrite, `${base}/${encodeURIComponent(eventId)}`, true, init('PATCH'))
      return { id: r.id, url: r.htmlLink }
    } catch (e) {
      if (!(e instanceof GoogleApiError && (e.status === 404 || e.status === 410))) throw e
    }
  }
  const r = await gfetch<{ id: string; htmlLink: string }>(SCOPES.calendarWrite, base, true, init('POST'))
  return { id: r.id, url: r.htmlLink }
}

/** Move one event (only its start and end; title, notes and guests stay). Called only after the user confirms. */
export async function moveEvent(calendarId: string, eventId: string, start: Date, end: Date): Promise<void> {
  if (googleMock()) return
  const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`
  await gfetch(SCOPES.calendarWrite, url, true, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() } }),
  })
}

/** Create a plain event on one calendar. Called only from an explicit click. */
export async function createEventOn(calendarId: string, title: string, start: Date, end: Date, description = ''): Promise<CalEvent> {
  const base = { title, start: start.toISOString(), end: end.toISOString(), allDay: false, attendees: [], location: '', calendarId }
  if (googleMock()) return { ...base, id: `mock-new-${Math.random().toString(36).slice(2)}`, url: 'https://calendar.google.com/' }
  const r = await gfetch<{ id: string; htmlLink: string }>(SCOPES.calendarWrite, `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`, true, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ summary: title, description, start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() } }),
  })
  return { ...base, id: r.id, url: r.htmlLink }
}

/** A weekly repeating event (routine work session) on the primary calendar. */
export async function createWeeklyEvent(
  title: string,
  firstStart: Date,
  minutes: number,
  weekdays: number[],
): Promise<string> {
  if (googleMock()) return 'https://calendar.google.com/'
  const codes = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const local = (d: Date) => {
    const p = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`
  }
  const end = new Date(firstStart.getTime() + minutes * 60000)
  const data = await gfetch<{ htmlLink: string }>(
    SCOPES.calendarWrite,
    'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    true,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        summary: title,
        description: 'Work session from Nexus Planner',
        start: { dateTime: local(firstStart), timeZone },
        end: { dateTime: local(end), timeZone },
        recurrence: [`RRULE:FREQ=WEEKLY;BYDAY=${weekdays.map((d) => codes[d]).join(',')}`],
        transparency: 'opaque',
      }),
    },
  )
  return data.htmlLink
}

// ---- Drive ----------------------------------------------------------------------
export interface DriveFile {
  id: string
  name: string
  mimeType: string
  modifiedTime: string
  size: number | null
  url: string
  isFolder: boolean
}

const FOLDER = 'application/vnd.google-apps.folder'

const MOCK_DRIVE: DriveFile[] = [
  { id: 'mock-f1', name: 'Project plan.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', modifiedTime: new Date(Date.now() - 2 * 86400000).toISOString(), size: 48000, url: 'https://drive.google.com/', isFolder: false },
  { id: 'mock-f2', name: 'Budget.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', modifiedTime: new Date(Date.now() - 5 * 86400000).toISOString(), size: 22000, url: 'https://drive.google.com/', isFolder: false },
  { id: 'mock-f3', name: 'Logo.png', mimeType: 'image/png', modifiedTime: new Date(Date.now() - 9 * 86400000).toISOString(), size: 120000, url: 'https://drive.google.com/', isFolder: false },
]

type RawDrive = { id: string; name: string; mimeType: string; modifiedTime: string; size?: string; webViewLink?: string }
const toDrive = (f: RawDrive): DriveFile => ({
  id: f.id,
  name: f.name,
  mimeType: f.mimeType,
  modifiedTime: f.modifiedTime,
  size: f.size ? Number(f.size) : null,
  url: f.webViewLink ?? `https://drive.google.com/open?id=${f.id}`,
  isFolder: f.mimeType === FOLDER,
})

async function driveQuery(q: string, interactive: boolean, max = 100): Promise<DriveFile[]> {
  const url = new URL('https://www.googleapis.com/drive/v3/files')
  url.searchParams.set('q', q)
  url.searchParams.set('pageSize', String(max))
  url.searchParams.set('orderBy', 'folder,modifiedTime desc')
  url.searchParams.set('fields', 'files(id,name,mimeType,modifiedTime,size,webViewLink)')
  url.searchParams.set('supportsAllDrives', 'true')
  url.searchParams.set('includeItemsFromAllDrives', 'true')
  const data = await gfetch<{ files?: RawDrive[] }>(SCOPES.drive, url.toString(), interactive)
  return (data.files ?? []).map(toDrive)
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")

export async function driveListFolder(folderId: string, interactive = false): Promise<DriveFile[]> {
  if (googleMock()) return MOCK_DRIVE
  return driveQuery(`'${esc(folderId)}' in parents and trashed = false`, interactive)
}

export async function driveSearch(text: string, foldersOnly = false, interactive = false): Promise<DriveFile[]> {
  if (googleMock()) {
    const f = MOCK_DRIVE.filter((x) => x.name.toLowerCase().includes(text.toLowerCase()))
    return foldersOnly ? [{ ...MOCK_DRIVE[0], id: 'mock-folder', name: text || 'Sample folder', isFolder: true, mimeType: FOLDER }] : f
  }
  const parts = ['trashed = false']
  if (text) parts.push(`name contains '${esc(text)}'`)
  if (foldersOnly) parts.push(`mimeType = '${FOLDER}'`)
  return driveQuery(parts.join(' and '), interactive, 25)
}

// ---- YouTube ----------------------------------------------------------------------

export interface YtVideo {
  id: string
  title: string
  channel: string
  url: string
  thumb: string
  published: string
  durationSec: number
  description: string
  views?: number
  likes?: number
  comments?: number
}

const isoDur = (d: string) => {
  const m = d.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/)
  return m ? (+(m[1] ?? 0)) * 86400 + (+(m[2] ?? 0)) * 3600 + (+(m[3] ?? 0)) * 60 + +(m[4] ?? 0) : 0
}

const MOCK_VIDEOS: YtVideo[] = [
  ['vid00000001', 'How to plan a product launch in 30 days', 'Launch School', 1260, 184000, 5200, 12],
  ['vid00000002', 'Product launch checklist, explained', 'Startup Notes', 845, 9300, 310, 70],
  ['vid00000003', 'Pricing your launch: a teardown', 'Growth Lab', 2210, 52000, 2100, 400],
].map(([id, title, channel, dur, views, likes, daysAgo]) => ({
  id: id as string,
  title: title as string,
  channel: channel as string,
  url: `https://www.youtube.com/watch?v=${id}`,
  thumb: '',
  published: new Date(Date.now() - (daysAgo as number) * 86400_000).toISOString().slice(0, 10),
  durationSec: dur as number,
  description: `Sample video about ${(title as string).toLowerCase()}. It walks through the steps, with examples and a checklist at the end.`,
  views: views as number,
  likes: likes as number,
}))

/** Full details (duration, whole description) for up to 50 videos. */
export async function youtubeVideos(ids: string[], interactive = false): Promise<YtVideo[]> {
  if (!ids.length) return []
  if (googleMock()) return ids.map((id, i) => MOCK_VIDEOS.find((v) => v.id === id) ?? { ...MOCK_VIDEOS[i % 3], id, url: `https://www.youtube.com/watch?v=${id}` })
  const url = new URL('https://www.googleapis.com/youtube/v3/videos')
  url.searchParams.set('part', 'snippet,contentDetails,statistics')
  url.searchParams.set('id', ids.slice(0, 50).join(','))
  const d = await gfetch<{
    items?: { id: string; snippet: { title: string; channelTitle: string; publishedAt: string; description: string; thumbnails?: Record<string, { url: string }> }; contentDetails: { duration: string }; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } }[]
  }>(SCOPES.youtube, url.toString(), interactive)
  const byId = new Map((d.items ?? []).map((v) => [v.id, v]))
  return ids
    .map((id) => byId.get(id))
    .filter((v): v is NonNullable<typeof v> => !!v)
    .map((v) => ({
      id: v.id,
      title: v.snippet.title,
      channel: v.snippet.channelTitle,
      url: `https://www.youtube.com/watch?v=${v.id}`,
      thumb: v.snippet.thumbnails?.medium?.url ?? v.snippet.thumbnails?.default?.url ?? '',
      published: v.snippet.publishedAt.slice(0, 10),
      durationSec: isoDur(v.contentDetails.duration),
      description: v.snippet.description,
      views: v.statistics?.viewCount != null ? Number(v.statistics.viewCount) : undefined,
      likes: v.statistics?.likeCount != null ? Number(v.statistics.likeCount) : undefined,
      comments: v.statistics?.commentCount != null ? Number(v.statistics.commentCount) : undefined,
    }))
}

export interface YtSearchOpts {
  /** relevance (default), viewCount, date or rating. */
  order?: 'relevance' | 'viewCount' | 'date' | 'rating'
  /** Only videos published after this date. */
  after?: Date
  /** any, short (<4 min), medium (4–20 min), long (>20 min). */
  duration?: 'any' | 'short' | 'medium' | 'long'
  max?: number
}

export async function youtubeSearch(q: string, interactive = false, opts: YtSearchOpts = {}): Promise<YtVideo[]> {
  if (googleMock()) return q ? MOCK_VIDEOS : []
  const url = new URL('https://www.googleapis.com/youtube/v3/search')
  url.searchParams.set('part', 'snippet')
  url.searchParams.set('type', 'video')
  url.searchParams.set('maxResults', String(Math.min(50, opts.max ?? 12)))
  url.searchParams.set('q', q)
  if (opts.order && opts.order !== 'relevance') url.searchParams.set('order', opts.order)
  if (opts.after) url.searchParams.set('publishedAfter', opts.after.toISOString())
  if (opts.duration && opts.duration !== 'any') url.searchParams.set('videoDuration', opts.duration)
  const d = await gfetch<{ items?: { id: { videoId?: string } }[] }>(SCOPES.youtube, url.toString(), interactive)
  return youtubeVideos((d.items ?? []).map((i) => i.id.videoId).filter((x): x is string => !!x), interactive)
}

/** The videos in a playlist, in order (up to 100). */
export async function youtubePlaylist(id: string, interactive = false): Promise<YtVideo[]> {
  if (googleMock()) return MOCK_VIDEOS
  const ids: string[] = []
  let pageToken: string | undefined
  do {
    const url = new URL('https://www.googleapis.com/youtube/v3/playlistItems')
    url.searchParams.set('part', 'contentDetails')
    url.searchParams.set('maxResults', '50')
    url.searchParams.set('playlistId', id)
    if (pageToken) url.searchParams.set('pageToken', pageToken)
    const d = await gfetch<{ items?: { contentDetails: { videoId: string } }[]; nextPageToken?: string }>(SCOPES.youtube, url.toString(), interactive)
    ids.push(...(d.items ?? []).map((i) => i.contentDetails.videoId))
    pageToken = d.nextPageToken
  } while (pageToken && ids.length < 100)
  const out: YtVideo[] = []
  for (let i = 0; i < ids.length; i += 50) out.push(...(await youtubeVideos(ids.slice(i, i + 50), interactive)))
  return out
}

export interface YtChannel {
  id: string
  title: string
  thumb: string
  description: string
  /** Subscriber count (YouTube rounds it); null when the channel hides it. */
  subscribers?: number | null
}

const MOCK_CHANNELS: YtChannel[] = [
  { id: 'UCmock000000000000000001', title: 'Launch School', thumb: '', description: 'Sample channel about launches.', subscribers: 1_240_000 },
  { id: 'UCmock000000000000000002', title: 'Growth Lab', thumb: '', description: 'Sample channel about growth.', subscribers: 48_300 },
]

/** Subscriber counts for channels, 50 at a time (null when hidden). */
export async function youtubeChannelStats(ids: string[], interactive = false): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>()
  if (googleMock()) {
    for (const id of ids) out.set(id, MOCK_CHANNELS.find((c) => c.id === id)?.subscribers ?? 12_500)
    return out
  }
  for (let i = 0; i < ids.length; i += 50) {
    const url = new URL('https://www.googleapis.com/youtube/v3/channels')
    url.searchParams.set('part', 'statistics')
    url.searchParams.set('id', ids.slice(i, i + 50).join(','))
    url.searchParams.set('maxResults', '50')
    const d = await gfetch<{ items?: { id: string; statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean } }[] }>(SCOPES.youtube, url.toString(), interactive)
    for (const c of d.items ?? []) out.set(c.id, c.statistics?.hiddenSubscriberCount || c.statistics?.subscriberCount == null ? null : Number(c.statistics.subscriberCount))
  }
  return out
}

async function withStats(list: YtChannel[], interactive: boolean): Promise<YtChannel[]> {
  if (!list.length) return list
  try {
    const stats = await youtubeChannelStats(list.map((c) => c.id), interactive)
    return list.map((c) => ({ ...c, subscribers: stats.has(c.id) ? stats.get(c.id)! : null }))
  } catch {
    return list
  }
}

export interface YtLiked {
  id: string
  title: string
  channel: string
  channelId: string
  thumb: string
  published: string
  durationSec: number
  description: string
}

const isoSeconds = (d: string) => {
  const m = d.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/)
  return m ? +(m[1] ?? 0) * 86400 + +(m[2] ?? 0) * 3600 + +(m[3] ?? 0) * 60 + +(m[4] ?? 0) : 0
}

/** Videos the signed-in account has liked on YouTube, newest like first (up to `max`). */
export async function youtubeLikedVideos(max = 200, interactive = false): Promise<YtLiked[]> {
  if (googleMock())
    return [
      { id: 'mockLike01', title: 'How to plan a launch week', channel: 'Launch School', channelId: MOCK_CHANNELS[0].id, thumb: '', published: new Date(Date.now() - 20 * 86400_000).toISOString(), durationSec: 1260, description: 'Sample liked video.' },
      { id: 'mockLike02', title: 'Pricing experiments that worked', channel: 'Growth Lab', channelId: MOCK_CHANNELS[1].id, thumb: '', published: new Date(Date.now() - 45 * 86400_000).toISOString(), durationSec: 840, description: 'Sample liked video.' },
    ]
  const out: YtLiked[] = []
  let pageToken: string | undefined
  do {
    const url = new URL('https://www.googleapis.com/youtube/v3/videos')
    url.searchParams.set('part', 'snippet,contentDetails')
    url.searchParams.set('myRating', 'like')
    url.searchParams.set('maxResults', '50')
    if (pageToken) url.searchParams.set('pageToken', pageToken)
    const d = await gfetch<{
      items?: { id: string; snippet: { title: string; channelTitle: string; channelId: string; publishedAt: string; description: string; thumbnails?: Record<string, { url: string }> }; contentDetails?: { duration?: string } }[]
      nextPageToken?: string
    }>(SCOPES.youtube, url.toString(), interactive)
    for (const v of d.items ?? [])
      out.push({
        id: v.id,
        title: v.snippet.title,
        channel: v.snippet.channelTitle,
        channelId: v.snippet.channelId,
        thumb: v.snippet.thumbnails?.medium?.url ?? v.snippet.thumbnails?.default?.url ?? '',
        published: v.snippet.publishedAt,
        durationSec: isoSeconds(v.contentDetails?.duration ?? ''),
        description: v.snippet.description.slice(0, 400),
      })
    pageToken = d.nextPageToken
  } while (pageToken && out.length < max)
  return out.slice(0, max)
}

/** Channels matching a search. */
export async function youtubeChannelSearch(q: string, interactive = false): Promise<YtChannel[]> {
  if (googleMock()) return q ? MOCK_CHANNELS : []
  const url = new URL('https://www.googleapis.com/youtube/v3/search')
  url.searchParams.set('part', 'snippet')
  url.searchParams.set('type', 'channel')
  url.searchParams.set('maxResults', '12')
  url.searchParams.set('q', q)
  const d = await gfetch<{ items?: { id: { channelId?: string }; snippet: { title: string; description: string; thumbnails?: Record<string, { url: string }> } }[] }>(SCOPES.youtube, url.toString(), interactive)
  return withStats(
    (d.items ?? []).filter((i) => i.id.channelId).map((i) => ({ id: i.id.channelId!, title: i.snippet.title, description: i.snippet.description, thumb: i.snippet.thumbnails?.default?.url ?? '' })),
    interactive,
  )
}

/** The channels the signed-in Google account subscribes to on YouTube (up to 500). */
export async function youtubeMySubscriptions(interactive = false): Promise<YtChannel[]> {
  if (googleMock()) return MOCK_CHANNELS
  const out: YtChannel[] = []
  let pageToken: string | undefined
  do {
    const url = new URL('https://www.googleapis.com/youtube/v3/subscriptions')
    url.searchParams.set('part', 'snippet')
    url.searchParams.set('mine', 'true')
    url.searchParams.set('maxResults', '50')
    url.searchParams.set('order', 'alphabetical')
    if (pageToken) url.searchParams.set('pageToken', pageToken)
    const d = await gfetch<{ items?: { snippet: { title: string; description: string; resourceId: { channelId: string }; thumbnails?: Record<string, { url: string }> } }[]; nextPageToken?: string }>(
      SCOPES.youtube,
      url.toString(),
      interactive,
    )
    for (const i of d.items ?? []) out.push({ id: i.snippet.resourceId.channelId, title: i.snippet.title, description: i.snippet.description, thumb: i.snippet.thumbnails?.default?.url ?? '' })
    pageToken = d.nextPageToken
  } while (pageToken && out.length < 500)
  return withStats(out, interactive)
}

// ---- Newsletter pictures --------------------------------------------------------------

const MOCK_ART =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="320"><rect width="600" height="320" fill="#6b7f99"/><circle cx="460" cy="90" r="50" fill="#e8d9a8"/><path d="M0 320 L180 150 L320 260 L430 190 L600 320Z" fill="#3d4b5e"/></svg>')

/** Images that are tracking pixels, spacers, social icons or logos rather than pictures. */
function smallOrTracking(img: HTMLImageElement, src: string): boolean {
  const w = Number(img.getAttribute('width') ?? '') || Number((img.getAttribute('style') ?? '').match(/width:\s*(\d+)px/)?.[1] ?? '')
  const h = Number(img.getAttribute('height') ?? '') || Number((img.getAttribute('style') ?? '').match(/height:\s*(\d+)px/)?.[1] ?? '')
  if ((w && w < 120) || (h && h < 60)) return true
  return /pixel|track|beacon|spacer|blank\.gif|1x1|open\.|\/o\.gif|logo|icon|avatar|badge|social|facebook|twitter|linkedin|instagram|youtube\.png|button|unsubscribe/i.test(src)
}

/** Article links: web pages, not unsubscribe, settings, social or "view in browser" links. */
function articleLinks(doc: Document): string[] {
  const out: string[] = []
  for (const a of Array.from(doc.querySelectorAll('a[href]'))) {
    const href = a.getAttribute('href') ?? ''
    const text = (a.textContent ?? '').trim()
    if (!/^https:\/\//.test(href)) continue
    if (/unsubscribe|preferences|manage|optout|opt-out|privacy|mailto:|view.?in.?browser|webversion|facebook\.com|twitter\.com|x\.com\/|linkedin\.com|instagram\.com|youtube\.com\/(@|c\/|channel)/i.test(href + ' ' + text)) continue
    if (text.length < 12) continue
    if (!out.includes(href)) out.push(href)
    if (out.length >= 3) break
  }
  return out
}

/**
 * The lead picture of a newsletter and its first article links, read from the
 * newest message of the thread. The email is read for this and not kept.
 */
export async function newsletterArt(threadId: string, account?: string, interactive = false): Promise<{ image: string; links: string[] }> {
  if (account === PRIMARY) account = undefined
  if (googleMock() && !isLiveOutlook(account)) return threadId.startsWith('mock-t1') ? { image: MOCK_ART, links: [] } : { image: '', links: ['https://example.com/story'] }
  if (isLiveOutlook(account)) {
    const html = (await ol.outlookReplyContext(threadId, account!)).messages.at(-1)?.html
    if (!html) return { image: '', links: [] }
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const img = Array.from(doc.querySelectorAll('img')).find((im) => /^https:\/\//.test(im.getAttribute('src') ?? '') && !smallOrTracking(im, im.getAttribute('src') ?? ''))
    return { image: img?.getAttribute('src') ?? '', links: articleLinks(doc) }
  }
  const t = await gfetch<{ messages: { id: string; payload: FullPart }[] }>(
    SCOPES.gmail,
    `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}?format=full`,
    interactive,
    undefined,
    account,
  )
  const last = t.messages?.at(-1)
  if (!last) return { image: '', links: [] }
  const { html } = partText(last.payload)
  if (!html) return { image: '', links: [] }
  const doc = new DOMParser().parseFromString(html, 'text/html')
  let image = ''
  for (const img of Array.from(doc.querySelectorAll('img'))) {
    const src = img.getAttribute('src') ?? ''
    if (!/^https:\/\//.test(src) || smallOrTracking(img, src)) continue
    image = src
    break
  }
  return { image, links: articleLinks(doc) }
}
