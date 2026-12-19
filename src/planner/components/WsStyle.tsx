import { store } from '../store'
import { PROJECT_COLORS, type Workstream } from '../types'

/** A workstream's tile colour: its own, else its project's. */
export function wsColor(ws: Pick<Workstream, 'color' | 'projectId'>, projectColor?: string): string {
  return ws.color || projectColor || store.get('projects', ws.projectId)?.color || '#6366f1'
}

/** Star toggle: starred workstreams sort to the top. */
export function WsStar({ ws, className = '' }: { ws: Workstream; className?: string }) {
  return (
    <button
      type="button"
      className={`wsstar ${ws.starred ? 'is-on' : ''} ${className}`}
      title={ws.starred ? 'Starred: shows first. Click to unstar' : 'Star: show this workstream first'}
      aria-label={ws.starred ? `Unstar ${ws.name}` : `Star ${ws.name}`}
      aria-pressed={!!ws.starred}
      onClick={(e) => {
        e.stopPropagation()
        e.preventDefault()
        store.patch('workstreams', ws.id, { starred: !ws.starred }, ws.starred ? `Unstarred ${ws.name}` : `Starred ${ws.name}`)
      }}
    >
      {ws.starred ? '★' : '☆'}
    </button>
  )
}

/** Colour swatches for a workstream's tile, with "same as project". */
export function WsColorPicker({ ws, projectColor }: { ws: Workstream; projectColor: string }) {
  const set = (color: string | null) => store.patch('workstreams', ws.id, { color }, 'Changed workstream colour')
  return (
    <div className="wscolors" role="radiogroup" aria-label="Workstream colour">
      <button
        type="button"
        role="radio"
        aria-checked={!ws.color}
        className={`wscolors__sw wscolors__sw--proj ${!ws.color ? 'is-on' : ''}`}
        style={{ background: projectColor }}
        title="Same as the project"
        onClick={(e) => {
          e.stopPropagation()
          set(null)
        }}
      >
        P
      </button>
      {PROJECT_COLORS.map((c) => (
        <button
          type="button"
          role="radio"
          aria-checked={ws.color === c}
          key={c}
          className={`wscolors__sw ${ws.color === c ? 'is-on' : ''}`}
          style={{ background: c }}
          title={c}
          aria-label={`Colour ${c}`}
          onClick={(e) => {
            e.stopPropagation()
            set(c)
          }}
        />
      ))}
      <label className="wscolors__custom" title="Any colour">
        <input
          type="color"
          value={ws.color || projectColor}
          onChange={(e) => set(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          aria-label="Pick any colour"
        />
      </label>
    </div>
  )
}
