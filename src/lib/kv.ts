/**
 * Synchronous key/value storage for everything Nexus persists.
 *
 *  - Browser: plain `localStorage`.
 *  - iOS app: iOS may evict a web view's localStorage, so values live in native
 *    storage instead — secrets in the Keychain, the rest in UserDefaults. They
 *    are read into memory once by `hydrateStore()` before the app renders, and
 *    written through on change.
 */
import { Preferences } from '@capacitor/preferences'
import { isNative, NexusNative } from './native'

export const KEYS = {
  dashboard: 'nexus.dashboard.v1',
  googleClientId: 'nexus.google.clientId',
  googleTokens: 'nexus.google.tokens',
  googleRefreshTokens: 'nexus.google.refreshTokens',
  anthropicKey: 'nexus.anthropic.key',
} as const

const SECRETS: string[] = [
  KEYS.googleTokens,
  KEYS.googleRefreshTokens,
  KEYS.anthropicKey,
]
const INSTALLED_KEY = 'nexus.installed'

const cache = new Map<string, string>()

/** Load native storage into memory. Must finish before anything calls kvGet. */
export async function hydrateStore(): Promise<void> {
  if (!isNative) return

  // Keychain items outlive an uninstall; a fresh install must start clean.
  const { value: installed } = await Preferences.get({ key: INSTALLED_KEY })
  if (!installed) {
    for (const key of SECRETS) await NexusNative.secureRemove({ key })
    await Preferences.set({ key: INSTALLED_KEY, value: '1' })
  }

  for (const key of Object.values(KEYS)) {
    const { value } = SECRETS.includes(key)
      ? await NexusNative.secureGet({ key })
      : await Preferences.get({ key })
    if (value != null) cache.set(key, value)
  }
}

/** May throw in browsers that block storage. */
export function kvGet(key: string): string | null {
  if (!isNative) return localStorage.getItem(key)
  return cache.get(key) ?? null
}

/** Store a value, or remove it when `value` is null. May throw in browsers. */
export function kvSet(key: string, value: string | null): void {
  if (!isNative) {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
    return
  }
  if (value === null) cache.delete(key)
  else cache.set(key, value)

  const store = SECRETS.includes(key)
    ? value === null
      ? NexusNative.secureRemove({ key })
      : NexusNative.secureSet({ key, value })
    : value === null
      ? Preferences.remove({ key })
      : Preferences.set({ key, value })
  store.catch((e) => console.error(`Could not save ${key}`, e))
}
