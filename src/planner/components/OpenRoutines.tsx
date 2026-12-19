import { useState } from 'react'
import { createPortal } from 'react-dom'
import { store, usePlanner } from '../store'
import { openOccurrences, routineProgress, toggleRoutineNow } from '../routines'
import { formatHours } from '../dates'
import { RoutineDialog } from './RoutineDialog'
import type { RoutineItem } from '../types'

const CAD_ORDER = { daily: 0, weekly: 1, monthly: 2, quarterly: 3, yearly: 4 } as const

/** Routines still to do: this period not done yet, or an earlier one left open. */
export function openRoutines(): { item: RoutineItem; open: number; current: boolean }[] {
  const projects = new Map(store.list('projects').map((p) => [p.id, p]))
  return store
    .list('routineItems')
    .filter((i) => !i.projectId || projects.get(i.projectId)?.status === 'active')
    .map((item) => {
      const pr = routineProgress(item)
      return { item, open: openOccurrences(item).length, current: pr.current }
    })
    .filter((x) => x.open > 0 || !x.current)
    .sort((a, b) => CAD_ORDER[a.item.cadence] - CAD_ORDER[b.item.cadence] || b.open - a.open || a.item.title.localeCompare(b.item.title))
}

/** Open routines; with personalOnly, just the ones not tied to a project (project ones sit on their Home tile). */
export function OpenRoutinesCard({ personalOnly = false }: { personalOnly?: boolean }) {
  usePlanner()
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const rows = openRoutines().filter((r) => !personalOnly || !r.item.projectId)
  if (personalOnly && rows.length === 0) return null
  const projects = new Map(store.list('projects').map((p) => [p.id, p]))
  const hours = rows.reduce((s, r) => s + (r.item.estimateHours ?? 0) * Math.max(1, r.open), 0)
  const shown = all ? rows : rows.slice(0, 8)
  return (
    <section className="pcardsec openr">
      <div className="pcardsec__head">
        <h3>{personalOnly ? '↻ Personal routines to do' : '↻ Open routines'}</h3>
        <span className="chip">{rows.length}</span>
        {hours > 0 && <span className="dim small">about {formatHours(hours)} to catch up</span>}
      </div>
      {rows.length === 0 ? (
        <div className="dim">All routines are done for this period. 🎉</div>
      ) : (
        <ul className="openr__list">
          {shown.map(({ item, open: n }) => {
            const pr = item.projectId ? projects.get(item.projectId) : null
            const missed = Math.max(0, n - (routineProgress(item).current ? 0 : 1))
            return (
              <li key={item.id} className="openr__row">
                <button className="openr__tick" title="Tick this period as done" aria-label={`Tick ${item.title}`} onClick={() => toggleRoutineNow(item)}>
                  ○
                </button>
                <span className="openr__dot" style={{ background: pr?.color ?? 'var(--muted)' }} />
                <button className="openr__title" onClick={() => setOpen(item.id)} title="Open the routine to log notes, hours or output">
                  {item.prompt ? '✨ ' : ''}
                  {item.title}
                </button>
                <span className="dim small">{pr ? `${pr.icon} ${pr.name}` : 'Personal'}</span>
                <span className="chip chip--sm">{item.cadence}</span>
                {missed > 0 && <span className="chip chip--sm danger-text" title="Earlier periods still open">+{missed} missed</span>}
                {item.estimateHours ? <span className="dim small">{formatHours(item.estimateHours)}</span> : null}
              </li>
            )
          })}
        </ul>
      )}
      {rows.length > 8 && (
        <button className="btn btn--sm btn--ghost" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
      {open && createPortal(<RoutineDialog itemId={open} onClose={() => setOpen(null)} />, document.body)}
    </section>
  )
}

const CAD_LETTER = { daily: 'D', weekly: 'W', monthly: 'M', quarterly: 'Q', yearly: 'Y' } as const

/** A project's open routines on its Home tile. The tile is a button, so rows are spans with button roles. */
export function CardOpenRoutines({ projectId, color }: { projectId: string; color: string }) {
  usePlanner()
  const [open, setOpen] = useState<string | null>(null)
  const rows = openRoutines().filter((r) => r.item.projectId === projectId)
  if (!rows.length) return null
  const act = (e: React.SyntheticEvent, fn: () => void) => {
    e.stopPropagation()
    e.preventDefault()
    fn()
  }
  const keys = (fn: () => void) => (e: React.KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && act(e, fn)
  return (
    <div className="pcopen" onClick={(e) => e.stopPropagation()}>
      <div className="pcopen__head">
        ↻ To do <b>{rows.length}</b>
      </div>
      {rows.slice(0, 4).map(({ item, open: n, current }) => {
        const missed = Math.max(0, n - (current ? 0 : 1))
        return (
          <div key={item.id} className="pcopen__row">
            <span
              role="button"
              tabIndex={0}
              className="pcopen__tick"
              style={{ borderColor: color }}
              title="Tick this period as done"
              aria-label={`Tick ${item.title}`}
              onClick={(e) => act(e, () => toggleRoutineNow(item))}
              onKeyDown={keys(() => toggleRoutineNow(item))}
            />
            <span className={`pcopen__cad pcopen__cad--${item.cadence}`}>{CAD_LETTER[item.cadence]}</span>
            <span role="button" tabIndex={0} className="pcopen__title" title="Open the routine" onClick={(e) => act(e, () => setOpen(item.id))} onKeyDown={keys(() => setOpen(item.id))}>
              {item.prompt ? '✨ ' : ''}
              {item.title}
            </span>
            {missed > 0 && <span className="pcopen__missed" title="Earlier periods still open">+{missed}</span>}
          </div>
        )
      })}
      {rows.length > 4 && <div className="small dim">+{rows.length - 4} more</div>}
      {open && createPortal(<RoutineDialog itemId={open} onClose={() => setOpen(null)} />, document.body)}
    </div>
  )
}
