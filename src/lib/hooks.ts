import { useEffect, useRef, useSyncExternalStore } from 'react'
import { isNative } from './native'

// Narrow screens, plus phones held sideways.
const PHONE_QUERY = '(max-width: 700px), (max-height: 500px) and (pointer: coarse)'
const phoneMedia = window.matchMedia(PHONE_QUERY)

/** True when the single-column phone layout should be used. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      phoneMedia.addEventListener('change', onChange)
      return () => phoneMedia.removeEventListener('change', onChange)
    },
    () => phoneMedia.matches,
  )
}

const RESUME_AFTER_MS = 30_000

/**
 * iOS suspends timers while the app is in the background, so interval-driven
 * widgets would show old data on return. Calls `refresh` when the app comes
 * back after a while. No-op in browsers.
 */
export function useRefreshOnResume(refresh: () => void): void {
  const latest = useRef(refresh)
  useEffect(() => {
    latest.current = refresh
  })
  useEffect(() => {
    if (!isNative) return
    let hiddenAt: number | null = null
    const onChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now()
      } else if (hiddenAt !== null) {
        if (Date.now() - hiddenAt > RESUME_AFTER_MS) latest.current()
        hiddenAt = null
      }
    }
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
}
