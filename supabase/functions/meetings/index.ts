// meetings: the notetaker's link to AssemblyAI.
//
// Keeps each user's AssemblyAI key encrypted in public.meeting_keys (the
// browser can never read it) and makes every AssemblyAI call on their behalf:
//   POST {action:'key-status'}            → { hasKey }
//   POST {action:'save-key', key}         → checks the key with AssemblyAI, then stores it
//   POST {action:'delete-key'}            → forgets it
//   POST {action:'url', url}              → starts a transcript from a public audio/video link → { id }
//   POST {action:'status', id}            → { status, error, utterances, text, durationSec }
//   POST (header x-action: upload, raw audio body) → uploads, starts a transcript → { id }
// Audio passes straight through to AssemblyAI and is not stored here.
//
// Optional secret: MEETINGS_KEY (encryption key material). Without it the key
// is derived from the service-role key.
import { createClient } from 'npm:@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-action',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const env = (k: string) => (Deno.env.get(k) ?? '').trim()
const AAI = 'https://api.assemblyai.com/v2'

async function aesKey(): Promise<CryptoKey> {
  const material = env('MEETINGS_KEY') || env('SUPABASE_SERVICE_ROLE_KEY') + '|meetings'
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material))
  return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
async function seal(text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(), new TextEncoder().encode(text)))
  return b64(iv) + '.' + b64(ct)
}
async function unseal(sealed: string): Promise<string> {
  const [iv, ct] = sealed.split('.')
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await aesKey(), unb64(ct))
  return new TextDecoder().decode(pt)
}

const TRANSCRIPT_OPTS = { speaker_labels: true, punctuate: true, format_text: true, language_detection: true }

async function startTranscript(key: string, audioUrl: string) {
  const res = await fetch(`${AAI}/transcript`, {
    method: 'POST',
    headers: { Authorization: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ audio_url: audioUrl, ...TRANSCRIPT_OPTS }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.id) return json({ error: 'provider', message: data.error ?? `AssemblyAI said ${res.status}` }, 502)
  return json({ id: data.id })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: who, error: whoErr } = await admin.auth.getUser(jwt)
  if (whoErr || !who?.user) return json({ error: 'signed-out' }, 401)
  const userId = who.user.id

  const loadKey = async (): Promise<string | null> => {
    const { data } = await admin.from('meeting_keys').select('key_enc').eq('user_id', userId).maybeSingle()
    if (!data?.key_enc) return null
    try {
      return await unseal(data.key_enc)
    } catch {
      return null
    }
  }

  // Raw audio upload: stream the body to AssemblyAI without holding it.
  if (req.headers.get('x-action') === 'upload') {
    const key = await loadKey()
    if (!key) return json({ error: 'no-key' }, 400)
    if (!req.body) return json({ error: 'empty' }, 400)
    const up = await fetch(`${AAI}/upload`, {
      method: 'POST',
      headers: { Authorization: key, 'Content-Type': 'application/octet-stream' },
      body: req.body,
      // @ts-ignore Deno needs this to stream a request body
      duplex: 'half',
    })
    const ud = await up.json().catch(() => ({}))
    if (!up.ok || !ud.upload_url) return json({ error: 'provider', message: ud.error ?? `Upload failed (${up.status})` }, 502)
    return startTranscript(key, ud.upload_url)
  }

  let body: Record<string, unknown> = {}
  try {
    body = await req.json()
  } catch {
    return json({ error: 'bad-request' }, 400)
  }

  switch (body.action) {
    case 'key-status':
      return json({ hasKey: !!(await loadKey()) })

    case 'save-key': {
      const key = String(body.key ?? '').trim()
      if (key.length < 20) return json({ error: 'bad-key', message: 'That does not look like an AssemblyAI key.' }, 400)
      const check = await fetch(`${AAI}/transcript?limit=1`, { headers: { Authorization: key } })
      if (check.status === 401 || check.status === 403) return json({ error: 'bad-key', message: 'AssemblyAI did not accept that key.' }, 400)
      const { error } = await admin
        .from('meeting_keys')
        .upsert({ user_id: userId, provider: 'assemblyai', key_enc: await seal(key), updated_at: new Date().toISOString() })
      if (error) return json({ error: 'db', message: error.message }, 500)
      return json({ ok: true })
    }

    case 'delete-key':
      await admin.from('meeting_keys').delete().eq('user_id', userId)
      return json({ ok: true })

    case 'url': {
      const key = await loadKey()
      if (!key) return json({ error: 'no-key' }, 400)
      const url = String(body.url ?? '')
      if (!/^https:\/\//i.test(url)) return json({ error: 'bad-url', message: 'Use a link that starts with https://' }, 400)
      return startTranscript(key, url)
    }

    case 'status': {
      const key = await loadKey()
      if (!key) return json({ error: 'no-key' }, 400)
      const id = String(body.id ?? '').replace(/[^a-zA-Z0-9-]/g, '')
      const res = await fetch(`${AAI}/transcript/${id}`, { headers: { Authorization: key } })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) return json({ error: 'provider', message: d.error ?? `AssemblyAI said ${res.status}` }, 502)
      return json({
        status: d.status, // queued | processing | completed | error
        error: d.error ?? null,
        text: d.text ?? '',
        durationSec: Math.round(Number(d.audio_duration ?? 0)),
        utterances: (d.utterances ?? []).map((u: { speaker: string; start: number; text: string }) => ({
          speaker: u.speaker,
          start: u.start,
          text: u.text,
        })),
      })
    }
  }
  return json({ error: 'unknown-action' }, 400)
})
