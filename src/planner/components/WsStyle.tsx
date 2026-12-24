import { store } from '../store'
import { ColorSwatch } from '../ui'
import { PROJECT_COLORS, type Workstream } from '../types'

/** A workstream's tile colour: its own, else its project's. */
export function wsColor(ws: Pick<Workstream, 'color' | 'projectId'>, projectColor?: string): string {
  return ws.color || projectColor || store.get('projects', ws.projectId)?.color || '#6366f1'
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
      <ColorSwatch className="wscolors__custom" value={ws.color || projectColor} onChange={(v) => set(v)} label="Any colour" />
    </div>
  )
}
