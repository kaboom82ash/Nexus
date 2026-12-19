import type { CSSProperties } from 'react'
import { usePlanner } from '../store'
import { DOW_SHORT, atMinutes, formatHours, formatTime, startOfDay, timeToMinutes } from '../dates'
import { useNav } from '../ui'
import type { RoutineSession } from '../types'

/** "Mon, Wed, Fri 9:00 AM–11:00 AM" */
export function sessionText(s: RoutineSession): string {
  const order = [1, 2, 3, 4, 5, 6, 0]
  const days = order.filter((d) => s.weekdays.includes(d))
  const dayText =
    days.length === 7 ? 'Every day' : days.length === 5 && days.every((d) => d >= 1 && d <= 5) ? 'Weekdays' : days.map((d) => DOW_SHORT[d]).join(', ') || 'No days'
  const base = startOfDay(new Date())
  const a = atMinutes(base, timeToMinutes(s.startTime))
  const b = atMinutes(base, timeToMinutes(s.startTime) + s.minutes)
  return `${dayText} ${formatTime(a)}–${formatTime(b)}`
}

function hoursPerWeek(list: RoutineSession[]) {
  return list.reduce((n, s) => n + (s.weekdays.length * s.minutes) / 60, 0)
}

interface Group {
  key: string
  icon: string
  name: string
  color?: string
  sessions: RoutineSession[]
  onClick?: () => void
}

/**
 * Where a project's, workstream's or task's work time is: the whole-project
 * sessions and each workstream's own slots, as one clear summary.
 * With workstreamId, that workstream's slots come first and the project's
 * sessions are shown as the fallback its tasks also use.
 */
export function WorkTimeSummary({ projectId, workstreamId, compact = false }: { projectId: string; workstreamId?: string; compact?: boolean }) {
  const p = usePlanner()
  const nav = useNav()
  const all = p.list('routineSessions').filter((s) => s.projectId === projectId && s.weekdays.length)
  const whole = all.filter((s) => !s.workstreamId)
  const project = p.get('projects', projectId)
  const groups: Group[] = []
  const wsGroup = (id: string): Group | null => {
    const w = p.get('workstreams', id)
    if (!w) return null
    return { key: id, icon: '🧭', name: w.name, color: w.color ?? undefined, sessions: all.filter((s) => s.workstreamId === id), onClick: () => nav.go({ name: 'workstream', id }) }
  }
  if (workstreamId) {
    const g = wsGroup(workstreamId)
    if (g) groups.push(g)
    groups.push({ key: 'whole', icon: '📁', name: `${project?.name ?? 'Project'} (whole project)`, color: project?.color, sessions: whole, onClick: () => nav.go({ name: 'project', id: projectId }) })
  } else {
    groups.push({ key: 'whole', icon: '📁', name: 'Whole project', color: project?.color, sessions: whole })
    const wsIds = [...new Set(all.map((s) => s.workstreamId).filter(Boolean))] as string[]
    for (const id of wsIds) {
      const g = wsGroup(id)
      if (g) groups.push(g)
    }
  }
  const total = hoursPerWeek(all)
  const nothing = all.length === 0
  return (
    <div className={`worktime ${compact ? 'worktime--compact' : ''}`}>
      {!compact && (
        <div className="worktime__head">
          <b>⏱ Where the work time is</b>
          <span className="small dim">
            {nothing ? 'No recurring time set yet' : `${formatHours(total)} a week in ${all.length} session${all.length === 1 ? '' : 's'}`}
          </span>
        </div>
      )}
      {groups.map((g) => (
        <div key={g.key} className={`worktime__row ${g.sessions.length ? '' : 'is-empty'}`} style={g.color ? ({ '--wc': g.color } as CSSProperties) : undefined}>
          <button className="worktime__who" onClick={g.onClick} disabled={!g.onClick} title={g.onClick ? 'Open' : undefined}>
            <span>{g.icon}</span> {g.name}
          </button>
          <div className="worktime__when">
            {g.sessions.length ? (
              g.sessions.map((s) => (
                <span key={s.id} className="worktime__chip">
                  {sessionText(s)} <span className="dim">· {formatHours(s.minutes / 60)}</span>
                </span>
              ))
            ) : (
              <span className="dim small">{g.key === 'whole' ? 'No whole-project sessions' : 'No slots of its own'}</span>
            )}
          </div>
        </div>
      ))}
      {workstreamId && (
        <p className="small dim worktime__note">
          {all.some((s) => s.workstreamId === workstreamId)
            ? 'Its tasks are planned into its own slots first, then whole-project sessions.'
            : whole.length
              ? 'No slots of its own, so its tasks go into the whole-project sessions.'
              : 'No time set here or on the project, so its tasks go into free work hours.'}
        </p>
      )}
    </div>
  )
}

/** One line for a task: which recurring time its work goes into. */
export function TaskWorkTime({ projectId, workstreamId }: { projectId: string; workstreamId: string }) {
  const p = usePlanner()
  const nav = useNav()
  const all = p.list('routineSessions').filter((s) => s.projectId === projectId && s.weekdays.length)
  const own = all.filter((s) => s.workstreamId === workstreamId)
  const whole = all.filter((s) => !s.workstreamId)
  const ws = p.get('workstreams', workstreamId)
  const use = own.length ? own : whole
  return (
    <div className="taskworktime small">
      <span className="taskworktime__label">⏱ Worked in</span>
      {use.length ? (
        <>
          <span className="dim">{own.length ? `${ws?.name ?? 'workstream'} slots:` : 'project sessions:'}</span>
          {use.slice(0, 3).map((s) => (
            <span key={s.id} className="worktime__chip">
              {sessionText(s)}
            </span>
          ))}
          {use.length > 3 && <span className="dim">+{use.length - 3}</span>}
        </>
      ) : (
        <span className="dim">free work hours (no sessions set)</span>
      )}
      <button className="linkbtn small" onClick={() => nav.go(own.length || !whole.length ? { name: 'workstream', id: workstreamId } : { name: 'project', id: projectId })}>
        {use.length ? 'Change' : 'Set time'}
      </button>
    </div>
  )
}
