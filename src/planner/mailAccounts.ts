import { useSyncExternalStore } from 'react'
import { getClientId, isMockMode, loadGis } from '../lib/gmail'
import { isNative } from '../lib/native'
import { store } from './store'
import { accessTokenWhenReady, currentAccessToken, getSupabaseConfig, onSupabaseSignedIn } from './sync'

/**
 * Extra Gmail inboxes beyond the main Google sign-in.
 *
 * Each one is signed in once with Google's code flow; the google-token Edge
 * Function keeps its refresh token encrypted (one row per inbox) and hands out
 * one-hour, read-only Gmail tokens on request. Here only the list of inbox
 * addresses, a nickname and a colour are kept, plus tokens in memory.
 * Projects choose which inboxes their email comes from (Project.mailAccounts).
 */

export const PRIMARY = 'primary'
const GMAIL_READ = 'https://www.googleapis.com/auth/gmail.readonly'
export const GMAIL_MODIFY = 'https://www.googleapis.com/auth/gmail.modify'
const LIST_KEY = 'nexus.planner.mailAccounts.v1'
const COLORS = ['#22d3ee', '#f472b6', '#a3e635', '#fb923c', '#a78bfa', '#facc15']

export interface MailAccount {
  email: string
  /** Short name shown on emails ("Work", "Side gig"). */
  label: string
  color: string
  /** Allowed to change mail too (mark read), not only read it. */
  canChange?: boolean
  /** Where the inbox lives. Unset: Gmail. */
  provider?: 'gmail' | 'outlook'
  /** A sample inbox made without a Microsoft app (no real mail). */
  sample?: boolean
}

export type MailProvider = 'gmail' | 'outlook'
/** Which service an inbox is on: the main inbox is the Google sign-in. */
export const providerOf = (id: string | undefined): MailProvider => (!id || id === PRIMARY ? 'gmail' : accountOf(id)?.provider ?? 'gmail')
/** An Outlook.com inbox read through Microsoft Graph (not a sample one). */
export const isLiveOutlook = (id: string | undefined) => !!id && id !== PRIMARY && accountOf(id)?.provider === 'outlook' && !accountOf(id)?.sample
/** Add an inbox that another module signed in (Outlook). */
export function putAccount(a: Omit<MailAccount, 'color'> & { color?: string }) {
  const color = a.color ?? COLORS[accounts.length % COLORS.length]
  set(accounts.some((x) => x.email === a.email) ? accounts.map((x) => (x.email === a.email ? { ...x, ...a, color: x.color } : x)) : [...accounts, { ...a, color }])
}
export function setCanChange(email: string, on: boolean) {
  set(accounts.map((a) => (a.email === email ? { ...a, canChange: on } : a)))
}

function read(): MailAccount[] {
  try {
    const v = JSON.parse(localStorage.getItem(LIST_KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}
let accounts: MailAccount[] = read()
const listeners = new Set<() => void>()
function set(next: MailAccount[]) {
  accounts = next
  try {
    localStorage.setItem(LIST_KEY, JSON.stringify(next))
  } catch {
    /* ignore */
  }
  for (const l of listeners) l()
}

export const mailAccounts = () => accounts
export function useMailAccounts(): MailAccount[] {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => accounts,
  )
}
export const accountOf = (email: string) => accounts.find((a) => a.email === email)
export function accountLabel(id: string | undefined): string {
  if (!id || id === PRIMARY) return 'Main'
  const a = accountOf(id)
  return a?.label || id.split('@')[0]
}
export const accountColor = (id: string | undefined) => (!id || id === PRIMARY ? '#8b5cf6' : accountOf(id)?.color ?? '#94a3b8')

export function renameAccount(email: string, label: string) {
  set(accounts.map((a) => (a.email === email ? { ...a, label } : a)))
}

/**
 * The inboxes a project reads: only the ones assigned to it. The main inbox is
 * like any other and must be assigned too; none assigned means no email.
 * Unknown inboxes are skipped.
 */
export function inboxesFor(projectId: string | null | undefined): string[] {
  const pr = projectId ? store.get('projects', projectId) : undefined
  return (pr?.mailAccounts ?? []).filter((x) => x === PRIMARY || accounts.some((a) => a.email === x))
}
/** Every inbox: for the Email page and global searches. */
export const allInboxes = () => [PRIMARY, ...accounts.map((a) => a.email)]

export function linkProject(projectId: string, inbox: string, on: boolean) {
  const pr = store.get('projects', projectId)
  if (!pr) return
  let cur = [...(pr.mailAccounts ?? [])]
  cur = on ? [...new Set([...cur, inbox])] : cur.filter((x) => x !== inbox)
  store.patch('projects', projectId, { mailAccounts: cur.length ? cur : null }, on ? 'Linked an inbox' : 'Unlinked an inbox')
}

// ---- server ------------------------------------------------------------------

class AcctError extends Error {
  constructor(public code: string, message: string) {
    super(message)
  }
}

async function call(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { url, key } = getSupabaseConfig()
  if (!url || !key) throw new AcctError('no-supabase', 'Extra inboxes are kept signed in by the planner’s server: set up Supabase sync first.')
  const jwt = await accessTokenWhenReady()
  if (!jwt) throw new AcctError('signed-out', 'Sign in to the planner’s sync first: extra inboxes are kept with your account.')
  let res: Response
  try {
    res = await fetch(`${url.replace(/\/$/, '')}/functions/v1/google-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`, apikey: key },
      body: JSON.stringify(body),
    })
  } catch {
    throw new AcctError('offline', 'Could not reach the server.')
  }
  let data: Record<string, unknown> = {}
  try {
    data = (await res.json()) as Record<string, unknown>
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const code = String(data.error ?? res.status)
    const msg: Record<string, string> = {
      'not-configured': 'The server is missing GOOGLE_CLIENT_SECRET (Supabase → Edge Functions → Secrets).',
      'no-refresh-token': 'Google didn’t hand over a long-lived key because this inbox was allowed before. Remove Nexus at myaccount.google.com → Security → Third-party access for that account, then add it again.',
      'no-gmail': String(data.message ?? 'That account has no Gmail inbox.'),
      revoked: 'Google withdrew access to this inbox. Add it again.',
      'not-connected': 'This inbox is no longer connected. Add it again.',
    }
    throw new AcctError(code, msg[code] ?? String(data.message ?? code))
  }
  return data
}

const tokens = new Map<string, { token: string; until: number }>()
const inflight = new Map<string, Promise<string>>()

/** A read-only Gmail token for an extra inbox. Throws AcctError when it isn't connected. */
export function accountToken(email: string): Promise<string> {
  const t = tokens.get(email)
  if (t && t.until > Date.now() + 60_000) return Promise.resolve(t.token)
  let p = inflight.get(email)
  if (!p) {
    p = call({ action: 'acct-refresh', email })
      .then((d) => {
        const token = String(d.access_token ?? '')
        tokens.set(email, { token, until: Date.now() + (Number(d.expires_in) || 3600) * 1000 })
        return token
      })
      .finally(() => inflight.delete(email))
    inflight.set(email, p)
  }
  return p
}
export const dropAccountToken = (email: string) => tokens.delete(email)

/** One Google window: pick the account, allow read-only Gmail. Returns the inbox address. */
export async function addAccount(): Promise<string> {
  if (isMockMode()) {
    const email = `sample${accounts.length + 1}@example.com`
    set([...accounts, { email, label: `Inbox ${accounts.length + 2}`, color: COLORS[accounts.length % COLORS.length] }])
    return email
  }
  const { email } = await signInInbox(GMAIL_READ)
  if (!accounts.some((a) => a.email === email)) set([...accounts, { email, label: email.split('@')[0], color: COLORS[accounts.length % COLORS.length] }])
  return email
}

/** One Google window for an inbox: returns its address and keeps its token. */
async function signInInbox(scope: string, hint?: string): Promise<{ email: string; scope: string }> {
  if (isNative) throw new Error('Add inboxes once on the Nexus website (Settings), then reopen the app: they work on every device on your account.')
  const clientId = getClientId()
  if (!clientId) throw new Error('Set the Google Client ID in Settings first.')
  if (!currentAccessToken()) throw new Error('Sign in to the planner’s sync first: extra inboxes are kept with your account.')
  const google = await loadGis()
  const init = google.accounts.oauth2.initCodeClient
  if (!init) throw new Error('Google sign-in did not load. Reload and try again.')
  const code = await new Promise<string>((resolve, reject) => {
    init({
      client_id: clientId,
      scope,
      ux_mode: 'popup',
      ...(hint ? { login_hint: hint } : {}),
      // Always show the account chooser, and ask consent so Google issues a long-lived key.
      prompt: 'select_account consent',
      callback: (r) => (r.code ? resolve(r.code) : reject(new Error(r.error_description || r.error || 'Google sign-in was cancelled'))),
      error_callback: (e) => reject(new Error(e?.message || e?.type || 'Google sign-in was closed')),
    } as Parameters<typeof init>[0]).requestCode()
  })
  const d = await call({ action: 'acct-exchange', code, clientId })
  const email = String(d.email)
  tokens.set(email, { token: String(d.access_token), until: Date.now() + (Number(d.expires_in) || 3600) * 1000 })
  return { email, scope: String(d.scope ?? '') }
}

/** Set by the Outlook module: signs an Outlook inbox out of this browser. */
let outlookSignOutHook: ((email: string) => Promise<void>) | null = null
let outlookAllowHook: ((email: string) => Promise<void>) | null = null
export function registerOutlook(h: { signOut: (email: string) => Promise<void>; allow: (email: string) => Promise<void> }) {
  outlookSignOutHook = h.signOut
  outlookAllowHook = h.allow
}

/** Whether an inbox may change mail (mark read). The main sign-in asks Google when needed. */
export function canChange(email: string | undefined): boolean {
  if (!email || email === PRIMARY) return true
  return !!accounts.find((a) => a.email === email)?.canChange
}

/** One Google window to let an extra inbox change mail too (mark read). */
export async function allowChanges(email: string): Promise<void> {
  if (isLiveOutlook(email) && outlookAllowHook) return outlookAllowHook(email)
  if (isMockMode() || accountOf(email)?.sample) {
    set(accounts.map((a) => (a.email === email ? { ...a, canChange: true } : a)))
    return
  }
  const r = await signInInbox(`${GMAIL_READ} ${GMAIL_MODIFY}`, email)
  if (r.email !== email) throw new Error(`That was ${r.email}. Pick ${email} in the Google window.`)
  if (!r.scope.includes(GMAIL_MODIFY)) throw new Error('Google did not allow changes. Tick the Gmail box in the Google window and try again.')
  set(accounts.map((a) => (a.email === email ? { ...a, canChange: true } : a)))
}

export async function removeAccount(email: string): Promise<void> {
  const outlook = accountOf(email)?.provider === 'outlook'
  if (outlook) await outlookSignOutHook?.(email)
  else if (!isMockMode()) await call({ action: 'acct-remove', email })
  tokens.delete(email)
  set(accounts.filter((a) => a.email !== email))
  // Drop it from projects that read it.
  store.transact('Removed an inbox', () => {
    for (const pr of store.list('projects')) {
      if (pr.mailAccounts?.includes(email)) {
        const rest = pr.mailAccounts.filter((x) => x !== email)
        store.patch('projects', pr.id, { mailAccounts: rest.length && !(rest.length === 1 && rest[0] === PRIMARY) ? rest : null })
      }
    }
  })
}

/** Learn the inboxes this account holds (e.g. added on another device). */
export async function refreshAccounts(): Promise<void> {
  if (isMockMode()) return
  const d = await call({ action: 'acct-list' })
  const list = (d.accounts as { email: string; scopes?: string }[] | undefined) ?? []
  const keep = list.map((r, i) => ({
    ...(accounts.find((a) => a.email === r.email) ?? { email: r.email, label: r.email.split('@')[0], color: COLORS[(accounts.length + i) % COLORS.length] }),
    canChange: (r.scopes ?? '').includes(GMAIL_MODIFY),
  }))
  // Outlook inboxes are signed in in this browser, not on the server: keep them.
  set([...keep, ...accounts.filter((a) => a.provider === 'outlook')])
}

onSupabaseSignedIn(() => {
  refreshAccounts().catch(() => {
    /* function not reachable: keep the cached list */
  })
})

/**
 * Splits items by the inbox they came from: main first, then extra inboxes in
 * the order they were added. One group when everything is from one inbox.
 */
export function groupByInbox<T>(items: T[], inboxOf: (t: T) => string | undefined): { account: string; items: T[] }[] {
  const order = [PRIMARY, ...accounts.map((a) => a.email)]
  const map = new Map<string, T[]>()
  for (const it of items) {
    const a = inboxOf(it) || PRIMARY
    if (!map.has(a)) map.set(a, [])
    map.get(a)!.push(it)
  }
  const rank = (a: string) => (order.indexOf(a) < 0 ? 999 : order.indexOf(a))
  return [...map.entries()].sort((x, y) => rank(x[0]) - rank(y[0])).map(([account, items]) => ({ account, items }))
}
