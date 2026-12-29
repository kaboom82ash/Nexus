import { useSyncExternalStore } from 'react'
import {
  fileServerToken,
  getClientId,
  isScopeAuthorized,
  kickGoogleKeepAlive,
  loadGis,
  setGoogleServerSource,
  type ServerTokenReply,
} from '../lib/gmail'
import { isNative } from '../lib/native'
import { SCOPES } from './google'
import { accessTokenWhenReady, currentAccessToken, getSupabaseConfig, onSupabaseSignedIn } from './sync'

/**
 * "Stay signed in" to Google through the planner's own server.
 *
 * Google's browser-only sign-in gives one-hour tokens and nothing to renew
 * them with, so the browser has to go back to Google every hour. Here the
 * browser signs in once with Google's code flow and hands the one-time code to
 * the `google-token` Supabase Edge Function, which keeps a refresh token
 * (encrypted, never readable from the browser) and from then on returns fresh
 * access tokens on request — no Google window at all.
 *
 * Only a marker of what the server holds is kept here: which scopes, and when.
 */

const MARK_KEY = 'nexus.google.server'
interface Mark {
  scopes: string
  at: string
}

function readMark(): Mark | null {
  try {
    const raw = localStorage.getItem(MARK_KEY)
    return raw ? (JSON.parse(raw) as Mark) : null
  } catch {
    return null
  }
}
let mark: Mark | null = readMark()
const listeners = new Set<() => void>()
function setMark(next: Mark | null) {
  mark = next
  try {
    if (next) localStorage.setItem(MARK_KEY, JSON.stringify(next))
    else localStorage.removeItem(MARK_KEY)
  } catch {
    /* ignore */
  }
  for (const l of listeners) l()
}

export function useServerSignIn(): Mark | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => mark,
  )
}

class ServerError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

async function call(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { url, key } = getSupabaseConfig()
  if (!url || !key) throw new ServerError('no-supabase', 'Set up Supabase sync first.', 0)
  const jwt = await accessTokenWhenReady()
  if (!jwt) throw new ServerError('signed-out', 'Sign in to the planner’s sync (above) first.', 401)
  let res: Response
  try {
    res = await fetch(`${url.replace(/\/$/, '')}/functions/v1/google-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`, apikey: key },
      body: JSON.stringify(body),
    })
  } catch {
    throw new ServerError('offline', 'Could not reach the server.', 0)
  }
  let data: Record<string, unknown> = {}
  try {
    data = (await res.json()) as Record<string, unknown>
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const code = String(data.error ?? res.status)
    throw new ServerError(code, explain(code, String(data.message ?? '')), res.status)
  }
  return data
}

function explain(code: string, detail: string): string {
  switch (code) {
    case 'not-configured':
      return 'The server is missing the Google client secret. Add GOOGLE_CLIENT_SECRET in Supabase → Edge Functions → Secrets.'
    case 'no-refresh-token':
      return 'Google did not hand over a long-lived key because it was granted before. Remove this app at myaccount.google.com → Security → Third-party access, then press “Keep me signed in” again.'
    case 'revoked':
      return 'Google withdrew the sign-in (access removed, password changed, or it expired). Press “Keep me signed in” again.'
    case 'invalid_client':
      return 'Google rejected the client secret. Check GOOGLE_CLIENT_SECRET matches the Client ID in Nexus settings.'
    case 'redirect_uri_mismatch':
      return 'Google rejected the sign-in. Make sure the OAuth client is a “Web application” and this site is in its Authorized JavaScript origins.'
    case '404':
      return 'The google-token function is not deployed on this Supabase project.'
    default:
      return detail || code
  }
}

function asReply(d: Record<string, unknown>): ServerTokenReply | null {
  if (typeof d.access_token !== 'string') return null
  return { access_token: d.access_token, expires_in: Number(d.expires_in) || 3600, scope: String(d.scope ?? '') }
}

/** Everything the planner uses, plus whatever else this device already holds. */
function wantedScopes(): string[] {
  const base = [SCOPES.gmail, SCOPES.calendarRead, SCOPES.calendarWrite, SCOPES.drive]
  const extra = [
    'https://www.googleapis.com/auth/gmail.modify',
    'https://www.googleapis.com/auth/gmail.send',
  ].filter((s) => isScopeAuthorized(s))
  return Array.from(new Set([...base, ...extra]))
}

/** One Google window, once: hand the code to the server, which keeps the key. */
export async function keepSignedIn(): Promise<void> {
  if (isNative) throw new Error('Set this up once on the Nexus website (Planner → Settings), then reopen the app. It works for every device on your account.')
  const clientId = getClientId()
  if (!clientId) throw new Error('Set the Google Client ID in Nexus ⚙ Global settings first.')
  if (!currentAccessToken()) throw new Error('Sign in to the planner’s sync (above) first — the key is kept with your account.')
  const google = await loadGis()
  const init = google.accounts.oauth2.initCodeClient
  if (!init) throw new Error('Google sign-in did not load. Reload and try again.')
  const code = await new Promise<string>((resolve, reject) => {
    const client = init({
      client_id: clientId,
      scope: wantedScopes().join(' '),
      ux_mode: 'popup',
      callback: (resp) => {
        if (resp.code) resolve(resp.code)
        else reject(new Error(resp.error_description || resp.error || 'Google sign-in was cancelled'))
      },
      error_callback: (err) => reject(new Error(err?.message || err?.type || 'Google sign-in was closed')),
    })
    client.requestCode()
  })
  const d = await call({ action: 'exchange', code, clientId })
  const reply = asReply(d)
  if (!reply) throw new Error('The server did not return a Google token.')
  setMark({ scopes: reply.scope, at: new Date().toISOString() })
  fileServerToken(reply)
  kickGoogleKeepAlive()
}

/** Forget the server key (and revoke it at Google). */
export async function stopServerSignIn(): Promise<void> {
  try {
    await call({ action: 'disconnect' })
  } finally {
    setMark(null)
  }
}

/** Ask the server what it holds (after sign-in, or from Settings). */
export async function refreshServerStatus(): Promise<{ connected: boolean; ready: boolean }> {
  const d = await call({ action: 'status' })
  const connected = !!d.connected
  if (connected) setMark({ scopes: String(d.scopes ?? ''), at: String(d.updatedAt ?? new Date().toISOString()) })
  else setMark(null)
  return { connected, ready: !!d.ready }
}

setGoogleServerSource({
  ready: () => !!mark && !!currentAccessToken(),
  scopes: () => mark?.scopes ?? '',
  refresh: async () => {
    try {
      return asReply(await call({ action: 'refresh' }))
    } catch (e) {
      // The server no longer holds a grant: stop routing through it, so the
      // browser-only path takes over and Settings offers to reconnect.
      if (e instanceof ServerError && ['not-connected', 'revoked'].includes(e.code)) setMark(null)
      return null
    }
  },
})

// Once sync signs in, learn whether this account already has a server key
// (e.g. set up on another device) and top up tokens straight away.
onSupabaseSignedIn(() => {
  refreshServerStatus()
    .then((s) => {
      if (s.connected) kickGoogleKeepAlive()
    })
    .catch(() => {
      /* function not deployed yet, or offline: browser-only path continues */
    })
})
