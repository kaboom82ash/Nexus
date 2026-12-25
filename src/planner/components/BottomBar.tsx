import type { View } from '../ui'
import { LineIcon, type LineIconName } from './LineIcon'

const Icon = ({ name }: { name: LineIconName }) => <LineIcon name={name} className="pbottom__icon" plain={name === 'add'} />

/** The bar along the bottom on phones. */
export function BottomBar({ view, go, onAdd }: { view: View['name']; go: (v: View) => void; onAdd: () => void }) {
  const tab = (label: string, icon: LineIconName, to: View, on = view === to.name) => (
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
