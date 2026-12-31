// push: sends reminders to phones and browsers, even when Nexus is closed.
//
// Two callers:
//  - the app, with the user's own Supabase session: get the public key, add or
//    remove this device, send a test;
//  - the database, once a minute when a reminder has come up (push_tick in
//    0026_push.sql), with the secret from push_config.
//
// Deploy with JWT checking off (`--no-verify-jwt`): the database has no user
// session, so both callers are checked here instead. Needs no secrets set up;
// the sending keys are made on first use and kept in push_config.
import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
}

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const admin = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', {
  auth: { persistSession: false },
})
// Push services ask who is sending; this only has to be a page about the app.
const CONTACT = 'https://kaboom82ash.github.io/Nexus/'

/** Only real push services, so this can't be used to call other addresses. */
function isPushService(endpoint: string): boolean {
  try {
    const u = new URL(endpoint)
    const ok = ['web.push.apple.com', 'fcm.googleapis.com', 'updates.push.services.mozilla.com']
    return u.protocol === 'https:' && !u.port && (ok.includes(u.hostname) || u.hostname.endsWith('.notify.windows.com'))
  } catch {
    return false
  }
}

/** Fail loudly on database errors instead of carrying on with no data. */
function must<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message)
  return r.data
}

interface Config {
  public_key: string
  private_key: string
  tick_secret: string
}
const readConfig = async () =>
  must(await admin.from('push_config').select('public_key, private_key, tick_secret').single()) as Config

async function config(): Promise<Config> {
  const c = await readConfig()
  if (c.public_key) return c
  const keys = webpush.generateVAPIDKeys()
  // Only if still empty: two first uses at once must end up with the same keys.
  must(
    await admin
      .from('push_config')
      .update({ public_key: keys.publicKey, private_key: keys.privateKey, function_url: `${SUPABASE_URL}/functions/v1/push` })
      .is('public_key', null)
      .eq('id', true),
  )
  return await readConfig()
}

interface Device {
  endpoint: string
  p256dh: string
  auth: string
}
interface Message {
  title: string
  body: string
  tag: string
  /** A Gmail link the notification opens when tapped (e.g. a draft to send). */
  url?: string
}

/** Send to one device. A device that no longer exists is removed. */
async function send(c: Config, d: Device, m: Message): Promise<'sent' | 'gone' | 'failed'> {
  try {
    const req = webpush.generateRequestDetails(
      { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
      JSON.stringify({ ...m, title: m.title.slice(0, 200), body: m.body.slice(0, 500) }),
      {
        vapidDetails: { subject: CONTACT, publicKey: c.public_key, privateKey: c.private_key },
        TTL: 24 * 3600, // keep it for a phone that is off
        urgency: 'high',
      },
    )
    const res = await fetch(req.endpoint, {
      method: 'POST',
      headers: req.headers as Record<string, string>,
      body: new Uint8Array(req.body),
      signal: AbortSignal.timeout(10_000),
    })
    if (res.ok) return 'sent'
    if (res.status === 404 || res.status === 410) {
      must(await admin.from('push_devices').delete().eq('endpoint', d.endpoint))
      return 'gone'
    }
    console.error('push refused', new URL(d.endpoint).hostname, res.status, (await res.text()).slice(0, 200))
  } catch (e) {
    console.error('push failed', e instanceof Error ? e.message : e)
  }
  return 'failed'
}

/** Everything that has come up, to every device of its owner. */
async function tick(c: Config) {
  const due = must(await admin.rpc('push_claim')) as {
    reminder_id: string
    shows_at: string
    user_id: string
    title: string
    note: string
  }[]
  await Promise.all(
    due.map(async (r) => {
      let results: string[] = ['failed']
      try {
        const devices = must(await admin.from('push_devices').select('endpoint, p256dh, auth').eq('user_id', r.user_id)) as Device[]
        results = await Promise.all(
          devices.map((d) => send(c, d, { title: r.title || 'Reminder', body: r.note, tag: r.reminder_id, url: r.note.match(/https:\/\/mail\.google\.com\/\S+/)?.[0] })),
        )
      } catch (e) {
        console.error('tick', e)
      }
      // Nothing got through: let the next minute try again.
      if (results.includes('failed') && !results.includes('sent')) {
        await admin.from('push_sent').delete().eq('reminder_id', r.reminder_id).eq('shows_at', r.shows_at)
      }
    }),
  )
  return json({ due: due.length })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  try {
    const secret = req.headers.get('x-push-secret')
    if (secret !== null) {
      const c = await config()
      return secret === c.tick_secret ? await tick(c) : json({ error: 'forbidden' }, 403)
    }

    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    const { data: who } = await admin.auth.getUser(jwt)
    if (!who?.user) return json({ error: 'signed-out' }, 401)
    const userId = who.user.id
    const body = await req.json().catch(() => ({}))
    const endpoint = String(body.endpoint ?? '')

    if (body.action === 'key') return json({ key: (await config()).public_key })

    if (body.action === 'subscribe') {
      const { p256dh, auth } = body.keys ?? {}
      if (!isPushService(endpoint) || typeof p256dh !== 'string' || typeof auth !== 'string') return json({ error: 'bad-request' }, 400)
      // A device belongs to whoever signed in on it last.
      must(await admin.from('push_devices').upsert({ endpoint, user_id: userId, p256dh, auth }))
      return json({ ok: true })
    }

    if (body.action === 'unsubscribe') {
      must(await admin.from('push_devices').delete().eq('endpoint', endpoint).eq('user_id', userId))
      return json({ ok: true })
    }

    if (body.action === 'test') {
      const d = must(
        await admin.from('push_devices').select('endpoint, p256dh, auth').eq('endpoint', endpoint).eq('user_id', userId).maybeSingle(),
      ) as Device | null
      const result = d
        ? await send(await config(), d, { title: 'Nexus', body: 'Notifications are working on this device.', tag: 'test' })
        : 'gone'
      return json({ result })
    }
    return json({ error: 'unknown-action' }, 400)
  } catch (e) {
    console.error(e)
    return json({ error: 'server' }, 500)
  }
})
