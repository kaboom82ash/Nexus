import { useState, type DragEvent } from 'react'

const MIME = 'application/x-nexus-tile'

/**
 * Drag tiles by their grip to reorder them. Dropping on the left or top half
 * of a tile puts the dragged one before it, otherwise after it.
 */
export function useTileDrag<K extends string>(order: K[], onReorder: (order: K[]) => void) {
  const [dragging, setDragging] = useState<K | null>(null)
  const [over, setOver] = useState<{ key: K; after: boolean } | null>(null)

  const end = () => {
    setDragging(null)
    setOver(null)
  }
  const grip = (k: K) => ({
    draggable: true,
    onDragStart: (e: DragEvent<HTMLElement>) => {
      e.dataTransfer.setData(MIME, k)
      e.dataTransfer.effectAllowed = 'move'
      const card = (e.currentTarget as HTMLElement).closest('.ptile')
      if (card) e.dataTransfer.setDragImage(card, 24, 18)
      setDragging(k)
    },
    onDragEnd: end,
  })
  const target = (k: K) => ({
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!e.dataTransfer.types.includes(MIME)) return
      e.preventDefault()
      const r = e.currentTarget.getBoundingClientRect()
      // Wide tiles: decide by the vertical half; narrow ones side by side: by the horizontal half.
      const after = r.width > r.height * 2 ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2
      if (over?.key !== k || over.after !== after) setOver({ key: k, after })
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver((o) => (o?.key === k ? null : o))
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      const from = e.dataTransfer.getData(MIME) as K
      e.preventDefault()
      const after = over?.after ?? false
      end()
      if (!from || from === k || !order.includes(from)) return
      const next = order.filter((x) => x !== from)
      next.splice(next.indexOf(k) + (after ? 1 : 0), 0, from)
      onReorder(next)
    },
  })
  const cls = (k: K) => `${dragging === k ? 'is-dragging' : ''} ${over?.key === k && dragging !== k ? (over.after ? 'is-drop-after' : 'is-drop-before') : ''}`
  return { grip, target, cls, dragging }
}
