import { useSyncExternalStore } from 'react'

// Narrow screens, plus phones held sideways.
const phoneMedia = window.matchMedia('(max-width: 700px), (max-height: 500px) and (pointer: coarse)')

/** True when dashboard tiles should be a single scrolling column. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      phoneMedia.addEventListener('change', onChange)
      return () => phoneMedia.removeEventListener('change', onChange)
    },
    () => phoneMedia.matches,
  )
}
