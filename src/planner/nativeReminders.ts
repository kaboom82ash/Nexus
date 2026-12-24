import { onAlertTapped, scheduleAlerts } from '../lib/nativeAlerts'
import { onPushChanged, openNotifications, pushState } from '../lib/push'
import { showsAt } from './reminders'
import { store } from './store'

/** iPhone app: keep the phone's scheduled notifications the same as the reminders. */
export function startNativeReminders(): void {
  let running = false
  let again = false
  const update = async () => {
    if (running) {
      again = true
      return
    }
    running = true
    do {
      again = false
      const open = pushState() === 'on' ? store.list('reminders').filter((r) => !r.doneAt) : []
      try {
        await scheduleAlerts(open.map((r) => ({ id: r.id, title: r.title || 'Reminder', body: r.note, at: showsAt(r) })))
      } catch (e) {
        console.error('Could not schedule notifications', e)
      }
    } while (again)
    running = false
  }

  let timer = 0
  const soon = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => void update(), 300)
  }
  store.subscribe(soon)
  onPushChanged(soon)
  // Reopening the app: iOS may have shown some since, making room for more.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') soon()
  })
  onAlertTapped(openNotifications)
  soon()
}
