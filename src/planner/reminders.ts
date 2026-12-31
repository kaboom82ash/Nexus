import { pushState } from '../lib/push'
import { newId, store } from './store'
import type { Reminder, ReminderRepeat } from './types'

/**
 * Notifications you set. A reminder is "up" once its time has come; it stays
 * on the home page until you dismiss it (a repeating one then moves on to its
 * next time) or snooze it.
 */

export const REPEAT_LABEL: Record<ReminderRepeat, string> = {
  none: 'Once',
  daily: 'Every day',
  weekdays: 'Weekdays',
  weekly: 'Every week',
  monthly: 'Every month',
  quarterly: 'Every quarter',
  yearly: 'Every year',
}

/** The next time after `from` for a repeating reminder. */
export function nextTime(at: string, repeat: ReminderRepeat, from = new Date()): string | null {
  if (repeat === 'none') return null
  const d = new Date(at)
  const step = () => {
    switch (repeat) {
      case 'daily':
        d.setDate(d.getDate() + 1)
        break
      case 'weekdays':
        do d.setDate(d.getDate() + 1)
        while (d.getDay() === 0 || d.getDay() === 6)
        break
      case 'weekly':
        d.setDate(d.getDate() + 7)
        break
      case 'monthly':
        d.setMonth(d.getMonth() + 1)
        break
      case 'quarterly':
        d.setMonth(d.getMonth() + 3)
        break
      case 'yearly':
        d.setFullYear(d.getFullYear() + 1)
        break
    }
  }
  step()
  let guard = 0
  while (d <= from && guard++ < 5000) step()
  return d.toISOString()
}

/** When it next shows: its time, or later if snoozed. */
export function showsAt(r: Reminder): Date {
  const at = new Date(r.at)
  const sn = r.snoozedUntil ? new Date(r.snoozedUntil) : null
  return sn && sn > at ? sn : at
}

export function isUp(r: Reminder, now = new Date()): boolean {
  return !r.doneAt && showsAt(r) <= now
}

export function dueReminders(now = new Date()): Reminder[] {
  return store
    .list('reminders')
    .filter((r) => isUp(r, now))
    .sort((a, b) => +showsAt(a) - +showsAt(b))
}

export function upcomingReminders(now = new Date(), days = 7): Reminder[] {
  const until = +now + days * 86_400_000
  return store
    .list('reminders')
    .filter((r) => !r.doneAt && +showsAt(r) > +now && +showsAt(r) <= until)
    .sort((a, b) => +showsAt(a) - +showsAt(b))
}

export function addReminder(input: Partial<Reminder> & { title: string; at: string }): Reminder {
  const r: Reminder = {
    id: newId(),
    updatedAt: new Date().toISOString(),
    title: input.title,
    note: input.note ?? '',
    at: input.at,
    repeat: input.repeat ?? 'none',
    projectId: input.projectId ?? null,
    taskId: input.taskId ?? null,
    ...(input.routineId ? { routineId: input.routineId } : {}),
    doneAt: null,
    snoozedUntil: null,
  }
  store.put('reminders', r, `Added notification “${r.title}”`)
  return r
}

/** Done with this time: a one-off is marked done, a repeating one moves to its next time. */
export function dismissReminder(r: Reminder) {
  const next = nextTime(r.at, r.repeat)
  if (next) store.patch('reminders', r.id, { at: next, snoozedUntil: null }, `“${r.title}” next on ${new Date(next).toLocaleDateString()}`)
  else store.patch('reminders', r.id, { doneAt: new Date().toISOString(), snoozedUntil: null }, `Dismissed “${r.title}”`)
}

export function snoozeReminder(r: Reminder, minutes: number) {
  store.patch('reminders', r.id, { snoozedUntil: new Date(Date.now() + minutes * 60_000).toISOString() }, `Snoozed “${r.title}”`)
}

/** Tomorrow at 9:00, as a datetime-local value. */
export function defaultWhen(): string {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(9, 0, 0, 0)
  return toLocalInput(d)
}

export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

export function whenText(d: Date, now = new Date()): string {
  const day = d.toDateString() === now.toDateString() ? 'Today' : d.toDateString() === new Date(+now + 86_400_000).toDateString() ? 'Tomorrow' : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  return `${day} ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
}

/* Browser pop-ups: only when you turned them on; fired once per reminder time while the planner is open. */
const POPUP_KEY = 'nexus.planner.notifyPopups'
const SHOWN_KEY = 'nexus.planner.notifyShown'
export const popupsOn = () => localStorage.getItem(POPUP_KEY) === '1' && typeof Notification !== 'undefined' && Notification.permission === 'granted'
export async function setPopups(on: boolean): Promise<boolean> {
  if (!on) {
    localStorage.removeItem(POPUP_KEY)
    return false
  }
  if (typeof Notification === 'undefined') return false
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
  if (perm !== 'granted') return false
  localStorage.setItem(POPUP_KEY, '1')
  return true
}

export function firePopups() {
  // The server already notifies this device.
  if (!popupsOn() || pushState() === 'on') return
  let shown: string[] = []
  try {
    shown = JSON.parse(localStorage.getItem(SHOWN_KEY) ?? '[]')
  } catch {
    /* ignore */
  }
  const fresh = dueReminders().filter((r) => !shown.includes(`${r.id}@${showsAt(r).toISOString()}`))
  for (const r of fresh) {
    try {
      new Notification(r.title, { body: r.note || 'Nexus planner', tag: r.id })
    } catch {
      /* some browsers only allow this from a service worker */
    }
    shown.push(`${r.id}@${showsAt(r).toISOString()}`)
  }
  if (fresh.length) localStorage.setItem(SHOWN_KEY, JSON.stringify(shown.slice(-200)))
}
