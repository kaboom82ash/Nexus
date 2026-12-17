import { useState } from 'react'
import { Modal } from '../../components/Modal'
import { usePlanner } from '../store'
import { compareTasks, workstreamsOf } from '../actions'
import { formatHours, parseYmd, ymd } from '../dates'
import { useNav } from '../ui'
import { plotOnDay, unscheduledHours } from '../scheduleOps'

/**
 * Plot work from the project's inventory (open tasks) onto a chosen day.
 * Opened by clicking a day on the timeline.
 */
export function PlotDialog({
  projectId,
  day,
  preselect,
  onClose,
}: {
  projectId: string
  day: Date
  /** Row key clicked: w:<id> or t:<id>. */
  preselect?: string
  onClose: () => void
}) {
  const p = usePlanner()
  const nav = useNav()
  const project = p.get('projects', projectId)
  const [date, setDate] = useState(ymd(day))
  const streams = workstreamsOf(projectId)
  const open = p
    .list('tasks')
    .filter((t) => t.projectId === projectId && t.status !== 'done')
    .sort(compareTasks)
  const [picked, setPicked] = useState<Set<string>>(() => {
    if (preselect?.startsWith('t:')) return new Set([preselect.slice(2)])
    if (preselect?.startsWith('w:')) {
      const w = preselect.slice(2)
      return new Set(open.filter((t) => t.workstreamId === w && unscheduledHours(t.id) > 0).map((t) => t.id))
    }
    return new Set()
  })
  const focusWs = preselect?.startsWith('w:') ? preselect.slice(2) : preselect?.startsWith('t:') ? p.get('tasks', preselect.slice(2))?.workstreamId : undefined

  const run = (ids: string[], spill: boolean, move: boolean) => {
    if (!ids.length) return
    const res = plotOnDay(ids, parseYmd(date), { spill, move })
    const placedH = res.placed.reduce((s, b) => s + (b.end - b.start) / 3_600_000, 0)
    const left = [...res.leftover.values()].reduce((s, h) => s + h, 0)
    if (!res.placed.length) nav.toast(left ? `No free time left that day · ${formatHours(left)} still unplanned` : 'Nothing to plot: already planned')
    else
      nav.toast(
        `Plotted ${formatHours(Math.round(placedH * 100) / 100)} in ${res.placed.length} block${res.placed.length === 1 ? '' : 's'}${res.days > 1 ? ` over ${res.days} days` : ''}${left ? ` · ${formatHours(left)} didn’t fit` : ''}`,
      )
    onClose()
  }

  const toggle = (id: string) => {
    const next = new Set(picked)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setPicked(next)
  }

  const groups = streams
    .map((w) => ({ id: w.id, name: w.name }))
    .map((g) => ({ ...g, tasks: open.filter((t) => t.workstreamId === g.id) }))
    .filter((g) => g.tasks.length)
    .sort((a, b) => (a.id === focusWs ? -1 : b.id === focusWs ? 1 : 0))

  const pickedIds = [...picked]
  const pickedBooked = pickedIds.some((id) => unscheduledHours(id) <= 0)

  return (
    <Modal onClose={onClose}>
      <div className="plot">
        <div className="plot__head">
          <span className="plot__icon">📌</span>
          <div className="grow">
            <h3>Plot work</h3>
            <div className="small dim">{project ? `${project.icon} ${project.name}` : ''} · from what’s still open</div>
          </div>
          <input type="date" className="plot__date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Day" />
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>

        {!open.length && <p className="settings__hint">No open tasks in this project. Add tasks to a workstream first.</p>}

        {streams.length > 0 && (
          <>
            <div className="plot__label">Workstreams</div>
            <div className="plot__ws">
              {streams.map((w) => {
                const ts = open.filter((t) => t.workstreamId === w.id)
                const need = ts.reduce((s, t) => s + unscheduledHours(t.id), 0)
                const ids = ts.filter((t) => unscheduledHours(t.id) > 0).map((t) => t.id)
                return (
                  <div key={w.id} className={`plot__wsCard ${w.id === focusWs ? 'is-focus' : ''}`} style={{ borderColor: project?.color }}>
                    <div className="plot__wsName">{w.name}</div>
                    <div className="small dim">
                      {ts.length} open · {need ? `${formatHours(Math.round(need * 100) / 100)} to plan` : 'all planned'}
                    </div>
                    <div className="row">
                      <button className="btn btn--sm btn--primary" disabled={!ids.length} onClick={() => run(ids, false, false)}>
                        Fill this day
                      </button>
                      <button
                        className="btn btn--sm"
                        disabled={!ids.length}
                        onClick={() => run(ids, true, false)}
                        title="Use this day, then the next work days"
                      >
                        From this day on
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </>
        )}

        {groups.length > 0 && (
          <>
            <div className="plot__label">Or pick tasks</div>
            <div className="plot__list">
              {groups.map((g) => (
                <div key={g.id || 'none'} className="plot__group">
                  <div className="plot__groupName">{g.name}</div>
                  {g.tasks.map((t) => {
                    const need = unscheduledHours(t.id)
                    return (
                      <label key={t.id} className={`plot__task ${picked.has(t.id) ? 'is-on' : ''}`}>
                        <input type="checkbox" checked={picked.has(t.id)} onChange={() => toggle(t.id)} />
                        <span className="grow">{t.title}</span>
                        {need > 0 ? (
                          <span className="plot__need">{formatHours(need)}</span>
                        ) : (
                          <span className="plot__badge" title="Already fully planned; plotting moves it here">
                            planned
                          </span>
                        )}
                      </label>
                    )
                  })}
                </div>
              ))}
            </div>
          </>
        )}

        <div className="row plot__foot">
          <span className="small dim grow">
            {pickedBooked
              ? 'Planned tasks you tick move to this day.'
              : 'Blocks go into free time: workstream slots first, then project sessions, then work hours.'}
          </span>
          <button className="btn" disabled={!pickedIds.length} onClick={() => run(pickedIds, true, true)}>
            Plot from this day on
          </button>
          <button className="btn btn--primary" disabled={!pickedIds.length} onClick={() => run(pickedIds, false, true)}>
            Plot {pickedIds.length || ''} task{pickedIds.length === 1 ? '' : 's'} on this day
          </button>
        </div>
      </div>
    </Modal>
  )
}
