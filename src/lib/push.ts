import { useSyncExternalStore } from 'react'
import { isNative } from './native'
import { alertPermission, testAlert } from './nativeAlerts'
import { getSupabase } from './supabase'

/**
 * Reminders in this device's own notification list (Notification Center on an
 * iPhone), even when Nexus is closed. The `push` Edge Function sends them and
 * the service worker (vite.config.ts) shows them.
 *
 * On an iPhone, Apple only allows this for a site added to the Home Screen. The
 * iPhone app schedules them on the phone instead (nativeAlerts.ts); it shares
 * the on/off switch here.
 */

const ON_KEY = 'nexus.push.on'

export const isAppleMobile =
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const onHomeScreen =
  window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export type PushState = 'on' | 'off' | 'blocked' | 'needs-home-screen' | 'unsupported'

// In the app, permission can only be read asynchronously, so keep the last answer.
let nativePermission: Awaited<ReturnType<typeof alertPermission>> = 'unasked'
async function readNativePermission(ask = false): Promise<void> {
  nativePermission = await alertPermission(ask)
  changed()
}

export function pushState(): PushState {
  if (isNative) {
    if (nativePermission === 'denied') return 'blocked'
    return nativePermission === 'granted' && localStorage.getItem(ON_KEY) === '1' ? 'on' : 'off'
  }
  if (!supported) return isAppleMobile && !onHomeScreen ? 'needs-home-screen' : 'unsupported'
  if (Notification.permission === 'denied') return 'blocked'
  return Notification.permission === 'granted' && localStorage.getItem(ON_KEY) === '1' ? 'on' : 'off'
}

const listeners = new Set<() => void>()
const changed = () => listeners.forEach((l) => l())
/** Called when notifications are turned on or off. */
export function onPushChanged(fn: () => void): void {
  listeners.add(fn)
}
export function usePushState(): PushState {
  return useSyncExternalStore((fn) => {
    listeners.add(fn)
    // Permission can be changed in the phone's settings while we're away.
    document.addEventListener('visibilitychange', fn)
    return () => {
      listeners.delete(fn)
      document.removeEventListener('visibilitychange', fn)
    }
  }, pushState)
}

async function call(action: string, body: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const c = getSupabase()
  const session = c && (await c.auth.getSession()).data.session
  if (!c || !session) throw new Error('Sign in to Nexus first: reminders are sent from your account.')
  const { data, error } = await c.functions.invoke('push', { body: { action, ...body } })
  if (error) throw new Error('Could not reach the notification server. Check your connection and try again.')
  return data as Record<string, unknown>
}

const keyBytes = (key: string) =>
  Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

/** Tell the server about this device, subscribing it if needed. */
async function register(): Promise<void> {
  const { key } = await call('key')
  const bytes = keyBytes(String(key))
  // `ready` waits forever if the worker never started.
  const { pushManager } = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, no) => setTimeout(() => no(new Error('Nexus is still loading. Reload it and try again.')), 10_000)),
  ])
  let sub = await pushManager.getSubscription()
  const old = sub?.options.applicationServerKey
  if (sub && old && String(new Uint8Array(old)) !== String(bytes)) {
    await sub.unsubscribe()
    sub = null
  }
  sub ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes })
  const { endpoint, keys } = sub.toJSON()
  await call('subscribe', { endpoint, keys })
}

/** Must be called from a tap: that is the only time the question may be asked. */
export async function turnOnPush(): Promise<void> {
  if (isNative) {
    localStorage.setItem(ON_KEY, '1')
    await readNativePermission(true)
    if (nativePermission !== 'granted') throw new Error('Notifications were not allowed.')
    return
  }
  const answer = await Notification.requestPermission()
  changed()
  if (answer !== 'granted') throw new Error('Notifications were not allowed.')
  await register()
  localStorage.setItem(ON_KEY, '1')
  changed()
}

async function subscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration()
  return (await reg?.pushManager.getSubscription()) ?? null
}

export async function turnOffPush(): Promise<void> {
  localStorage.removeItem(ON_KEY)
  changed()
  if (isNative) return
  const sub = await subscription()
  if (!sub) return
  // Unsubscribing here is what stops them; the server then finds it gone.
  await sub.unsubscribe()
  await call('unsubscribe', { endpoint: sub.endpoint }).catch(() => {})
}

export async function testPush(): Promise<void> {
  if (isNative) return testAlert()
  const sub = await subscription()
  const { result } = sub ? await call('test', { endpoint: sub.endpoint }) : { result: 'gone' }
  if (result === 'sent') return
  if (result !== 'gone') throw new Error('The test could not be sent. Try again in a minute.')
  await register()
  throw new Error('This device had been disconnected. It is connected again now, so try the test once more.')
}

/** Before signing out: this device should stop getting the account's reminders. */
export async function releasePush(): Promise<void> {
  if (!supported || localStorage.getItem(ON_KEY) !== '1') return
  const stop = async () => {
    const sub = await subscription()
    if (!sub) return
    await call('unsubscribe', { endpoint: sub.endpoint }).catch(() => {})
    await sub.unsubscribe()
  }
  // Never hold up signing out for long.
  await Promise.race([stop().catch(() => {}), new Promise((r) => setTimeout(r, 4000))])
}

/** Once per visit, after sign-in: subscriptions can lapse, so renew it. */
export function keepPushRegistered(): void {
  if (isNative) {
    const read = () => void readNativePermission().catch((e) => console.error(e))
    read()
    document.addEventListener('visibilitychange', read)
    return
  }
  let user = ''
  getSupabase()?.auth.onAuthStateChange((_event, s) => {
    if (!s) user = ''
    else if (s.user.id !== user) {
      user = s.user.id
      // Not inside the callback: Supabase holds its session lock there.
      setTimeout(() => {
        if (pushState() === 'on') register().catch((e) => console.warn('Notifications were not renewed', e))
      })
    }
  })
}

/** After a tap on a reminder: show the Notifications page, now or once the app has loaded. */
export function openNotifications(): void {
  const view = { name: 'notifications' }
  localStorage.setItem('nexus.mode', 'planner')
  localStorage.setItem('nexus.planner.view', JSON.stringify(view))
  window.dispatchEvent(new CustomEvent('nexus:open-planner', { detail: { view: view.name } }))
  window.dispatchEvent(new CustomEvent('nexus:planner-go', { detail: view }))
}
