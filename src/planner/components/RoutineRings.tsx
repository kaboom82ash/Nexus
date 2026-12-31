import { routineAutomation } from './AutoBadge'
import { modelLabel } from '../claude'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { newId, store, usePlanner } from '../store'
import { periodKey, todayStr } from '../dates'
import { RoutineDialog } from './RoutineDialog'
import { RING_WINDOW_LABEL, checkFor, stepProgress, projectRoutines, routineProgress, toggleRoutineNow, workstreamRoutineProgress, workstreamRoutines } from '../routines'
import type { RoutineItem } from '../types'

const CAD_SHORT = { daily: 'D', weekly: 'W', monthly: 'M', quarterly: 'Q', yearly: 'Y' } as const
const CAD_NAME = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' } as const

/** One ring: filled share = ticks in the recent window; a check in the middle when this period is done. */
export function RoutineRing({ item, color, size = 46, onClick, readOnly }: { item: RoutineItem; color: string; size?: number; onClick?: () => void; readOnly?: boolean }) {
  const { done, of, current, state, missed } = routineProgress(item)
  const r = size / 2 - 4
  const c = 2 * Math.PI * r
  const v = of ? done / of : 0
  const sp = item.steps?.length ? stepProgress(item, checkFor(item.id, periodKey(item.cadence))) : null
  const auto = routineAutomation(item)
  return (
    <span
      role={readOnly ? undefined : 'button'}
      tabIndex={readOnly ? undefined : 0}
      className={`rring rring--${item.cadence} ${current ? 'is-now' : 'is-todo'} ${state === 'doing' ? 'is-doing' : ''}`}
      title={`${item.title} · ${CAD_NAME[item.cadence]} · ${current ? 'done this period' : 'needs doing'}\n${done} of ${of} done (${RING_WINDOW_LABEL[item.cadence]})${missed ? `\n${missed} earlier one${missed > 1 ? 's' : ''} still open` : ''}${sp ? `\nSteps this period: ${sp.done} of ${sp.of}` : ''}${item.estimateHours ? `\n${item.estimateHours}h each time` : ''}${auto ? `\n⚙ Automated with Claude (${modelLabel(auto.model)})` : ''}\n${onClick ? 'Click to open' : current ? 'Done this period, click to undo' : 'Click to tick for this period'}`}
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
      {auto && (
        <span className="rring__auto" aria-label={`Automated with Claude (${modelLabel(auto.model)})`}>
          ⚙
        </span>
      )}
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

/**
 * One ring for a workstream's routines: the filled share is ticks done in
 * their recent windows; the middle shows how many are due now (✓ when none).
 * A workstream with no routines gets an empty ring.
 */
export function WsRoutineRing({ wsId, color, size = 26, onClick }: { wsId: string; color: string; size?: number; onClick?: () => void }) {
  usePlanner()
  const { items, done, of, due, missed } = workstreamRoutineProgress(wsId)
  const r = size / 2 - 3
  const c = 2 * Math.PI * r
  const v = of ? done / of : 0
  const empty = !items.length
  const tip = empty
    ? 'No routines yet for this workstream'
    : `${items.length} routine${items.length > 1 ? 's' : ''}: ${due ? `${due} still to do this period` : 'all done this period'}${missed ? `, ${missed} missed still open` : ''}\n${done} of ${of} done recently\n${items.map((i) => `· ${i.title} (${i.cadence})`).join('\n')}`
  const Tag = onClick ? 'button' : 'span'
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      className={`wsring ${empty ? 'is-empty' : due ? 'is-due' : 'is-done'}`}
      title={tip}
      aria-label={empty ? 'No routines' : `Routines: ${due} to do, ${done} of ${of} done recently`}
      onClick={
        onClick
          ? (e: React.MouseEvent) => {
              e.stopPropagation()
              e.preventDefault()
              onClick()
            }
          : undefined
      }
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={empty ? 'var(--text-faint)' : 'var(--bg-elev-2)'} strokeWidth={empty ? 2 : 3.5} strokeDasharray={empty ? '3 3' : undefined} />
        {!empty && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill={due ? 'none' : `${color}33`}
            stroke={color}
            strokeWidth={3.5}
            strokeLinecap="round"
            strokeDasharray={`${c * v} ${c}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        )}
        <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="wsring__txt">
          {empty ? '' : due ? due : '✓'}
        </text>
      </svg>
    </Tag>
  )
}

const CADENCES = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'] as const

/** A workstream's routines as rings, with a quick way to add one. */
export function WsRoutineRings({ wsId, color, size = 40, summary = true }: { wsId: string; color: string; size?: number; /** Show the workstream's overall ring first. */ summary?: boolean }) {
  const p = usePlanner()
  const ws = p.get('workstreams', wsId)
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState('')
  const [cadence, setCadence] = useState<(typeof CADENCES)[number]>('weekly')
  if (!ws) return null
  const items = workstreamRoutines(wsId)
  const add = () => {
    const t = title.trim()
    if (!t) return
    store.put(
      'routineItems',
      {
        id: newId(),
        updatedAt: new Date().toISOString(),
        projectId: ws.projectId,
        workstreamId: wsId,
        cadence,
        section: 'core',
        title: t,
        sortOrder: p.list('routineItems').filter((r) => r.projectId === ws.projectId).length,
        startDate: todayStr(),
      },
      `Added routine ${t}`,
    )
    setTitle('')
    setAdding(false)
  }
  return (
    <div className={`wsrings ${summary ? '' : 'wsrings--compact'}`} onClick={(e) => e.stopPropagation()}>
      {summary && <WsRoutineRing wsId={wsId} color={color} size={size} />}
      {items.map((i) => (
        <RoutineRing key={i.id} item={i} color={color} size={size} onClick={() => setOpen(i.id)} />
      ))}
      {!items.length && !adding && <span className="small dim">No routines yet.</span>}
      {adding ? (
        <span className="wsrings__add">
          <input
            autoFocus
            placeholder="Routine, e.g. Review inbox"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') add()
              if (e.key === 'Escape') setAdding(false)
            }}
          />
          <select value={cadence} onChange={(e) => setCadence(e.target.value as (typeof CADENCES)[number])} aria-label="How often">
            {CADENCES.map((c) => (
              <option key={c} value={c}>
                {c[0].toUpperCase() + c.slice(1)}
              </option>
            ))}
          </select>
          <button className="btn btn--sm btn--primary" disabled={!title.trim()} onClick={add}>
            Add
          </button>
          <button className="btn btn--sm btn--ghost" onClick={() => setAdding(false)}>
            Cancel
          </button>
        </span>
      ) : (
        <button className="btn btn--sm btn--ghost wsrings__addbtn" onClick={() => setAdding(true)} title="Add a routine to this workstream">
          + Routine
        </button>
      )}
      {open && createPortal(<RoutineDialog itemId={open} onClose={() => setOpen(null)} />, document.body)}
    </div>
  )
}
