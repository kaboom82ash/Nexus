import { usePlanner } from '../store'
import { RING_WINDOW_LABEL, projectRoutines, routineProgress, toggleRoutineNow } from '../routines'
import type { RoutineItem } from '../types'

const CAD_SHORT = { daily: 'D', weekly: 'W', monthly: 'M' } as const

/** One ring: filled share = ticks in the recent window; a check in the middle when this period is done. */
export function RoutineRing({ item, color, size = 46, onClick }: { item: RoutineItem; color: string; size?: number; onClick?: () => void }) {
  const { done, of, current } = routineProgress(item)
  const r = size / 2 - 4
  const c = 2 * Math.PI * r
  const v = of ? done / of : 0
  return (
    <span
      role="button"
      tabIndex={0}
      className={`rring ${current ? 'is-now' : ''}`}
      title={`${item.title} · ${item.cadence}\n${done} of ${of} done (${RING_WINDOW_LABEL[item.cadence]})\n${current ? 'Done this period, click to undo' : 'Click to tick for this period'}`}
      aria-label={`${item.title}: ${done} of ${of} done, ${current ? 'done' : 'not done'} this period`}
      onClick={(e) => {
        e.stopPropagation()
        if (onClick) onClick()
        else toggleRoutineNow(item)
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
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
        <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="rring__txt">
          {current ? '✓' : `${done}/${of}`}
        </text>
      </svg>
      <span className="rring__label">
        <span className="rring__cad">{CAD_SHORT[item.cadence]}</span>
        {item.prompt ? '✨ ' : ''}
        {item.title}
      </span>
    </span>
  )
}

/** Every routine of a project as a row of rings. */
export function RoutineRings({ projectId, color, max = 8, size }: { projectId: string; color: string; max?: number; size?: number }) {
  usePlanner()
  const items = projectRoutines(projectId)
  if (!items.length) return null
  return (
    <div className="rrings" onClick={(e) => e.stopPropagation()}>
      {items.slice(0, max).map((i) => (
        <RoutineRing key={i.id} item={i} color={color} size={size} />
      ))}
      {items.length > max && <span className="rrings__more">+{items.length - max}</span>}
    </div>
  )
}
