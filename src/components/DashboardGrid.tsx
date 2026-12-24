import type { DashboardTab, TileCustom } from '../lib/types'
import { useIsPhone } from '../lib/hooks'
import { Tile } from './Tile'

interface DashboardGridProps {
  tab: DashboardTab
  onAdd: (index: number) => void
  onRemove: (index: number) => void
  onUpdate: (
    index: number,
    patch: { config?: Record<string, unknown>; custom?: TileCustom },
  ) => void
  onMove: (from: number, to: number) => void
}

export function DashboardGrid({
  tab,
  onAdd,
  onRemove,
  onUpdate,
  onMove,
}: DashboardGridProps) {
  const phone = useIsPhone()
  // Phone: a single-column feed of the filled tiles, in grid order. Moving a
  // tile up/down swaps it with its neighbour in the feed.
  if (phone) {
    const filled = tab.tiles.flatMap((instance, i) => (instance ? [i] : []))
    const firstEmpty = tab.tiles.indexOf(null)
    return (
      <div className="grid grid--feed">
        {filled.length === 0 && (
          <p className="grid__empty">This tab is empty. Add your first widget below.</p>
        )}
        {filled.map((i, pos) => (
          <Tile
            key={tab.tiles[i]!.id}
            index={i}
            instance={tab.tiles[i]}
            onAdd={onAdd}
            onRemove={onRemove}
            onUpdate={onUpdate}
            onMove={onMove}
            feed={{ prev: filled[pos - 1], next: filled[pos + 1] }}
          />
        ))}
        {firstEmpty !== -1 && (
          <button className="grid__add" onClick={() => onAdd(firstEmpty)}>
            + Add widget
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="grid">
      {tab.tiles.map((instance, i) => (
        <Tile
          key={instance?.id ?? `empty-${i}`}
          index={i}
          instance={instance}
          onAdd={onAdd}
          onRemove={onRemove}
          onUpdate={onUpdate}
          onMove={onMove}
        />
      ))}
    </div>
  )
}
