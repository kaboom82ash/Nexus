/**
 * Reminders in Notification Center for the iPhone app. They are scheduled on
 * the phone itself, so they arrive on time with the app closed and no
 * connection. The phone only learns of changes made elsewhere when the app is
 * opened.
 */
import { LocalNotifications } from '@capacitor/local-notifications'

export interface Alert {
  id: string
  title: string
  body: string
  at: Date
}

const TEST_ID = 1
/** iOS keeps at most 64 waiting notifications per app. */
const MAX = 60

/** iOS wants a number: a hash of everything shown, so any change reschedules it. */
function numericId(a: Alert): number {
  let h = 7
  for (const ch of `${a.id}|${+a.at}|${a.title}|${a.body}`) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0
  return (h & 0x7fffffff) | 2 // never TEST_ID
}

export async function alertPermission(ask = false): Promise<'granted' | 'denied' | 'unasked'> {
  const { display } = await (ask ? LocalNotifications.requestPermissions() : LocalNotifications.checkPermissions())
  return display === 'granted' || display === 'denied' ? display : 'unasked'
}

/**
 * Make the phone match `alerts`: future ones are scheduled, others withdrawn.
 * Ones already shown stay in Notification Center until they are dealt with in
 * the app (that is, no longer in `alerts`).
 */
export async function scheduleAlerts(alerts: Alert[]): Promise<void> {
  const now = Date.now()
  const known = new Set(alerts.map(numericId))
  const wanted = new Map(
    alerts
      .filter((a) => +a.at > now)
      .sort((a, b) => +a.at - +b.at)
      .slice(0, MAX)
      .map((a) => [numericId(a), a]),
  )
  const pending = new Set((await LocalNotifications.getPending()).notifications.map((n) => n.id))
  const drop = [...pending].filter((id) => !wanted.has(id) && id !== TEST_ID)
  if (drop.length) await LocalNotifications.cancel({ notifications: drop.map((id) => ({ id })) })
  const add = [...wanted].filter(([id]) => !pending.has(id))
  if (add.length) {
    await LocalNotifications.schedule({
      notifications: add.map(([id, a]) => ({ id, title: a.title, body: a.body, schedule: { at: a.at } })),
    })
  }
  const shown = (await LocalNotifications.getDeliveredNotifications()).notifications
  const done = shown.filter((n) => !known.has(n.id) && n.id !== TEST_ID).map((n) => n.id)
  if (done.length) await LocalNotifications.removeDeliveredNotificationsById({ ids: done })
}

export async function testAlert(): Promise<void> {
  await LocalNotifications.schedule({
    notifications: [
      {
        id: TEST_ID,
        title: 'Nexus',
        body: 'Notifications are working on this iPhone.',
        schedule: { at: new Date(Date.now() + 5000) },
      },
    ],
  })
}

export function onAlertTapped(fn: () => void): void {
  void LocalNotifications.addListener('localNotificationActionPerformed', (e) => {
    if (e.actionId === 'tap') fn()
  })
}
