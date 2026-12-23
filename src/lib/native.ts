/**
 * Bridge to the iOS app shell (see `ios/`). In a normal browser `isNative` is
 * false and nothing in here is called.
 */
import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core'

export const isNative = Capacitor.isNativePlatform()

/** Implemented in ios/App/App/NexusNativePlugin.swift. */
interface NexusNativePlugin {
  /** Read a Keychain item; `value` is absent when there is none. */
  secureGet(opts: { key: string }): Promise<{ value?: string }>
  secureSet(opts: { key: string; value: string }): Promise<void>
  secureRemove(opts: { key: string }): Promise<void>
  /** Random PKCE verifier and its S256 challenge. */
  createPkce(): Promise<{ verifier: string; challenge: string }>
  /** Run the system sign-in sheet; resolves with the redirect URL. */
  authenticate(opts: { url: string; callbackScheme: string }): Promise<{ url: string }>
}

export const NexusNative = registerPlugin<NexusNativePlugin>('NexusNative')

/**
 * `fetch` for Google endpoints. The app's page origin (`capacitor://localhost`)
 * can't be registered with Google, so in the app these requests go through the
 * native HTTP stack, where CORS doesn't apply.
 */
export async function googleFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Response> {
  if (!isNative) return fetch(url, init)
  const res = await CapacitorHttp.request({
    url,
    method: init.method ?? 'GET',
    headers: init.headers ?? {},
    ...(init.body === undefined ? {} : { data: init.body }),
    connectTimeout: 30_000,
    readTimeout: 30_000,
  })
  const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data)
  // Response forbids a body on these statuses.
  const empty = res.status === 204 || res.status === 304
  return new Response(empty ? null : body, { status: res.status })
}

/** Offer text as a file through the iOS share sheet (Files, AirDrop, Mail…). */
export async function shareTextFile(name: string, text: string): Promise<void> {
  const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'),
    import('@capacitor/share'),
  ])
  const { uri } = await Filesystem.writeFile({
    path: name,
    data: text,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  })
  try {
    await Share.share({ files: [uri] })
  } catch (e) {
    // Dismissing the sheet rejects too; that isn't a failure.
    if (!/cancel/i.test(e instanceof Error ? e.message : '')) throw e
  }
}
