import { useEffect } from 'react'
import { isMockMode } from '../lib/gmail'
import { draftUrl, listDrafts, sendDraft, type MailDraft } from './google'
import { PRIMARY, providerOf } from './mailAccounts'
import { addReminder } from './reminders'
import { newId, store } from './store'
import { currentAccessToken } from './sync'
import type { ScheduledMail } from './types'

/**
 * Scheduled send. A Gmail draft gets a time; then either
 *  - "send automatically": the server (mail-send Edge Function, once a minute)
 *    sends the draft from its own inbox at that time, even with Nexus closed; or
 *  - otherwise a reminder comes up at that time with a link to the draft, and
 *    you press Send in Gmail yourself.
 * Only the draft's ids, subject and recipients are kept; the text stays in Gmail.
 */

const reminderNote = (m: Pick<ScheduledMail, 'recipients' | 'messageId' | 'account'>) =>
  `To ${m.recipients || '(no recipient)'}.\nOpen the draft in Gmail: ${draftUrl(m.messageId ?? '', m.account)}`

function remindFor(m: Pick<ScheduledMail, 'subject' | 'recipients' | 'messageId' | 'account' | 'sendAt'>): string {
  return addReminder({ title: `✉ Time to send: ${m.subject || '(no subject)'}`, note: reminderNote(m), at: m.sendAt }).id
}

function dropReminder(id?: string | null) {
  if (id && store.get('reminders', id)) store.remove('reminders', id)
}

/** The scheduled send for a draft, if it has one that is still waiting. */
export function scheduleOf(draftId: string, account: string = PRIMARY): ScheduledMail | undefined {
  return store.list('scheduledMail').find((m) => m.draftId === draftId && m.account === account && (m.status === 'scheduled' || m.status === 'sending'))
}

export function scheduleDraft(d: { account?: string; draftId: string; messageId?: string; threadId?: string; subject: string; recipients: string }, sendAt: Date, autoSend: boolean): ScheduledMail {
  const account = d.account || PRIMARY
  // The server sends through Gmail only: an Outlook draft gets a reminder instead.
  if (providerOf(account) === 'outlook') autoSend = false
  const old = scheduleOf(d.draftId, account)
  if (old) cancelScheduled(old.id, true)
  const m: ScheduledMail = {
    id: newId(),
    updatedAt: new Date().toISOString(),
    account,
    draftId: d.draftId,
    messageId: d.messageId ?? null,
    threadId: d.threadId ?? null,
    subject: d.subject,
    recipients: d.recipients,
    sendAt: sendAt.toISOString(),
    autoSend,
    status: 'scheduled',
    sentAt: null,
    error: null,
    reminderId: null,
  }
  if (!autoSend) m.reminderId = remindFor(m)
  store.put('scheduledMail', m, `Scheduled “${m.subject}” for ${sendAt.toLocaleString()}`)
  return m
}

/** Turn automatic sending on or off for one email. Off: a reminder with a link to the draft instead. */
export function setAutoSend(id: string, on: boolean) {
  const m = store.get('scheduledMail', id)
  if (!m || m.status !== 'scheduled') return
  if (on && providerOf(m.account) === 'outlook') return
  store.transact(on ? `“${m.subject}” will send automatically` : `You’ll be reminded to send “${m.subject}”`, () => {
    if (on) {
      dropReminder(m.reminderId)
      store.patch('scheduledMail', id, { autoSend: true, reminderId: null })
    } else {
      store.patch('scheduledMail', id, { autoSend: false, reminderId: remindFor(m) })
    }
  })
}

export function rescheduleMail(id: string, at: Date) {
  const m = store.get('scheduledMail', id)
  if (!m) return
  store.transact(`Moved “${m.subject}” to ${at.toLocaleString()}`, () => {
    store.patch('scheduledMail', id, { sendAt: at.toISOString(), status: 'scheduled', error: null })
    if (!m.autoSend) {
      dropReminder(m.reminderId)
      store.patch('scheduledMail', id, { reminderId: remindFor({ ...m, sendAt: at.toISOString() }) })
    }
  })
}

/** Stop the scheduled send. The draft stays in Gmail. */
export function cancelScheduled(id: string, quiet = false) {
  const m = store.get('scheduledMail', id)
  if (!m) return
  store.transact(quiet ? 'Rescheduled' : `Cancelled the send of “${m.subject}”`, () => {
    dropReminder(m.reminderId)
    store.patch('scheduledMail', id, { status: 'cancelled', reminderId: null })
  })
}

/** Send it now from this browser. */
export async function sendScheduledNow(id: string): Promise<void> {
  const m = store.get('scheduledMail', id)
  if (!m) return
  store.patch('scheduledMail', id, { status: 'sending' })
  try {
    const r = await sendDraft(m.draftId, m.account)
    dropReminder(m.reminderId)
    store.patch('scheduledMail', id, { status: 'sent', sentAt: new Date().toISOString(), error: null, threadId: r.threadId, reminderId: null }, `Sent “${m.subject}”`)
  } catch (e) {
    store.patch('scheduledMail', id, { status: 'failed', error: e instanceof Error ? e.message : String(e) })
    throw e
  }
}

/** Send a draft right away (from the Drafts tab), and record it. */
export async function sendDraftNow(d: MailDraft): Promise<void> {
  const old = scheduleOf(d.id, d.account)
  if (old) return sendScheduledNow(old.id)
  await sendDraft(d.id, d.account)
  store.put('scheduledMail', {
    id: newId(),
    updatedAt: new Date().toISOString(),
    account: d.account,
    draftId: d.id,
    messageId: d.messageId,
    threadId: d.threadId,
    subject: d.subject,
    recipients: d.to,
    sendAt: new Date().toISOString(),
    autoSend: true,
    status: 'sent',
    sentAt: new Date().toISOString(),
    error: null,
    reminderId: null,
  }, `Sent “${d.subject}”`)
}

/**
 * Whether the server sends automatic ones. Without a sign-in to sync (or with
 * sample data) there is no server, so this browser sends them while it is open.
 */
export const serverSends = () => !isMockMode() && !!currentAccessToken()

/** While the app is open with no server to send: send what has come due. */
export function useScheduledSender(enabled = true) {
  useEffect(() => {
    if (!enabled) return
    const tick = () => {
      if (serverSends()) return
      const now = Date.now()
      for (const m of store.list('scheduledMail')) {
        if (m.status === 'scheduled' && m.autoSend && Date.parse(m.sendAt) <= now) void sendScheduledNow(m.id).catch(() => {})
      }
    }
    tick()
    const t = setInterval(tick, 20_000)
    return () => clearInterval(t)
  }, [enabled])
}

/**
 * Drafts that were scheduled with a reminder (not sent by Nexus) and are no
 * longer in Gmail were sent (or deleted) there: mark them done.
 */
export function settleSentDrafts(drafts: MailDraft[], inboxes: string[]) {
  const have = new Set(drafts.map((d) => `${d.account}|${d.id}`))
  for (const m of store.list('scheduledMail')) {
    if (m.status !== 'scheduled' || m.autoSend || !inboxes.includes(m.account)) continue
    if (!have.has(`${m.account}|${m.draftId}`)) {
      dropReminder(m.reminderId)
      store.patch('scheduledMail', m.id, { status: 'sent', sentAt: new Date().toISOString(), reminderId: null })
    }
  }
}

export { listDrafts }

/** "In 1 hour", "Tomorrow 8:00", "Monday 8:00" as dates. */
export function quickTimes(now = new Date()): { label: string; at: Date }[] {
  const at = (days: number, h: number) => {
    const d = new Date(now)
    d.setDate(d.getDate() + days)
    d.setHours(h, 0, 0, 0)
    return d
  }
  const monday = (8 - now.getDay()) % 7 || 7
  return [
    { label: 'In 1 hour', at: new Date(+now + 3600_000) },
    { label: 'This evening 18:00', at: at(0, 18) },
    { label: 'Tomorrow 8:00', at: at(1, 8) },
    { label: 'Monday 8:00', at: at(monday, 8) },
  ].filter((q) => +q.at > +now + 60_000)
}
