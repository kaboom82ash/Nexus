/**
 * Google sign-in for the iOS app.
 *
 * Google refuses OAuth inside embedded web views, so the browser flow in
 * gmail.ts can't work there. This is Google's flow for installed apps instead:
 * the system sign-in sheet + PKCE, using an OAuth client of type "iOS" (which
 * has no secret). It yields a refresh token, so the app stays signed in.
 */
import { googleFetch, NexusNative } from './native'
import { KEYS, kvGet, kvSet } from './kv'

const CLIENT_SUFFIX = '.apps.googleusercontent.com'

export interface NativeToken {
  token: string
  expiresInSec: number
}

interface TokenEndpointResponse {
  access_token?: string
  expires_in?: number
  refresh_token?: string
  scope?: string
  error?: string
  error_description?: string
}

// Refresh tokens keyed by the scope they were granted for.
function loadRefreshTokens(): Record<string, string> {
  try {
    return JSON.parse(kvGet(KEYS.googleRefreshTokens) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
}

function setRefreshToken(scope: string, token: string | null): void {
  const all = loadRefreshTokens()
  if (token) all[scope] = token
  else delete all[scope]
  kvSet(KEYS.googleRefreshTokens, Object.keys(all).length ? JSON.stringify(all) : null)
}

async function tokenRequest(
  params: Record<string, string>,
): Promise<{ ok: boolean; data: TokenEndpointResponse }> {
  const res = await googleFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  })
  const data = (await res.json().catch(() => ({}))) as TokenEndpointResponse
  return { ok: res.ok && !!data.access_token, data }
}

function toToken(data: TokenEndpointResponse): NativeToken {
  return { token: data.access_token!, expiresInSec: data.expires_in ?? 3600 }
}

/**
 * Get a new access token without UI. Returns null when the user has to sign in
 * (never did, or access was revoked); throws on network/server trouble.
 */
export async function refreshNativeToken(
  clientId: string,
  scope: string,
): Promise<NativeToken | null> {
  const refreshToken = loadRefreshTokens()[scope]
  if (!refreshToken) return null
  const { ok, data } = await tokenRequest({
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  })
  // Signed out (or re-signed in) while the request was in flight.
  if (loadRefreshTokens()[scope] !== refreshToken) return null
  if (ok) return toToken(data)
  if (data.error === 'invalid_grant') {
    setRefreshToken(scope, null)
    return null
  }
  throw new Error(data.error_description || data.error || 'Google token refresh failed')
}

/** Show the system sign-in sheet and exchange the result for tokens. */
export async function signInNative(clientId: string, scope: string): Promise<NativeToken> {
  if (!clientId.endsWith(CLIENT_SUFFIX)) {
    throw new Error(`Client ID should end in ${CLIENT_SUFFIX}`)
  }
  // iOS clients redirect to their own ID with the parts reversed.
  const callbackScheme = `com.googleusercontent.apps.${clientId.slice(0, -CLIENT_SUFFIX.length)}`
  const redirectUri = `${callbackScheme}:/oauth2redirect`
  const { verifier, challenge } = await NexusNative.createPkce()
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  authUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
  }).toString()

  const { url } = await NexusNative.authenticate({
    url: authUrl.toString(),
    callbackScheme,
  })
  const result = new URLSearchParams(url.split('?')[1]?.split('#')[0] ?? '')
  if (result.get('state') !== state) throw new Error('Sign-in response did not match')
  const code = result.get('code')
  if (!code) throw new Error(result.get('error') || 'Authorization failed')

  const { ok, data } = await tokenRequest({
    client_id: clientId,
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
  })
  if (!ok) throw new Error(data.error_description || data.error || 'Authorization failed')
  // Google lets people untick individual permissions on the consent screen.
  if (data.scope && !data.scope.split(' ').includes(scope)) {
    throw new Error('Gmail permission was not granted')
  }
  if (data.refresh_token) setRefreshToken(scope, data.refresh_token)
  return toToken(data)
}

/** Forget all refresh tokens; returns them so the caller can revoke them. */
export function clearRefreshTokens(): string[] {
  const all = Object.values(loadRefreshTokens())
  kvSet(KEYS.googleRefreshTokens, null)
  return all
}

export async function revokeNativeToken(token: string): Promise<void> {
  await googleFetch('https://oauth2.googleapis.com/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }).toString(),
  })
}
