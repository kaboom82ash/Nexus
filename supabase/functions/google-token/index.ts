// google-token: keeps the planner signed in to Google without popups.
//
// The browser signs in once with Google's authorization-code flow and sends
// the one-time code here. This function swaps it for a refresh token, keeps
// that token encrypted in public.google_grants (unreadable from the browser),
// and from then on hands out fresh one-hour access tokens on request.
//
// Needs one secret, set in Supabase → Edge Functions → Secrets:
//   GOOGLE_CLIENT_SECRET  the client secret of the same OAuth client the app uses
// Optional: GOOGLE_CLIENT_ID to pin the client instead of taking it from the app.
import { createClient } from 'npm:@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  })
}

// Read on every request, not once at start-up: a warm function started before
// the secret was saved would otherwise keep reporting it missing.
const env = (k: string) => (Deno.env.get(k) ?? '').trim()
const SUPABASE_URL = env('SUPABASE_URL')
const SERVICE_KEY = env('SUPABASE_SERVICE_ROLE_KEY')

// ---- encryption at rest (AES-GCM, key derived from a server-only secret) ----
async function aesKey(): Promise<CryptoKey> {
  const material = env('GOOGLE_TOKEN_KEY') || SERVICE_KEY + '|' + env('GOOGLE_CLIENT_SECRET')
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material))
  return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
async function seal(text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(), new TextEncoder().encode(text)),
  )
  return b64(iv) + '.' + b64(ct)
}
async function unseal(sealed: string): Promise<string> {
  const [iv, ct] = sealed.split('.')
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await aesKey(), unb64(ct))
  return new TextDecoder().decode(pt)
}

interface GoogleTokenReply {
  access_token?: string
  expires_in?: number
  refresh_token?: string
  scope?: string
  error?: string
  error_description?: string
}

async function googleToken(params: Record<string, string>): Promise<GoogleTokenReply> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  })
  return (await res.json()) as GoogleTokenReply
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  // Who is asking: the planner user's own Supabase session.
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: who, error: whoErr } = await admin.auth.getUser(jwt)
  if (whoErr || !who?.user) return json({ error: 'signed-out' }, 401)
  const userId = who.user.id

  let body: { action?: string; code?: string; clientId?: string; email?: string } = {}
  try {
    body = await req.json()
  } catch {
    /* empty body */
  }
  const action = body.action ?? 'refresh'
  const CLIENT_SECRET = env('GOOGLE_CLIENT_SECRET')
  const PINNED_CLIENT_ID = env('GOOGLE_CLIENT_ID')

  if (action === 'status') {
    const { data } = await admin.from('google_grants').select('scopes, updated_at').eq('user_id', userId).maybeSingle()
    return json({ connected: !!data, scopes: data?.scopes ?? '', updatedAt: data?.updated_at ?? null, ready: !!CLIENT_SECRET })
  }

  if (action === 'disconnect') {
    const { data } = await admin.from('google_grants').select('refresh_token_enc').eq('user_id', userId).maybeSingle()
    if (data) {
      try {
        const rt = await unseal(data.refresh_token_enc)
        await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(rt), { method: 'POST' })
      } catch {
        /* already revoked or unreadable — deleting is enough */
      }
      await admin.from('google_grants').delete().eq('user_id', userId)
    }
    return json({ connected: false })
  }

  // ---- extra Gmail inboxes (google_accounts) ----
  if (action === 'acct-list') {
    const { data } = await admin.from('google_accounts').select('email, scopes, updated_at').eq('user_id', userId).order('email')
    return json({ accounts: (data ?? []).map((r) => ({ email: r.email, scopes: r.scopes ?? '', updatedAt: r.updated_at })), ready: !!CLIENT_SECRET })
  }

  if (action === 'acct-remove') {
    const email = (body.email ?? '').trim().toLowerCase()
    const { data } = await admin.from('google_accounts').select('refresh_token_enc').eq('user_id', userId).eq('email', email).maybeSingle()
    if (data) {
      try {
        const rt = await unseal(data.refresh_token_enc)
        await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(rt), { method: 'POST' })
      } catch {
        /* already revoked */
      }
      await admin.from('google_accounts').delete().eq('user_id', userId).eq('email', email)
    }
    return json({ removed: true })
  }

  if (!CLIENT_SECRET) {
    return json({ error: 'not-configured', message: 'Add GOOGLE_CLIENT_SECRET in Supabase → Edge Functions → Secrets.' }, 503)
  }

  if (action === 'exchange') {
    const clientId = PINNED_CLIENT_ID || (body.clientId ?? '').trim()
    if (!body.code || !clientId) return json({ error: 'bad-request' }, 400)
    const t = await googleToken({
      code: body.code,
      client_id: clientId,
      client_secret: CLIENT_SECRET,
      redirect_uri: 'postmessage',
      grant_type: 'authorization_code',
    })
    if (!t.access_token) return json({ error: t.error ?? 'exchange-failed', message: t.error_description ?? '' }, 400)
    if (t.refresh_token) {
      await admin.from('google_grants').upsert({
        user_id: userId,
        client_id: clientId,
        refresh_token_enc: await seal(t.refresh_token),
        scopes: t.scope ?? '',
        updated_at: new Date().toISOString(),
      })
    } else {
      // Google only issues a refresh token when consent is given; keep any
      // earlier one and just refresh its scope list.
      const { data } = await admin.from('google_grants').select('user_id').eq('user_id', userId).maybeSingle()
      if (!data) return json({ error: 'no-refresh-token', access_token: t.access_token, expires_in: t.expires_in, scope: t.scope }, 409)
      await admin.from('google_grants').update({ scopes: t.scope ?? '', updated_at: new Date().toISOString() }).eq('user_id', userId)
    }
    return json({ access_token: t.access_token, expires_in: t.expires_in ?? 3600, scope: t.scope ?? '' })
  }

  if (action === 'refresh') {
    const { data } = await admin.from('google_grants').select('client_id, refresh_token_enc').eq('user_id', userId).maybeSingle()
    if (!data) return json({ error: 'not-connected' }, 404)
    let rt: string
    try {
      rt = await unseal(data.refresh_token_enc)
    } catch {
      await admin.from('google_grants').delete().eq('user_id', userId)
      return json({ error: 'not-connected' }, 404)
    }
    const t = await googleToken({
      refresh_token: rt,
      client_id: data.client_id,
      client_secret: CLIENT_SECRET,
      grant_type: 'refresh_token',
    })
    if (!t.access_token) {
      if (t.error === 'invalid_grant') {
        // Revoked, expired, or the password changed: forget it so the app asks again.
        await admin.from('google_grants').delete().eq('user_id', userId)
        return json({ error: 'revoked' }, 410)
      }
      return json({ error: t.error ?? 'refresh-failed', message: t.error_description ?? '' }, 502)
    }
    if (t.scope) await admin.from('google_grants').update({ scopes: t.scope }).eq('user_id', userId)
    return json({ access_token: t.access_token, expires_in: t.expires_in ?? 3600, scope: t.scope ?? '' })
  }

  if (action === 'acct-exchange') {
    const clientId = PINNED_CLIENT_ID || (body.clientId ?? '').trim()
    if (!body.code || !clientId) return json({ error: 'bad-request' }, 400)
    const t = await googleToken({
      code: body.code,
      client_id: clientId,
      client_secret: CLIENT_SECRET,
      redirect_uri: 'postmessage',
      grant_type: 'authorization_code',
    })
    if (!t.access_token) return json({ error: t.error ?? 'exchange-failed', message: t.error_description ?? '' }, 400)
    // Which inbox this is: Gmail's own profile, so no extra scopes are needed.
    const prof = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: { Authorization: `Bearer ${t.access_token}` } })
    const email = prof.ok ? String(((await prof.json()) as { emailAddress?: string }).emailAddress ?? '').toLowerCase() : ''
    if (!email) return json({ error: 'no-gmail', message: 'That Google account has no Gmail inbox, or Gmail access was not granted.' }, 400)
    if (t.refresh_token) {
      await admin.from('google_accounts').upsert({
        user_id: userId,
        email,
        client_id: clientId,
        refresh_token_enc: await seal(t.refresh_token),
        scopes: t.scope ?? '',
        updated_at: new Date().toISOString(),
      })
    } else {
      const { data } = await admin.from('google_accounts').select('email').eq('user_id', userId).eq('email', email).maybeSingle()
      if (!data) return json({ error: 'no-refresh-token', email }, 409)
      await admin.from('google_accounts').update({ scopes: t.scope ?? '', updated_at: new Date().toISOString() }).eq('user_id', userId).eq('email', email)
    }
    return json({ email, access_token: t.access_token, expires_in: t.expires_in ?? 3600, scope: t.scope ?? '' })
  }

  if (action === 'acct-refresh') {
    const email = (body.email ?? '').trim().toLowerCase()
    const { data } = await admin.from('google_accounts').select('client_id, refresh_token_enc').eq('user_id', userId).eq('email', email).maybeSingle()
    if (!data) return json({ error: 'not-connected' }, 404)
    let rt: string
    try {
      rt = await unseal(data.refresh_token_enc)
    } catch {
      await admin.from('google_accounts').delete().eq('user_id', userId).eq('email', email)
      return json({ error: 'not-connected' }, 404)
    }
    const t = await googleToken({ refresh_token: rt, client_id: data.client_id, client_secret: CLIENT_SECRET, grant_type: 'refresh_token' })
    if (!t.access_token) {
      if (t.error === 'invalid_grant') {
        await admin.from('google_accounts').delete().eq('user_id', userId).eq('email', email)
        return json({ error: 'revoked' }, 410)
      }
      return json({ error: t.error ?? 'refresh-failed', message: t.error_description ?? '' }, 502)
    }
    return json({ access_token: t.access_token, expires_in: t.expires_in ?? 3600, scope: t.scope ?? '' })
  }

  return json({ error: 'unknown-action' }, 400)
})
