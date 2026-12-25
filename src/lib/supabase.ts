import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { isNative, NATIVE_REDIRECT, signInSheet } from './native'

/**
 * The one Supabase connection the whole app shares: the sign-in screen, the
 * planner's sync and the device-setup sync all use it, so signing in once
 * signs in everywhere.
 *
 * Only the project URL and the public "anon" (publishable) key are ever used
 * in the browser. Never paste the service-role key here.
 */

const URL_KEY = 'nexus.supabase.url'
const KEY_KEY = 'nexus.supabase.anonKey'

export function getSupabaseConfig(): { url: string; key: string } {
  const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? ''
  const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? ''
  let url = envUrl.trim()
  let key = envKey.trim()
  try {
    url = url || (localStorage.getItem(URL_KEY) ?? '').trim()
    key = key || (localStorage.getItem(KEY_KEY) ?? '').trim()
  } catch {
    /* ignore */
  }
  return { url, key }
}

export function storeSupabaseConfig(url: string, key: string): void {
  localStorage.setItem(URL_KEY, url.trim())
  localStorage.setItem(KEY_KEY, key.trim())
  client = null
}

export function looksLikeServiceKey(key: string): boolean {
  // Legacy JWT keys carry the role in their payload; new keys use a prefix.
  if (key.startsWith('sb_secret_')) return true
  try {
    const payload = JSON.parse(atob(key.split('.')[1] ?? ''))
    return payload?.role === 'service_role'
  } catch {
    return false
  }
}

let client: SupabaseClient | null = null
export function getSupabase(): SupabaseClient | null {
  const { url, key } = getSupabaseConfig()
  if (!url || !key) return null
  if (!client) {
    client = createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  }
  return client
}

/** Where Google (via Supabase) sends the browser back to after sign-in. */
export function authRedirectUrl(): string {
  return window.location.origin + window.location.pathname
}

export async function signInWithGoogle(): Promise<void> {
  const c = getSupabase()
  if (!c) throw new Error('Supabase is not set up for this site.')
  if (isNative) {
    // Google refuses to sign in inside a web view: use the system sheet.
    const { data, error } = await c.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: NATIVE_REDIRECT, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } },
    })
    if (error) throw error
    const back = await signInSheet(data.url)
    const access_token = back.get('access_token')
    const refresh_token = back.get('refresh_token')
    if (!access_token || !refresh_token) throw new Error(back.get('error_description') || back.get('error') || 'Sign-in did not finish')
    const { error: failed } = await c.auth.setSession({ access_token, refresh_token })
    if (failed) throw failed
    return
  }
  const { error } = await c.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: authRedirectUrl(), queryParams: { prompt: 'select_account' } },
  })
  if (error) throw error
}

export async function signInWithEmail(email: string): Promise<void> {
  const c = getSupabase()
  if (!c) throw new Error('Supabase is not set up for this site.')
  const { error } = await c.auth.signInWithOtp({ email, options: { emailRedirectTo: authRedirectUrl() } })
  if (error) throw error
}
