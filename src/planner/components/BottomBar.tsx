import type { View } from '../ui'

/** Line icons on a 24px grid, drawn in the logo's cyan-to-pink. */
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
  add: <path d="M12 5v14M5 12h14" />,
}

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg className="pbottom__icon" viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id={`neon-${name}`} x1="4" y1="2" x2="20" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--neon-1)" />
          <stop offset=".5" stopColor="var(--neon-2)" />
          <stop offset="1" stopColor="var(--neon-3)" />
        </linearGradient>
      </defs>
      <g stroke={name === 'add' ? 'currentColor' : `url(#neon-${name})`}>{ICONS[name]}</g>
    </svg>
  )
}

/** The bar along the bottom on phones. */
export function BottomBar({ view, go, onAdd }: { view: View['name']; go: (v: View) => void; onAdd: () => void }) {
  const tab = (label: string, icon: keyof typeof ICONS, to: View, on = view === to.name) => (
    <button onClick={() => go(to)} className={on ? 'is-on' : ''} aria-current={on ? 'page' : undefined}>
      <Icon name={icon} />
      <span>{label}</span>
    </button>
  )
  return (
    <nav className="pbottom" aria-label="Main">
      {tab('Today', 'today', { name: 'today' })}
      {tab('List', 'list', { name: 'master' })}
      <button className="pbottom__add" onClick={onAdd} aria-label="Quick add">
        <Icon name="add" />
      </button>
      {tab('Calendar', 'calendar', { name: 'calendar' })}
      {tab('Dashboard', 'dashboard', { name: 'home' }, ['home', 'project', 'workstream'].includes(view))}
    </nav>
  )
}
