import { useId } from 'react'

/**
 * Line icons on a 24px grid, stroked in the logo's cyan → blue → pink.
 * Used by the phone's bottom bar and the sidebar menu.
 */
const ICONS = {
  today: (
    <>
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" />
    </>
  ),
  list: <path d="M3.5 6.2l1.6 1.6 2.9-3.1M3.5 13l1.6 1.6L8 11.5M3.8 19.5h3.4M11.8 6.3h8.7M11.8 13h8.7M11.8 19.5h8.7" />,
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="3.6" />
      <path d="M3.5 10h17M8 2.9v3.9M16 2.9v3.9M8 14.2h.01M12 14.2h.01M16 14.2h.01M8 17.2h.01M12 17.2h.01" />
    </>
  ),
  dashboard: (
    <>
      <rect x="3.5" y="3.5" width="7.2" height="9" rx="2.2" />
      <rect x="13.3" y="3.5" width="7.2" height="5.4" rx="2.2" />
      <rect x="3.5" y="15.1" width="7.2" height="5.4" rx="2.2" />
      <rect x="13.3" y="11.5" width="7.2" height="9" rx="2.2" />
    </>
  ),
  timeline: <path d="M3.5 5.5h17M3.5 18.5h17M5 10h7.5M9 14h9.5M5 8.4v3.2M12.5 8.4v3.2M9 12.4v3.2M18.5 12.4v3.2" />,
  routines: (
    <>
      <path d="M4.5 10.5A7.8 7.8 0 0 1 18 6.3l1.5 1.4" />
      <path d="M19.5 3.8v3.9h-3.9" />
      <path d="M19.5 13.5A7.8 7.8 0 0 1 6 17.7l-1.5-1.4" />
      <path d="M4.5 20.2v-3.9h3.9" />
    </>
  ),
  bell: (
    <>
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.6 2H4.4z" />
      <path d="M10 21h4" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="3.2" />
      <path d="M3.8 7l8.2 6 8.2-6" />
    </>
  ),
  bookmark: <path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4.4-6.5 4.4v-16a1 1 0 0 1 1-1z" />,
  folder: <path d="M3.5 7.2a2 2 0 0 1 2-2h4l2 2.3h7a2 2 0 0 1 2 2v8.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />,
  contacts: (
    <>
      <circle cx="12" cy="8.3" r="4" />
      <path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.1" />
      <path d="M12 2.8v2.5M12 18.7v2.5M2.8 12h2.5M18.7 12h2.5M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M5.5 18.5l1.8-1.8M16.7 7.3l1.8-1.8" />
      <circle cx="12" cy="12" r="6.4" />
    </>
  ),
  sparkle: <path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9zM18.5 16l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />,
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5v3.5M8.5 21h7" />
    </>
  ),
  now: <path d="M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM10 8.5v7l5.5-3.5z" />,
  add: <path d="M12 5v14M5 12h14" />,
  media: (
    <>
      <rect x="3" y="5" width="18" height="12.5" rx="3.2" />
      <path d="M10.2 8.6v5.3l4.4-2.65zM7.5 20.5h9" />
    </>
  ),
  news: (
    <>
      <path d="M5.5 4.5h12a1.5 1.5 0 0 1 1.5 1.5v12.5a2 2 0 0 1-2 2H6a2.5 2.5 0 0 1-2.5-2.5V8.5h2" />
      <path d="M5.5 4.5V18a2 2 0 0 1-2 2M8.5 8.5h7M8.5 12h7M8.5 15.5h4.5" />
    </>
  ),
  tools: <path d="M14.5 6.5a4 4 0 0 0-5.3 5L4 16.7a1.8 1.8 0 0 0 2.5 2.5l5.2-5.2a4 4 0 0 0 5-5.3l-2.4 2.4-2.2-.4-.4-2.2zM17 15.5l3.5 3.5M15.5 17l1.5-1.5" />,
}

export type LineIconName = keyof typeof ICONS

export function LineIcon({ name, className = 'licon', plain }: { name: LineIconName; className?: string; plain?: boolean }) {
  // Each SVG gets its own gradient id: a shared id breaks once the first copy is hidden.
  const id = `lg${useId().replace(/:/g, '')}`
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      {!plain && (
        <defs>
          <linearGradient id={id} x1="4" y1="2" x2="20" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="var(--neon-1, #7df9ff)" />
            <stop offset=".5" stopColor="var(--neon-2, #5b8cff)" />
            <stop offset="1" stopColor="var(--neon-3, #e04dff)" />
          </linearGradient>
        </defs>
      )}
      <g stroke={plain ? 'currentColor' : `url(#${id})`}>{ICONS[name]}</g>
    </svg>
  )
}
