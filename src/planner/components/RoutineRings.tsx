import { useState } from 'react'
import { createPortal } from 'react-dom'
import { usePlanner } from '../store'
import { RoutineDialog } from './RoutineDialog'
import { RING_WINDOW_LABEL, projectRoutines, routineProgress, toggleRoutineNow } from '../routines'
import type { RoutineItem } from '../types'

const CAD_SHORT = { daily: 'D', weekly: 'W', monthly: 'M', yearly: 'Y' } as const
const CAD_NAME = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' } as const

/** One ring: filled share = ticks in the recent window; a check in the middle when this period is done. */
export function RoutineRing({ item, color, size = 46, onClick, readOnly }: { item: RoutineItem; color: string; size?: number; onClick?: () => void; readOnly?: boolean }) {
  const { done, of, current, state, missed } = routineProgress(item)
  const r = size / 2 - 4
  const c = 2 * Math.PI * r
  const v = of ? done / of : 0
  return (
    <span
      role={readOnly ? undefined : 'button'}
      tabIndex={readOnly ? undefined : 0}
      className={`rring rring--${item.cadence} ${current ? 'is-now' : 'is-todo'} ${state === 'doing' ? 'is-doing' : ''}`}
      title={`${item.title} · ${CAD_NAME[item.cadence]} · ${current ? 'done this period' : 'needs doing'}\n${done} of ${of} done (${RING_WINDOW_LABEL[item.cadence]})${missed ? `\n${missed} earlier one${missed > 1 ? 's' : ''} still open` : ''}${item.estimateHours ? `\n${item.estimateHours}h each time` : ''}\n${onClick ? 'Click to open' : current ? 'Done this period, click to undo' : 'Click to tick for this period'}`}
      aria-label={`${CAD_NAME[item.cadence]} routine ${item.title}: ${current ? 'done' : 'needs doing'} this period, ${done} of ${of} done`}
      onClick={(e) => {
        if (readOnly) return
        e.stopPropagation()
        if (onClick) onClick()
        else toggleRoutineNow(item)
      }}
      onKeyDown={(e) => {
        if (readOnly || (e.key !== 'Enter' && e.key !== ' ')) return
        e.preventDefault()
        e.stopPropagation()
        if (onClick) onClick()
        else toggleRoutineNow(item)
      }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--bg-elev-2)" strokeWidth={5} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill={current ? `${color}33` : 'none'}
          stroke={color}
          strokeWidth={5}
          strokeLinecap="round"
          strokeDasharray={`${c * v} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
        {/* The cadence letter sits in the middle: D, W, M or Y. */}
        <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="rring__txt">
          {CAD_SHORT[item.cadence]}
        </text>
      </svg>
      <span className={`rring__badge ${current ? 'is-done' : 'is-due'}`} aria-hidden>
        {current ? '✓' : '!'}
      </span>
      {missed > 0 && <span className="rring__missed">+{missed}</span>}
      <span className="rring__label">
        {item.prompt ? '✨ ' : ''}
        {item.title}
      </span>
    </span>
  )
}

/** Every routine of a project as a row of rings. */
export function RoutineRings({ projectId, color, max = 8, size, readOnly }: { projectId: string; color: string; max?: number; size?: number; /** Rings only show progress; clicks pass through. */ readOnly?: boolean }) {
  usePlanner()
  const [open, setOpen] = useState<string | null>(null)
  const items = projectRoutines(projectId)
  if (!items.length) return null
  return (
    <div className="rrings" onClick={readOnly ? undefined : (e) => e.stopPropagation()}>
      {items.slice(0, max).map((i) => (
        <RoutineRing key={i.id} item={i} color={color} size={size} onClick={() => setOpen(i.id)} readOnly={readOnly} />
      ))}
      {items.length > max && <span className="rrings__more">+{items.length - max}</span>}
      {/* Portal: rings sit inside clickable cards, a dialog can't live inside a button. */}
      {open && createPortal(<RoutineDialog itemId={open} onClose={() => setOpen(null)} />, document.body)}
    </div>
  )
}
