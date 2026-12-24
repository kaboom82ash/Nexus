/**
 * Bridge to the iPhone app shell (see `ios/`). In a normal browser `isNative`
 * is false and the rest of this file is unused.
 */
import { Capacitor, CapacitorHttp, registerPlugin, SystemBars, SystemBarsStyle } from '@capacitor/core'

export const isNative = Capacitor.isNativePlatform()

/** Implemented in ios/App/App/NexusNativePlugin.swift. */
interface NexusNativePlugin {
  /** Every Keychain item this app holds. */
  secureAll(): Promise<{ items?: Record<string, string> }>
  secureSet(opts: { key: string; value: string }): Promise<void>
  secureRemove(opts: { key: string }): Promise<void>
  /** Run the system sign-in sheet; resolves with the redirect URL. */
  authenticate(opts: { url: string; callbackScheme: string }): Promise<{ url: string }>
}

export const NexusNative = registerPlugin<NexusNativePlugin>('NexusNative')

/** Where sign-in returns to. Must be in Supabase's allowed redirect URLs. */
const AUTH_SCHEME = 'io.github.kaboom82ash.nexus'
export const NATIVE_REDIRECT = `${AUTH_SCHEME}://signin`

/** Show the system sign-in sheet and return the values it came back with. */
export async function signInSheet(url: string): Promise<URLSearchParams> {
  const back = await NexusNative.authenticate({ url, callbackScheme: AUTH_SCHEME })
  const [head, hash = ''] = back.url.split('#')
  const out = new URLSearchParams(head.split('?')[1] ?? '')
  new URLSearchParams(hash).forEach((v, k) => out.set(k, v))
  return out
}

/** Offer a file through the iOS share sheet (Files, AirDrop, Mail…). */
export async function shareFile(name: string, blob: Blob): Promise<void> {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'),
    import('@capacitor/share'),
  ])
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error ?? new Error('Could not read the file'))
    r.readAsDataURL(blob)
  })
  const { uri } = await Filesystem.writeFile({
    path: name.replace(/[/\\:]/g, '-') || 'nexus-file',
    data: dataUrl.slice(dataUrl.indexOf(',') + 1),
    directory: Directory.Cache,
  })
  try {
    await Share.share({ files: [uri] })
  } catch (e) {
    // Dismissing the sheet rejects too; that isn't a failure.
    if (!/cancel/i.test(e instanceof Error ? e.message : '')) throw e
  }
}

/**
 * Web views ignore `<a download>`, which is how the app saves every file, so
 * send those files to the share sheet instead.
 */
export function shareDownloads(): void {
  const blobs = new Map<string, Blob>()
  const create = URL.createObjectURL.bind(URL)
  const revoke = URL.revokeObjectURL.bind(URL)
  URL.createObjectURL = (obj: Blob | MediaSource) => {
    const url = create(obj)
    if (obj instanceof Blob) blobs.set(url, obj)
    return url
  }
  URL.revokeObjectURL = (url: string) => {
    blobs.delete(url)
    revoke(url)
  }
  const click = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    const blob = this.hasAttribute('download') ? blobs.get(this.href) : undefined
    if (!blob) return click.call(this)
    shareFile(this.download, blob).catch((e) => alert(e instanceof Error ? e.message : 'Could not share the file'))
  }
}

/**
 * The app's page address (`capacitor://localhost`) can't be registered with
 * Google, so calls to Google's APIs go through the native HTTP stack, where
 * cross-origin rules don't apply. Everything else uses the normal `fetch`.
 */
export function routeGoogleFetch(): void {
  const webFetch = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href)
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.googleapis.com')) return webFetch(input, init)

    const req = new Request(input, init)
    req.signal.throwIfAborted()
    const body = await req.text()
    const res = await CapacitorHttp.request({
      url: url.href,
      method: req.method,
      headers: Object.fromEntries(req.headers),
      ...(body ? { data: body } : {}),
      responseType: 'arraybuffer',
      connectTimeout: 30_000,
      readTimeout: 60_000,
    })
    req.signal.throwIfAborted()
    const headers = new Headers(res.headers)
    const type = (headers.get('content-type') ?? '').toLowerCase()
    // JSON arrives already parsed; anything else as base64.
    const data: BodyInit = type.includes('application/json')
      ? typeof res.data === 'string'
        ? res.data
        : JSON.stringify(res.data)
      : Uint8Array.from(atob(res.data ?? ''), (c) => c.charCodeAt(0))
    // A Response may not have a body on these statuses.
    const empty = res.status === 204 || res.status === 304
    return new Response(empty ? null : data, { status: res.status, headers: { 'content-type': type } })
  }
}

/** Keep the clock and battery readable: dark on the light theme, light on dark. */
export function followThemeInStatusBar(): void {
  const root = document.documentElement
  const apply = () =>
    void SystemBars.setStyle({
      style: root.dataset.theme === 'light' ? SystemBarsStyle.Light : SystemBarsStyle.Dark,
    }).catch(() => {})
  new MutationObserver(apply).observe(root, { attributes: true, attributeFilter: ['data-theme'] })
  apply()
}
