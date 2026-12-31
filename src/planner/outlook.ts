import { InteractionRequiredAuthError, type AccountInfo } from '@azure/msal-browser'
import { getMicrosoftClientId, getMsal } from './files'
import { InboxUnavailable, type MailDraft, type ReplyContext, type ThreadSummary } from './google'
import { accountOf, mailAccounts, putAccount, registerOutlook, setCanChange } from './mailAccounts'
import { isMockMode } from '../lib/gmail'

/**
 * Outlook.com (and Microsoft 365) inboxes, read through Microsoft Graph.
 *
 * Signed in with the same Microsoft app as OneDrive. The sign-in and its tokens
 * stay in this browser (MSAL's own storage), like the other Microsoft keys:
 * nothing about it goes to the planner's server, so an Outlook inbox is added
 * once per browser. Emails are read for display only and never stored; a
 * conversation (Graph's conversationId) plays the part of a Gmail thread.
 */

const GRAPH = 'https://graph.microsoft.com/v1.0'
const READ = ['Mail.Read']
const CHANGE = ['Mail.ReadWrite', 'Mail.Send']
const SELECT = 'id,conversationId,subject,from,toRecipients,ccRecipients,bodyPreview,receivedDateTime,isRead,isDraft,flag,hasAttachments,webLink,inferenceClassification,parentFolderId'

// ---- sign-in --------------------------------------------------------------------

async function msalAccount(email: string): Promise<AccountInfo | null> {
  const m = await getMsal()
  return m.getAllAccounts().find((a) => a.username.toLowerCase() === email.toLowerCase()) ?? null
}

async function token(email: string, change: boolean, interactive: boolean): Promise<string> {
  const scopes = change ? CHANGE : READ
  const m = await getMsal()
  const account = await msalAccount(email)
  if (!account) {
    if (!interactive) throw new InboxUnavailable(email, 'This Outlook inbox is not signed in in this browser. Add it again in Settings.')
    const r = await m.acquireTokenPopup({ scopes, loginHint: email, prompt: 'select_account' })
    return r.accessToken
  }
  try {
    return (await m.acquireTokenSilent({ scopes, account })).accessToken
  } catch (e) {
    if (interactive || e instanceof InteractionRequiredAuthError) {
      try {
        return (await m.acquireTokenPopup({ scopes, account, loginHint: email })).accessToken
      } catch (e2) {
        throw new InboxUnavailable(email, e2 instanceof Error ? e2.message : String(e2))
      }
    }
    throw new InboxUnavailable(email, 'Microsoft asks you to sign in to this Outlook inbox again.')
  }
}

async function graph<T>(email: string, path: string, opts: { change?: boolean; interactive?: boolean; init?: RequestInit } = {}): Promise<T> {
  const t = await token(email, !!opts.change, !!opts.interactive || !!opts.change)
  const url = path.startsWith('https://') ? path : `${GRAPH}${path}`
  const res = await fetch(url, { ...opts.init, headers: { ...(opts.init?.headers ?? {}), Authorization: `Bearer ${t}`, ...(opts.init?.body ? { 'Content-Type': 'application/json' } : {}) } })
  if (res.status === 401) throw new InboxUnavailable(email, 'Microsoft refused this inbox’s key. Add the Outlook inbox again in Settings.')
  if (!res.ok) {
    let msg = `Outlook error (${res.status})`
    try {
      const j = await res.json()
      msg = j?.error?.message ?? msg
    } catch {
      /* not JSON */
    }
    throw new Error(msg)
  }
  if (res.status === 202 || res.status === 204) return undefined as T
  return (await res.json()) as T
}

/** One Microsoft window: pick the Outlook.com account and allow reading mail. Returns its address. */
export async function addOutlookAccount(): Promise<string> {
  if (!getMicrosoftClientId()) {
    if (isMockMode()) {
      const n = mailAccounts().filter((a) => a.provider === 'outlook').length + 1
      const email = `sample${n}@outlook.com`
      putAccount({ email, label: `Outlook ${n}`, provider: 'outlook', sample: true })
      return email
    }
    throw new Error('Add the Microsoft app Client ID in Settings first (the same one OneDrive uses). Its app registration must allow personal Microsoft accounts and list this site as a single-page app redirect.')
  }
  const m = await getMsal()
  const r = await m.loginPopup({ scopes: ['User.Read', ...READ], prompt: 'select_account' })
  const email = (r.account?.username ?? '').toLowerCase()
  if (!email) throw new Error('Microsoft did not say which account was picked.')
  putAccount({ email, label: accountOf(email)?.label ?? email.split('@')[0], provider: 'outlook' })
  return email
}

async function signOut(email: string) {
  if (accountOf(email)?.sample || !getMicrosoftClientId()) return
  const m = await getMsal()
  const account = await msalAccount(email)
  if (account) await m.clearCache({ account })
}

async function allow(email: string) {
  if (accountOf(email)?.sample) return setCanChange(email, true)
  await token(email, true, true)
  setCanChange(email, true)
}
registerOutlook({ signOut, allow })

// ---- search ---------------------------------------------------------------------

interface GMessage {
  id: string
  conversationId: string
  subject?: string
  from?: { emailAddress?: { name?: string; address?: string } }
  toRecipients?: { emailAddress?: { name?: string; address?: string } }[]
  ccRecipients?: { emailAddress?: { name?: string; address?: string } }[]
  bodyPreview?: string
  receivedDateTime: string
  isRead?: boolean
  isDraft?: boolean
  flag?: { flagStatus?: string }
  hasAttachments?: boolean
  webLink?: string
  inferenceClassification?: string
  body?: { contentType?: string; content?: string }
  uniqueBody?: { contentType?: string; content?: string }
}

export interface GraphQuery {
  folder: 'inbox' | 'sentitems' | null
  filters: string[]
  /** KQL for $search, or '' */
  search: string
  /** Checks a found message against what $search can't filter on. */
  keep: (m: GMessage) => boolean
}

/** Query string with spaces as %20 (Graph reads OData filters that way; a real + is already %2B). */
const q = (p: URLSearchParams) => p.toString().replace(/\+/g, '%20')
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')

/**
 * Turn the planner's Gmail-style search into Graph terms: in:inbox, is:unread,
 * is:starred, has:attachment, newer_than / older_than / after / before,
 * category: (Focused vs Other) become filters; from:, to:, subject: and words
 * become a KQL search ({a b} means a OR b, as in Gmail). Gmail labels and
 * negated words have no Outlook match and are skipped.
 */
export function toGraphQuery(q: string): GraphQuery {
  let folder: GraphQuery['folder'] = null
  const conds: { f: string; t: (m: GMessage) => boolean }[] = []
  const kql: string[] = []
  const word = (w: string) => (/^[\w.@+-]+$/.test(w) ? w : `"${w.replace(/"/g, '')}"`)
  const term = (raw: string): string | null => {
    const t = raw.trim()
    if (!t || t.startsWith('-')) return null
    const m = t.match(/^([a-z_]+):(.+)$/i)
    if (!m) return word(t.replace(/^"|"$/g, ''))
    const [, k, v0] = m
    const v = v0.replace(/^"|"$/g, '')
    const key = k.toLowerCase()
    if (key === 'in') {
      if (v === 'inbox') folder = 'inbox'
      else if (v === 'sent') folder = 'sentitems'
      return null
    }
    if (key === 'is') {
      if (v === 'unread') conds.push({ f: 'isRead eq false', t: (x) => !x.isRead })
      else if (v === 'read') conds.push({ f: 'isRead eq true', t: (x) => !!x.isRead })
      else if (v === 'starred' || v === 'important') conds.push({ f: "flag/flagStatus eq 'flagged'", t: (x) => x.flag?.flagStatus === 'flagged' })
      return null
    }
    if (key === 'has' && v === 'attachment') {
      conds.push({ f: 'hasAttachments eq true', t: (x) => !!x.hasAttachments })
      return null
    }
    const days = (s: string) => Number(s.replace(/d$/, '')) * 86_400_000
    const when = (s: string) => (/^\d{9,}$/.test(s) ? Number(s) * 1000 : Date.parse(s.replace(/\//g, '-')))
    if (key === 'newer_than' || key === 'after') {
      const at = key === 'newer_than' ? Date.now() - days(v) : when(v)
      if (Number.isFinite(at)) conds.push({ f: `receivedDateTime ge ${iso(at)}`, t: (x) => Date.parse(x.receivedDateTime) >= at })
      return null
    }
    if (key === 'older_than' || key === 'before') {
      const at = key === 'older_than' ? Date.now() - days(v) : when(v)
      if (Number.isFinite(at)) conds.push({ f: `receivedDateTime lt ${iso(at)}`, t: (x) => Date.parse(x.receivedDateTime) < at })
      return null
    }
    if (key === 'category') {
      const focused = v === 'primary' || v === 'personal'
      conds.push({ f: `inferenceClassification eq '${focused ? 'focused' : 'other'}'`, t: (x) => (x.inferenceClassification === 'focused') === focused })
      return null
    }
    if (key === 'from' || key === 'to' || key === 'cc' || key === 'subject') return `${key}:${word(v)}`
    return null // label:, list:, etc.
  }
  // {a b} groups (Gmail's OR) first, then the rest word by word.
  const rest = q.replace(/\{([^}]*)\}/g, (_, inner: string) => {
    const parts = inner.split(/\s+/).map(term).filter((x): x is string => !!x)
    if (parts.length) kql.push(parts.length > 1 ? `(${parts.join(' OR ')})` : parts[0])
    return ' '
  })
  for (const raw of rest.replace(/[()]/g, ' ').match(/"[^"]*"|\S+/g) ?? []) {
    if (/^or$/i.test(raw)) continue
    const k = term(raw)
    if (k) kql.push(k)
  }
  return { folder, filters: conds.map((c) => c.f), search: kql.join(' '), keep: (m) => conds.every((c) => c.t(m)) && !m.isDraft }
}

/** The Graph request for one page of a search. */
export function graphListPath(gq: GraphQuery, top: number): string {
  const base = gq.folder ? `/me/mailFolders/${gq.folder}/messages` : '/me/messages'
  const p = new URLSearchParams({ $top: String(top), $select: SELECT })
  if (gq.search) p.set('$search', `"${gq.search.replace(/"/g, '\\"')}"`)
  else {
    // With $orderby, Graph wants the sorted field filtered first.
    p.set('$filter', ['receivedDateTime ge 1900-01-01T00:00:00Z', ...gq.filters, 'isDraft eq false'].join(' and '))
    p.set('$orderby', 'receivedDateTime desc')
  }
  return `${base}?${q(p)}`
}

const addr = (a?: { emailAddress?: { name?: string; address?: string } }) => ({ name: a?.emailAddress?.name || a?.emailAddress?.address || '', email: a?.emailAddress?.address || '' })

/** Messages of one conversation (newest last) as a thread summary. */
export function toThread(msgs: GMessage[], account: string, inInbox = false): ThreadSummary {
  const sorted = [...msgs].sort((a, b) => a.receivedDateTime.localeCompare(b.receivedDateTime))
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const people = new Map<string, { name: string; email: string }>()
  for (const m of sorted) for (const a of [m.from, ...(m.toRecipients ?? []), ...(m.ccRecipients ?? [])]) if (a?.emailAddress?.address) people.set(a.emailAddress.address.toLowerCase(), addr(a))
  const from = addr(last.from)
  const labels = new Set<string>()
  if (inInbox) labels.add('INBOX')
  if (sorted.some((m) => !m.isRead)) labels.add('UNREAD')
  if (sorted.some((m) => m.flag?.flagStatus === 'flagged')) labels.add('STARRED')
  labels.add(last.inferenceClassification === 'other' ? 'CATEGORY_UPDATES' : 'CATEGORY_PERSONAL')
  return {
    id: last.conversationId,
    subject: first.subject || '(no subject)',
    from: from.name,
    fromEmail: from.email,
    participants: [...people.values()],
    snippet: last.bodyPreview ?? '',
    date: new Date(last.receivedDateTime).toISOString(),
    url: last.webLink || 'https://outlook.live.com/mail/',
    attachments: sorted.some((m) => m.hasAttachments) ? [{ name: 'Attachment', mimeType: '' }] : [],
    labelIds: [...labels],
    messageCount: sorted.length,
    account,
  }
}

function groupThreads(msgs: GMessage[], account: string, inInbox: boolean): ThreadSummary[] {
  const by = new Map<string, GMessage[]>()
  for (const m of msgs) by.set(m.conversationId, [...(by.get(m.conversationId) ?? []), m])
  return [...by.values()].map((g) => toThread(g, account, inInbox)).sort((a, b) => b.date.localeCompare(a.date))
}

/** One page of an Outlook search, shaped like a Gmail page. The page token is Graph's next link. */
export async function outlookSearchPage(query: string, pageSize: number, pageToken: string | undefined, account: string, interactive = false): Promise<{ threads: ThreadSummary[]; next: string | null; estimate: number }> {
  const gq = toGraphQuery(query)
  const r = await graph<{ value: GMessage[]; '@odata.nextLink'?: string }>(account, pageToken || graphListPath(gq, Math.max(pageSize, 10)), { interactive })
  const threads = groupThreads(r.value.filter(gq.keep), account, gq.folder === 'inbox')
  const next = r['@odata.nextLink'] ?? null
  return { threads, next, estimate: threads.length + (next ? pageSize : 0) }
}

const convFilter = (id: string) => `/me/messages?$filter=${encodeURIComponent(`conversationId eq '${id.replace(/'/g, "''")}'`)}&$top=50`

async function conversation(id: string, account: string, interactive: boolean, extra = ''): Promise<GMessage[]> {
  const r = await graph<{ value: GMessage[] }>(account, `${convFilter(id)}&$select=${SELECT}${extra}`, { interactive })
  return r.value.sort((a, b) => a.receivedDateTime.localeCompare(b.receivedDateTime))
}

export async function outlookThread(id: string, account: string, interactive = false): Promise<ThreadSummary> {
  const msgs = await conversation(id, account, interactive)
  if (!msgs.length) throw new Error('That Outlook conversation is gone.')
  return toThread(msgs, account)
}

const htmlToText = (h: string) => new DOMParser().parseFromString(h.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n'), 'text/html').body.textContent ?? ''
const bodyText = (b?: { contentType?: string; content?: string }) => (!b?.content ? '' : b.contentType === 'html' ? htmlToText(b.content) : b.content)

/** A conversation's messages as text (and HTML for display), to read or answer. Nothing is kept. */
export async function outlookReplyContext(id: string, account: string): Promise<ReplyContext> {
  const msgs = (await conversation(id, account, true, ',body,uniqueBody')).filter((m) => !m.isDraft)
  if (!msgs.length) throw new Error('That Outlook conversation is gone.')
  const me = account.toLowerCase()
  const lastIn = [...msgs].reverse().find((m) => (m.from?.emailAddress?.address ?? '').toLowerCase() !== me) ?? msgs[msgs.length - 1]
  const fmt = (a?: GMessage['from']) => (a?.emailAddress?.name ? `${a.emailAddress.name} <${a.emailAddress.address}>` : a?.emailAddress?.address ?? '')
  return {
    threadId: id,
    account,
    subject: msgs[0].subject || '(no subject)',
    to: fmt(lastIn.from),
    // For Outlook this holds the Graph id of the message a reply answers.
    inReplyTo: lastIn.id,
    references: '',
    messages: msgs.slice(-6).map((m) => ({
      from: fmt(m.from),
      date: new Date(m.receivedDateTime).toISOString(),
      text: (bodyText(m.uniqueBody) || bodyText(m.body)).trim().slice(0, 6000),
      html: m.body?.contentType === 'html' ? m.body.content : undefined,
    })),
  }
}

/** Save a reply as a draft in Outlook, in the conversation. */
export async function outlookReplyDraft(ctx: ReplyContext, body: string): Promise<{ id: string; messageId: string; subject: string }> {
  const r = await graph<{ id: string; subject?: string }>(ctx.account!, `/me/messages/${encodeURIComponent(ctx.inReplyTo)}/createReply`, { change: true, init: { method: 'POST', body: JSON.stringify({ comment: body }) } })
  return { id: r.id, messageId: r.id, subject: r.subject ?? `Re: ${ctx.subject}` }
}

async function eachMessage(id: string, account: string, fn: (m: GMessage) => Promise<unknown>) {
  const msgs = await conversation(id, account, true)
  for (const m of msgs) await fn(m)
}

export const outlookMarkRead = (id: string, account: string) =>
  eachMessage(id, account, (m) => (m.isRead ? Promise.resolve() : graph(account, `/me/messages/${encodeURIComponent(m.id)}`, { change: true, init: { method: 'PATCH', body: JSON.stringify({ isRead: true }) } })))

/** Move the conversation's messages to Archive (archive) or Deleted Items (trash). Sent copies stay put. */
export const outlookMove = (id: string, account: string, to: 'archive' | 'deleteditems') =>
  eachMessage(id, account, (m) =>
    (m.from?.emailAddress?.address ?? '').toLowerCase() === account.toLowerCase() && to === 'archive'
      ? Promise.resolve()
      : graph(account, `/me/messages/${encodeURIComponent(m.id)}/move`, { change: true, init: { method: 'POST', body: JSON.stringify({ destinationId: to }) } }),
  )

/** Unread conversations in the Outlook inbox from the last few hours (up to 500 messages counted). */
export async function outlookUnread(account: string, hours: number, interactive = false): Promise<number> {
  const since = iso(Date.now() - hours * 3600_000)
  const p = new URLSearchParams({ $top: '500', $select: 'conversationId', $filter: `receivedDateTime ge ${since} and isRead eq false` })
  const r = await graph<{ value: { conversationId: string }[] }>(account, `/me/mailFolders/inbox/messages?${q(p)}`, { interactive })
  return new Set(r.value.map((m) => m.conversationId)).size
}

export async function outlookDrafts(account: string, max: number, interactive = false): Promise<MailDraft[]> {
  const p = new URLSearchParams({ $top: String(max), $select: 'id,conversationId,subject,toRecipients,bodyPreview,lastModifiedDateTime', $orderby: 'lastModifiedDateTime desc' })
  const r = await graph<{ value: (GMessage & { lastModifiedDateTime?: string })[] }>(account, `/me/mailFolders/drafts/messages?${q(p)}`, { interactive })
  return r.value.map((d) => ({
    id: d.id,
    messageId: d.id,
    threadId: d.conversationId,
    subject: d.subject || '(no subject)',
    to: (d.toRecipients ?? []).map((a) => addr(a).email).join(', '),
    snippet: d.bodyPreview ?? '',
    date: d.lastModifiedDateTime ?? new Date().toISOString(),
    account,
  }))
}

export async function outlookSendDraft(id: string, account: string): Promise<{ id: string; threadId: string }> {
  const d = await graph<{ conversationId: string }>(account, `/me/messages/${encodeURIComponent(id)}?$select=conversationId`, { change: true })
  await graph(account, `/me/messages/${encodeURIComponent(id)}/send`, { change: true, init: { method: 'POST' } })
  return { id, threadId: d.conversationId }
}

/** Where an Outlook draft opens. */
export const outlookDraftUrl = (id: string) => `https://outlook.live.com/mail/0/drafts/id/${encodeURIComponent(id)}`
