import { useState } from 'react'
import { usePlanner, store } from '../store'
import { addDays, formatHours, startOfWeek, ymd } from '../dates'
import { useNav } from '../ui'

/**
 * Where time went this week: hours per project for each day, from work logged
 * by hand and routine time ticked off (and, if chosen, past calendar blocks).
 */

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const PERSONAL = '__personal'
const SRC_KEY = 'nexus.planner.timeBlocks'
const OPEN_KEY = 'nexus.planner.timeOpen'

type Cell = { pid: string; hours: number; parts: { logged: number; routines: number; blocks: number } }

function weekHours(weekStart: Date, withBlocks: boolean) {
  const days: Map<string, Cell>[] = DAYS.map(() => new Map())
  const end = addDays(weekStart, 7).getTime()
  const add = (when: string | Date, pid: string | null | undefined, h: number, kind: keyof Cell['parts']) => {
    if (!h || h <= 0) return
    const t = new Date(when)
    if (t.getTime() < weekStart.getTime() || t.getTime() >= end) return
    const i = (t.getDay() + 6) % 7
    const key = pid || PERSONAL
    const cell = days[i].get(key) ?? { pid: key, hours: 0, parts: { logged: 0, routines: 0, blocks: 0 } }
    cell.hours += h
    cell.parts[kind] += h
    days[i].set(key, cell)
  }
  for (const a of store.list('activity')) {
    if (a.kind !== 'work' || !a.hours) continue
    const pid = a.projectId ?? (a.workstreamId ? store.get('workstreams', a.workstreamId)?.projectId : null)
    add(a.at, pid, a.hours, 'logged')
  }
  for (const c of store.list('routineChecks')) {
    if ((c.status && c.status !== 'done') || !c.hours || !c.completedAt) continue
    const item = store.get('routineItems', c.itemId)
    if (!item) continue
    add(c.completedAt, item.projectId, c.hours, 'routines')
  }
  if (withBlocks) {
    const now = Date.now()
    for (const b of store.list('blocks')) {
      if (+new Date(b.end) > now) continue
      const t = store.get('tasks', b.taskId)
      if (!t) continue
      add(b.start, t.projectId, (+new Date(b.end) - +new Date(b.start)) / 3_600_000, 'blocks')
    }
  }
  return days
}

export function TimeByProject() {
  const p = usePlanner()
  const nav = useNav()
  const [offset, setOffset] = useState(0)
  const [withBlocks, setWithBlocks] = useState(() => localStorage.getItem(SRC_KEY) === '1')
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) !== '0')
  const [table, setTable] = useState(false)
  const [hover, setHover] = useState<{ day: number; pid: string; x: number; y: number } | null>(null)
  const weekStart = addDays(startOfWeek(new Date()), 7 * offset)
  const days = weekHours(weekStart, withBlocks)

  // Projects in sidebar order; colour follows the project, never its rank.
  const projects = p.list('projects').sort((a, b) => a.sortOrder - b.sortOrder)
  const order = [...projects.map((x) => x.id), PERSONAL]
  const totals = new Map<string, number>()
  for (const d of days) for (const c of d.values()) totals.set(c.pid, (totals.get(c.pid) ?? 0) + c.hours)
  const used = order.filter((id) => (totals.get(id) ?? 0) > 0)
  const name = (id: string) => (id === PERSONAL ? 'Personal routines' : p.get('projects', id)?.name ?? '(deleted)')
  const color = (id: string) => (id === PERSONAL ? '#94a3b8' : p.get('projects', id)?.color ?? '#94a3b8')
  const dayTotals = days.map((d) => [...d.values()].reduce((s, c) => s + c.hours, 0))
  const weekTotal = dayTotals.reduce((s, h) => s + h, 0)
  const max = Math.max(4, ...dayTotals)
  const scaleMax = Math.ceil(max / 2) * 2
  const today = ymd(new Date())
  const label = offset === 0 ? 'This week' : offset === -1 ? 'Last week' : `Week of ${weekStart.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`

  const H = 160
  return (
    <section className="tbp" aria-label="Time by project">
      <header className="tbp__head">
        <button
          className="tbp__title"
          onClick={() => {
            localStorage.setItem(OPEN_KEY, open ? '0' : '1')
            setOpen(!open)
          }}
          aria-expanded={open}
        >
          <span>{open ? '▾' : '▸'}</span> ⏱ Where time went
          <span className="tbp__total">
            {label}: <b>{formatHours(Math.round(weekTotal * 100) / 100)}</b>
          </span>
        </button>
        {open && (
          <div className="tbp__ctrls">
            <button className="icon-btn" onClick={() => setOffset(offset - 1)} aria-label="Previous week">
              ‹
            </button>
            <button className="btn btn--sm btn--ghost" onClick={() => setOffset(0)} disabled={offset === 0}>
              This week
            </button>
            <button className="icon-btn" onClick={() => setOffset(offset + 1)} disabled={offset >= 0} aria-label="Next week">
              ›
            </button>
            <label className="small row" title="Also count calendar blocks that have already passed (planned time, not confirmed as done)">
              <input
                type="checkbox"
                checked={withBlocks}
                onChange={(e) => {
                  localStorage.setItem(SRC_KEY, e.target.checked ? '1' : '0')
                  setWithBlocks(e.target.checked)
                }}
              />
              Include past calendar blocks
            </label>
            <button className="btn btn--sm btn--ghost" onClick={() => setTable(!table)} aria-pressed={table}>
              {table ? '📊 Chart' : '▦ Table'}
            </button>
          </div>
        )}
      </header>
      {open &&
        (weekTotal === 0 ? (
          <p className="small dim tbp__empty">
            No time recorded {offset === 0 ? 'yet this week' : 'that week'}. Log work on a workstream page (Work log), or set hours on routines you tick off.
          </p>
        ) : table ? (
          <div className="tbp__tablewrap">
            <table className="tbp__table">
              <thead>
                <tr>
                  <th>Project</th>
                  {DAYS.map((d) => (
                    <th key={d}>{d}</th>
                  ))}
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {used.map((id) => (
                  <tr key={id}>
                    <td>
                      <i className="tbp__sw" style={{ background: color(id) }} /> {name(id)}
                    </td>
                    {days.map((d, i) => (
                      <td key={i}>{d.get(id) ? formatHours(Math.round(d.get(id)!.hours * 100) / 100) : '–'}</td>
                    ))}
                    <td>
                      <b>{formatHours(Math.round((totals.get(id) ?? 0) * 100) / 100)}</b>
                    </td>
                  </tr>
                ))}
                <tr className="tbp__sum">
                  <td>All</td>
                  {dayTotals.map((h, i) => (
                    <td key={i}>{h ? formatHours(Math.round(h * 100) / 100) : '–'}</td>
                  ))}
                  <td>
                    <b>{formatHours(Math.round(weekTotal * 100) / 100)}</b>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <div className="tbp__body">
            <div className="tbp__chart" style={{ height: H + 24 }} onMouseLeave={() => setHover(null)}>
              <div className="tbp__grid" style={{ height: H }} aria-hidden>
                {[1, 0.5, 0].map((f) => (
                  <div key={f} className="tbp__gline" style={{ bottom: f * H }}>
                    <span>{formatHours(scaleMax * f)}</span>
                  </div>
                ))}
              </div>
              <div className="tbp__bars" style={{ height: H }}>
                {days.map((d, i) => {
                  const date = addDays(weekStart, i)
                  const cells = used.map((id) => d.get(id)).filter((c): c is Cell => !!c)
                  return (
                    <div key={i} className={`tbp__col ${ymd(date) === today ? 'is-today' : ''}`}>
                      <div className="tbp__stack" style={{ height: (dayTotals[i] / scaleMax) * H }}>
                        {cells.map((c) => (
                          <div
                            key={c.pid}
                            className={`tbp__seg ${hover && hover.day === i && hover.pid === c.pid ? 'is-hover' : ''}`}
                            style={{ flexGrow: c.hours, background: color(c.pid) }}
                            onMouseEnter={(e) => {
                              const r = (e.currentTarget.closest('.tbp__chart') as HTMLElement).getBoundingClientRect()
                              const s = e.currentTarget.getBoundingClientRect()
                              setHover({ day: i, pid: c.pid, x: s.left - r.left + s.width / 2, y: s.top - r.top })
                            }}
                            onClick={() => c.pid !== PERSONAL && nav.go({ name: 'project', id: c.pid })}
                            role="img"
                            aria-label={`${DAYS[i]}: ${name(c.pid)} ${formatHours(Math.round(c.hours * 100) / 100)}`}
                          />
                        ))}
                      </div>
                      <div className="tbp__day">
                        <span>{DAYS[i]}</span>
                        <b>{dayTotals[i] ? formatHours(Math.round(dayTotals[i] * 10) / 10) : ''}</b>
                      </div>
                    </div>
                  )
                })}
              </div>
              {hover &&
                (() => {
                  const c = days[hover.day].get(hover.pid)
                  if (!c) return null
                  const r = (n: number) => formatHours(Math.round(n * 100) / 100)
                  return (
                    <div className="tbp__tip" style={{ left: hover.x, top: hover.y }} role="tooltip">
                      <div className="tbp__tiphead">
                        <i className="tbp__sw" style={{ background: color(hover.pid) }} /> {name(hover.pid)}
                      </div>
                      <div>
                        {addDays(weekStart, hover.day).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}: <b>{r(c.hours)}</b>
                      </div>
                      {c.parts.logged > 0 && <div className="dim">Logged work {r(c.parts.logged)}</div>}
                      {c.parts.routines > 0 && <div className="dim">Routines {r(c.parts.routines)}</div>}
                      {c.parts.blocks > 0 && <div className="dim">Calendar blocks {r(c.parts.blocks)}</div>}
                    </div>
                  )
                })()}
            </div>
            <ul className="tbp__legend">
              {used.map((id) => (
                <li key={id}>
                  <i className="tbp__sw" style={{ background: color(id) }} />
                  <span>{name(id)}</span>
                  <b>{formatHours(Math.round((totals.get(id) ?? 0) * 100) / 100)}</b>
                  <span className="dim">{Math.round(((totals.get(id) ?? 0) / weekTotal) * 100)}%</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
    </section>
  )
}
