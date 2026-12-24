/**
 * Makes `localStorage` safe to rely on inside the iPhone app.
 *
 * iOS may clear a web view's localStorage, and it is no place for keys. In the
 * app, `window.localStorage` is replaced with an object that behaves the same
 * but also saves every change natively: secrets only in the Keychain, the rest
 * in app preferences (and the real localStorage, which the digest's iframe
 * reads). `setUpNativeStorage` restores it all before the app starts.
 */
import { Preferences } from '@capacitor/preferences'
import { NexusNative } from './native'

const INSTALLED_KEY = 'nexus.installed'

const isSecret = (key: string) =>
  key === 'nexus.google.tokens' || key === 'nexus.anthropic.key' || /^sb-.+-auth-token/.test(key)

// One native write per key at a time, always of the newest value: the planner
// saves its whole data set on every change.
const waiting = new Map<string, string | null>()
const writing = new Set<string>()

async function save(key: string, value: string | null): Promise<void> {
  waiting.set(key, value)
  if (writing.has(key)) return
  writing.add(key)
  try {
    while (waiting.has(key)) {
      const v = waiting.get(key) ?? null
      waiting.delete(key)
      if (isSecret(key)) await (v === null ? NexusNative.secureRemove({ key }) : NexusNative.secureSet({ key, value: v }))
      else await (v === null ? Preferences.remove({ key }) : Preferences.set({ key, value: v }))
    }
  } catch (e) {
    console.error(`Could not save ${key}`, e)
  } finally {
    writing.delete(key)
  }
}

export async function setUpNativeStorage(): Promise<void> {
  const real = window.localStorage
  const { value: installed } = await Preferences.get({ key: INSTALLED_KEY })
  let secrets = new Map(Object.entries((await NexusNative.secureAll()).items ?? {}))
  if (!installed) {
    // Keychain items outlive an uninstall; a fresh install starts clean.
    for (const key of secrets.keys()) await NexusNative.secureRemove({ key })
    secrets = new Map()
    await Preferences.set({ key: INSTALLED_KEY, value: '1' })
  }

  const { keys } = await Preferences.keys()
  const values = await Promise.all(keys.map((key) => Preferences.get({ key })))
  // Preferences are the record: drop leftovers so removed keys stay removed.
  real.clear()
  keys.forEach((key, i) => {
    const { value } = values[i]
    if (value !== null && key !== INSTALLED_KEY) put(real, key, value)
  })

  const allKeys = () => [...Object.keys(real), ...secrets.keys()]
  const storage: Storage = {
    get length() {
      return allKeys().length
    },
    key: (i) => allKeys()[i] ?? null,
    getItem: (key) => (isSecret(key) ? secrets.get(key) ?? null : real.getItem(key)),
    setItem(key, v) {
      const value = String(v)
      if (isSecret(key)) secrets.set(key, value)
      else real.setItem(key, value)
      void save(key, value)
    },
    removeItem(key) {
      if (isSecret(key)) secrets.delete(key)
      else real.removeItem(key)
      void save(key, null)
    },
    clear() {
      for (const key of allKeys()) storage.removeItem(key)
    },
  }
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })

  // The digest's iframe writes to the real localStorage; keep those too.
  window.addEventListener('storage', (e) => {
    if (e.storageArea === real && e.key && !isSecret(e.key)) void save(e.key, e.newValue)
  })
}

function put(to: Storage, key: string, value: string): void {
  try {
    to.setItem(key, value)
  } catch (e) {
    console.error(`Could not restore ${key}`, e)
    throw e
  }
}
