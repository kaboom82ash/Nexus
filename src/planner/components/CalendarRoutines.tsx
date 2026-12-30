import { usePlanner } from '../store'
import { periodKey, ymd } from '../dates'
import { checkFor } from '../routines'
import { hasWhen, routineDays } from '../routineWhen'
import type { RoutineItem } from '../types'

export interface RoutineOnDay {
  item: RoutineItem
  done: boolean
  skipped: boolean
}

/** Work-session plans are no longer a routine type; kept so older code paths compile. */
export const isSession = (_r: RoutineItem) => false
/** Work-session routines with a time are drawn as blocks of time instead of chips. */
const asBlock = (r: RoutineItem) => isSession(r) && !!r.days?.time

/**
 * The routines that fall on each of `days`, keyed YYYY-MM-DD.
 * 'row': task routines (and session plans without a time); 'all': every routine.
 */
export function useRoutinesOn(days: Date[], projectIds?: string[] | null, which: 'row' | 'all' = 'row'): { byDay: Record<string, RoutineOnDay[]>; any: boolean } {
  const p = usePlanner()
  const byDay: Record<string, RoutineOnDay[]> = {}
  if (!days.length) return { byDay, any: false }
  const items = p.list('routineItems').filter((r) => hasWhen(r) && (which === 'all' || !asBlock(r)) && (!projectIds?.length || (r.projectId && projectIds.includes(r.projectId))))
  const from = days[0]
  const to = days[days.length - 1]
  for (const item of items) {
    for (const k of routineDays(item, from, to)) {
      const [y, m, d] = k.split('-').map(Number)
      const st = checkFor(item.id, periodKey(item.cadence, new Date(y, m - 1, d)))?.status
      ;(byDay[k] ??= []).push({ item, done: st === 'done', skipped: st === 'skipped' })
    }
  }
  for (const k of Object.keys(byDay)) byDay[k].sort((a, b) => (a.item.days?.time ?? '99').localeCompare(b.item.days?.time ?? '99') || a.item.title.localeCompare(b.item.title))
  return { byDay, any: items.length > 0 }
}

const timeText = (t: string) => new Date(`2024-01-01T${t}`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(':00', '')

export function RoutineChip({ r, onOpen }: { r: RoutineOnDay; onOpen: (id: string) => void }) {
  const p = usePlanner()
  const pr = r.item.projectId ? p.get('projects', r.item.projectId) : undefined
  const t = r.item.days?.time
  return (
    <span
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          e.stopPropagation()
          onOpen(r.item.id)
        }
      }}
      className={`rchip ${r.done ? 'is-done' : ''} ${r.skipped ? 'is-skipped' : ''}`}
      style={pr ? { ['--rc' as string]: pr.color } : undefined}
      title={`${r.item.title}${pr ? ` · ${pr.name}` : ''}${r.done ? ' · done' : r.skipped ? ' · skipped' : ''}`}
      onClick={(e) => {
        e.stopPropagation()
        onOpen(r.item.id)
      }}
    >
      {r.done ? '✓' : isSession(r.item) ? '🧱' : '🔁'} {t && <b>{timeText(t)}</b>} {r.item.title}
    </span>
  )
}

/** A row under the calendar's day headers listing each day's routines. */
export function RoutinesRow({ days, projectIds, onOpen }: { days: Date[]; projectIds?: string[] | null; onOpen: (id: string) => void }) {
  const { byDay, any } = useRoutinesOn(days, projectIds)
  if (!any) return null
  return (
    <div className="cal-routines" style={{ gridTemplateColumns: `60px repeat(${days.length}, 1fr)` }} role="row" aria-label="Routines">
      <div className="cal-routines__label small">Routines</div>
      {days.map((d) => (
        <div key={+d} className="cal-routines__day">
          {(byDay[ymd(d)] ?? []).map((r) => (
            <RoutineChip key={r.item.id} r={r} onOpen={onOpen} />
          ))}
        </div>
      ))}
    </div>
  )
}

export interface RoutineBlock {
  item: RoutineItem
  start: number
  end: number
}

/** Work-session routines as time on the calendar: from their time, for their hours (1h when unset). */
export function useRoutineBlocks(days: Date[], projectIds?: string[] | null): RoutineBlock[] {
  const p = usePlanner()
  if (!days.length) return []
  const out: RoutineBlock[] = []
  const items = p.list('routineItems').filter((r) => asBlock(r) && hasWhen(r) && (!projectIds?.length || (r.projectId && projectIds.includes(r.projectId))))
  for (const item of items) {
    const [hh, mm] = item.days!.time!.split(':').map(Number)
    const mins = Math.max(15, Math.round((item.estimateHours || 1) * 60))
    for (const k of routineDays(item, days[0], days[days.length - 1])) {
      const [y, m, d] = k.split('-').map(Number)
      const start = +new Date(y, m - 1, d, hh, mm)
      out.push({ item, start, end: start + mins * 60000 })
    }
  }
  return out
}
