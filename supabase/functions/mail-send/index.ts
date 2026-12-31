// mail-send: sends Gmail drafts at the time they were scheduled for.
//
// Called once a minute by the database (mail_send_tick in
// 0036_scheduled_mail.sql) when a draft set to "send automatically" has come
// due, with the same secret the push function uses (push_config.tick_secret).
// Each draft is sent from its own inbox with the Google key the server already
// keeps (google_grants for the main sign-in, google_accounts for extra
// inboxes), so it goes out even when Nexus is closed. Only drafts the user
// scheduled are sent; nothing else is read.
//
// Deploy with JWT checking off: the caller is the database, checked here by
// its secret. Uses the same secrets as google-token (GOOGLE_CLIENT_SECRET, and
// GOOGLE_TOKEN_KEY if set), to read the keys google-token saved.
import { createClient } from 'npm:@supabase/supabase-js@2'

const env = (k: string) => (Deno.env.get(k) ?? '').trim()
const SUPABASE_URL = env('SUPABASE_URL')
const SERVICE_KEY = env('SUPABASE_SERVICE_ROLE_KEY')
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

// ---- the same encryption google-token uses to keep refresh tokens ----
async function aesKey(): Promise<CryptoKey> {
  const material = env('GOOGLE_TOKEN_KEY') || SERVICE_KEY + '|' + env('GOOGLE_CLIENT_SECRET')
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material))
  return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['decrypt'])
}
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
async function unseal(sealed: string): Promise<string> {
  const [iv, ct] = sealed.split('.')
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await aesKey(), unb64(ct))
  return new TextDecoder().decode(pt)
}

class SendError extends Error {}

/** A one-hour Gmail key for an inbox, from the refresh token the server keeps. */
async function accessToken(userId: string, account: string): Promise<string> {
  const q =
    account === 'primary'
      ? admin.from('google_grants').select('client_id, refresh_token_enc').eq('user_id', userId).maybeSingle()
      : admin.from('google_accounts').select('client_id, refresh_token_enc').eq('user_id', userId).eq('email', account).maybeSingle()
  const { data } = await q
  if (!data)
    throw new SendError(
      account === 'primary'
        ? 'Nexus has no Google key to send with. Turn on “Stay signed in” in Settings, then schedule it again.'
        : `The inbox ${account} is not connected any more. Add it again in Settings.`,
    )
  let rt: string
  try {
    rt = await unseal(data.refresh_token_enc)
  } catch {
    throw new SendError('The saved Google key could not be read. Connect Google again in Settings.')
  }
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refresh_token: rt, client_id: data.client_id, client_secret: env('GOOGLE_CLIENT_SECRET'), grant_type: 'refresh_token' }),
  })
  const t = (await res.json()) as { access_token?: string; error?: string }
  if (!t.access_token) throw new SendError(t.error === 'invalid_grant' ? 'Google no longer accepts the saved key. Connect Google again in Settings.' : `Google refused the key (${t.error ?? res.status}).`)
  return t.access_token
}

const draftLink = (account: string, messageId: string | null) =>
  `https://mail.google.com/mail/u/${account === 'primary' ? '0' : encodeURIComponent(account)}/#drafts${messageId ? `?compose=${encodeURIComponent(messageId)}` : ''}`

interface Due {
  id: string
  user_id: string
  account: string
  draft_id: string
  subject: string
  message_id: string | null
}

async function sendOne(d: Due) {
  try {
    const token = await accessToken(d.user_id, d.account)
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: d.draft_id }),
      signal: AbortSignal.timeout(20_000),
    })
    if (!res.ok) {
      let msg = `Gmail error ${res.status}`
      try {
        msg = ((await res.json()) as { error?: { message?: string } }).error?.message ?? msg
      } catch {
        /* keep the status */
      }
      if (res.status === 404) msg = 'The draft is no longer in Gmail (sent or deleted there).'
      if (res.status === 403) msg = 'Google did not allow sending from this inbox. Allow Nexus to change mail for it in Settings, then try again.'
      throw new SendError(msg)
    }
    const sent = (await res.json()) as { id?: string; threadId?: string }
    await admin.from('scheduled_mail').update({ status: 'sent', sent_at: new Date().toISOString(), error: null, message_id: sent.id ?? d.message_id, thread_id: sent.threadId ?? null }).eq('id', d.id)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error('send failed', d.id, msg)
    // Tell the user: a reminder now, which reaches their phone like any other.
    const { data: rem } = await admin
      .from('reminders')
      .insert({ user_id: d.user_id, title: `✉ Scheduled email not sent: ${d.subject}`.slice(0, 200), note: `${msg}\nOpen the draft in Gmail: ${draftLink(d.account, d.message_id)}`, at: new Date().toISOString(), repeat: 'none' })
      .select('id')
      .maybeSingle()
    await admin.from('scheduled_mail').update({ status: 'failed', error: msg, ...(rem?.id ? { reminder_id: rem.id } : {}) }).eq('id', d.id)
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  try {
    const { data: cfg } = await admin.from('push_config').select('tick_secret').single()
    if (!cfg || req.headers.get('x-push-secret') !== cfg.tick_secret) return json({ error: 'forbidden' }, 403)
    const { data, error } = await admin.rpc('mail_send_claim')
    if (error) throw new Error(error.message)
    const due = (data ?? []) as Due[]
    await Promise.all(due.map(sendOne))
    return json({ sent: due.length })
  } catch (e) {
    console.error(e)
    return json({ error: 'server' }, 500)
  }
})
