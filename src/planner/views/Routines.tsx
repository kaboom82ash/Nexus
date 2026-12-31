import { AutoBadge } from '../components/AutoBadge'
import { AddRoutineFromTemplate } from '../components/Templates'
import { Fragment, useState, type CSSProperties, type ReactNode } from 'react'
import { store, newId, usePlanner } from '../store'
import { sortedProjects, workstreamsOf } from '../actions'
import { DOW_SHORT, addDays, atMinutes, formatHours, periodKey, startOfDay, timeToMinutes, todayStr } from '../dates'
import { projectWeekLoad } from '../scheduleOps'
import { createWeeklyEvent } from '../google'
import { RoutinePromptDialog } from '../components/RoutinePrompt'
import { RoutineDialog } from '../components/RoutineDialog'
import { isDone, routineHours, routineProgress, toggleRoutineNow } from '../routines'
import { Card, ProgressBar, errorText, useNav } from '../ui'
import type { Cadence, RoutineItem, RoutineSession } from '../types'

const CADENCES: { key: Cadence; label: string; resets: string }[] = [
  { key: 'daily', label: 'Daily', resets: 'one each work day' },
  { key: 'weekly', label: 'Weekly', resets: 'one each week' },
  { key: 'monthly', label: 'Monthly', resets: 'one each month' },
  { key: 'quarterly', label: 'Quarterly', resets: 'one each quarter' },
  { key: 'yearly', label: 'Yearly', resets: 'one each year' },
]
const SECTIONS: { key: RoutineItem['section']; label: string }[] = [
  { key: 'planning', label: 'Planning' },
  { key: 'core', label: 'Core' },
]

/** How many periods in a row (ending now or last period) this item was ticked. */
function streak(itemId: string, cadence: Cadence): number {
  const checks = new Set(store.list('routineChecks').filter((c) => c.itemId === itemId && isDone(c)).map((c) => c.period))
  let n = 0
  let d = new Date()
  // If the current period isn't ticked yet, count from the previous one.
  if (!checks.has(periodKey(cadence, d))) d = step(d, cadence)
  while (checks.has(periodKey(cadence, d)) && n < 999) {
    n++
    d = step(d, cadence)
  }
  return n
}
function step(d: Date, cadence: Cadence): Date {
  if (cadence === 'daily') return addDays(d, -1)
  if (cadence === 'weekly') return addDays(d, -7)
  const x = new Date(d)
  x.setDate(1)
  if (cadence === 'yearly') x.setFullYear(x.getFullYear() - 1)
  else x.setMonth(x.getMonth() - (cadence === 'quarterly' ? 3 : 1))
  return x
}

function RoutineCell({
  cadence,
  section,
  projectId = null,
  placeholder = '+ Add',
}: {
  cadence: Cadence
  section: RoutineItem['section']
  projectId?: string | null
  placeholder?: string
}) {
  const p = usePlanner()
  const [text, setText] = useState('')
  const [promptFor, setPromptFor] = useState<string | null>(null)
  const items = p
    .list('routineItems')
    .filter((i) => i.cadence === cadence && i.section === section && (i.projectId ?? null) === projectId)
    .sort((a, b) => a.sortOrder - b.sortOrder)
  const [openFor, setOpenFor] = useState<string | null>(null)
  return (
    <div className="rcell">
      {items.map((i) => {
        const prog = routineProgress(i)
        const done = prog.current
        const st = streak(i.id, cadence)
        return (
          <div key={i.id} className={`ritem ${done ? 'is-done' : ''} ${prog.state === 'doing' ? 'is-doing' : ''}`}>
            <button className={`tcheck ${done ? 'is-on' : ''}`} onClick={() => toggleRoutineNow(i)} aria-label={done ? `Reopen ${i.title}` : `Mark ${i.title} done`}>
              {done ? '✓' : prog.state === 'doing' ? '◐' : ''}
            </button>
            <button className="ritem__title" onClick={() => setOpenFor(i.id)} title="Open: hours, output, notes and history">
              {i.title}
            </button>
            {prog.missed > 0 && (
              <span className="ritem__missed" title={`${prog.missed} earlier one${prog.missed > 1 ? 's' : ''} still open`}>
                +{prog.missed}
              </span>
            )}
            <AutoBadge item={i} />
            {i.estimateHours ? <span className="ritem__hrs">{formatHours(i.estimateHours)}</span> : null}
            {i.outputKind === 'document' && <span title="Produces a document">📄</span>}
            {i.outputKind === 'task' && <span title="Produces a task">☑</span>}
            {i.outputKind === 'worksheet' && <span title="Has a worksheet to fill in">🧾</span>}
            {st > 1 && <span className="streak" title={`${st} in a row`}>🔥{st}</span>}
            <button
              className={`ritem__ai ${i.prompt ? 'has-prompt' : ''}`}
              title={i.prompt ? `Run its prompt: ${i.prompt.slice(0, 120)}` : 'Add a Claude prompt that runs over a folder'}
              aria-label={i.prompt ? `Run prompt for ${i.title}` : `Add prompt to ${i.title}`}
              onClick={() => setPromptFor(i.id)}
            >
              {i.prompt ? '▶' : '✨'}
            </button>
          </div>
        )
      })}
      <input
        className="addrow"
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && text.trim()) {
            store.put('routineItems', {
              id: newId(),
              updatedAt: new Date().toISOString(),
              projectId,
              cadence,
              section,
              title: text.trim(),
              sortOrder: items.length,
              startDate: todayStr(),
            }, 'Added routine item')
            setText('')
          }
          e.stopPropagation()
        }}
      />
      {promptFor && <RoutinePromptDialog itemId={promptFor} onClose={() => setPromptFor(null)} />}
      {openFor && <RoutineDialog itemId={openFor} onClose={() => setOpenFor(null)} />}
    </div>
  )
}

/** Routine time, kept apart from task hours. */
export function RoutineHoursLine({ projectId }: { projectId: string | null | undefined }) {
  usePlanner()
  const h = routineHours(projectId)
  if (!h.count) return null
  return (
    <span className="rhours small">
      ↻ Routines: <b>{formatHours(h.perWeek)}</b>/week · <b>{formatHours(h.doneThisWeek)}</b> done this week
      {h.open > 0 && (
        <>
          {' '}
          · <b>{formatHours(h.open)}</b> still to do
        </>
      )}
      <span className="dim"> (not counted in task hours)</span>
    </span>
  )
}

/** A project's own daily / weekly / monthly checklist (weekly report, check inbox…). */
export function ProjectRoutines({ projectId }: { projectId: string }) {
  return (
    <>
    <RoutineHoursLine projectId={projectId} />
    <div className="prout">
      {CADENCES.map((c) => (
        <div key={c.key} className={`prout__col prout__col--${c.key}`}>
          <div className="prout__head">
            <span className="prout__icon">{c.key === 'daily' ? '☀️' : c.key === 'weekly' ? '🗓' : c.key === 'yearly' ? '🎆' : c.key === 'quarterly' ? '📊' : '📆'}</span>
            <div>
              <b>{c.label}</b>
              <div className="small dim">{c.resets}</div>
            </div>
          </div>
          <RoutineCell cadence={c.key} section="core" projectId={projectId} placeholder={`+ Add ${c.label.toLowerCase()} routine`} />
        </div>
      ))}
    </div>
    <AddRoutineFromTemplate projectId={projectId} />
    </>
  )
}

/**
 * Editor for routine work sessions: one project's sessions and workstream
 * slots, one workstream's slots, or personal blocks when projectId is null.
 */
export function SessionEditor({
  projectId,
  workstreamId,
  compact = false,
}: {
  projectId: string | null
  /** Show and add only this workstream's slots. */
  workstreamId?: string
  compact?: boolean
}) {
  const p = usePlanner()
  const sessions = p
    .list('routineSessions')
    .filter((s) => s.projectId === projectId && (!workstreamId || s.workstreamId === workstreamId))
    .sort((a, b) => a.startTime.localeCompare(b.startTime))
  const streams = projectId ? workstreamsOf(projectId) : []
  const set = (s: RoutineSession, c: Partial<RoutineSession>) => store.patch('routineSessions', s.id, c, 'Changed session')
  const add = () =>
    store.put(
      'routineSessions',
      {
        id: newId(),
        updatedAt: new Date().toISOString(),
        projectId,
        workstreamId: workstreamId ?? null,
        label: projectId ? '' : 'Personal time',
        weekdays: workstreamId ? [1, 2, 3, 4, 5] : [1, 3, 5],
        startTime: projectId ? '09:00' : '18:00',
        minutes: projectId ? 120 : 90,
      },
      workstreamId ? 'Added time slot' : 'Added session',
    )
  return (
    <div className={`sessed ${compact ? 'sessed--compact' : ''}`}>
      {sessions.map((s) => (
        <div key={s.id} className="sessed__row">
          {!projectId && (
            <input className="sessed__label" value={s.label} placeholder="Family time" onChange={(e) => set(s, { label: e.target.value })} />
          )}
          {projectId && !workstreamId && streams.length > 0 && (
            <select
              className="sessed__ws"
              value={s.workstreamId ?? ''}
              title="Which tasks this time is for"
              onChange={(e) => set(s, { workstreamId: e.target.value || null })}
            >
              <option value="">Whole project</option>
              {streams.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          )}
          <div className="dows">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <button
                key={d}
                className={`dow ${s.weekdays.includes(d) ? 'is-on' : ''}`}
                onClick={() => set(s, { weekdays: s.weekdays.includes(d) ? s.weekdays.filter((x) => x !== d) : [...s.weekdays, d] })}
              >
                {DOW_SHORT[d].slice(0, 2)}
              </button>
            ))}
          </div>
          <input type="time" value={s.startTime} onChange={(e) => set(s, { startTime: e.target.value || '09:00' })} />
          <select value={s.minutes} onChange={(e) => set(s, { minutes: Number(e.target.value) })}>
            {[...new Set([30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480, s.minutes])].sort((a, b) => a - b).map((m) => (
              <option key={m} value={m}>
                {formatHours(m / 60)}
              </option>
            ))}
          </select>
          <button className="icon-btn" title="Remove" onClick={() => store.remove('routineSessions', s.id, 'Removed session')}>
            ✕
          </button>
        </div>
      ))}
      <button className="btn btn--sm" onClick={add}>
        + {workstreamId ? 'Add time slot' : projectId ? 'Add work session' : 'Add protected time'}
      </button>
    </div>
  )
}

function PublishSessions() {
  const p = usePlanner()
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const sessions = p.list('routineSessions').filter((s) => s.weekdays.length)
  const publish = async () => {
    if (!confirm(`Create ${sessions.length} repeating events on your Google Calendar (titles start with “[Planner]”)?`)) return
    setBusy(true)
    setMsg(null)
    try {
      for (const s of sessions) {
        const proj = s.projectId ? p.get('projects', s.projectId) : null
        const title = `[Planner] ${proj ? proj.name : s.label || 'Personal time'}`
        // First occurrence: the next day this session runs.
        let day = startOfDay(new Date())
        for (let i = 0; i < 7 && !s.weekdays.includes(day.getDay()); i++) day = addDays(day, 1)
        await createWeeklyEvent(title, atMinutes(day, timeToMinutes(s.startTime)), s.minutes, s.weekdays)
      }
      setMsg(`Created ${sessions.length} repeating events.`)
    } catch (e) {
      setMsg(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="row">
      <button className="btn btn--sm" disabled={busy || !sessions.length} onClick={publish}>
        📆 Add sessions to Google Calendar…
      </button>
      {msg && <span className="small">{msg}</span>}
    </div>
  )
}

const FILTER_KEY = 'nexus.planner.routineFilter'

export function Routines() {
  const p = usePlanner()
  const nav = useNav()
  const all = sortedProjects().filter((x) => x.status === 'active')
  /** '' = everything · 'me' = my own routines · otherwise a project id. */
  const [filter, setFilterState] = useState<string>(() => localStorage.getItem(FILTER_KEY) ?? '')
  const setFilter = (v: string) => {
    localStorage.setItem(FILTER_KEY, v)
    setFilterState(v)
  }
  const shownFilter = filter && filter !== 'me' && !all.some((x) => x.id === filter) ? '' : filter
  const projects = shownFilter === 'me' ? [] : shownFilter ? all.filter((x) => x.id === shownFilter) : all
  const showMine = shownFilter === '' || shownFilter === 'me'
  const items = p.list('routineItems')
  const count = (pid: string | null) => items.filter((i) => (i.projectId ?? null) === pid).length
  const due = (pid: string | null) => items.filter((i) => (i.projectId ?? null) === pid && !routineProgress(i).current).length
  const chip = (key: string, label: ReactNode, n: number, d: number, color?: string) => (
    <button key={key} className={`rfilter__chip ${shownFilter === key ? 'is-on' : ''}`} style={color ? ({ '--pc': color } as CSSProperties) : undefined} onClick={() => setFilter(key)} aria-pressed={shownFilter === key}>
      {label}
      {n > 0 && <span className="rfilter__n" title={`${d} still to do this period`}>{d ? `${d}/${n}` : `✓${n}`}</span>}
    </button>
  )
  return (
    <div className="view">
      <div className="view__head">
        <h2>Routines</h2>
        <RoutineHoursLine projectId={shownFilter && shownFilter !== 'me' ? shownFilter : undefined} />
      </div>
      <div className="rfilter" role="toolbar" aria-label="Filter by project">
        {chip('', '☰ All', items.length, items.filter((i) => !routineProgress(i).current).length)}
        {chip('me', '🙋 My routines', count(null), due(null))}
        {all.map((pr) => chip(pr.id, <><span>{pr.icon}</span> {pr.name}</>, count(pr.id), due(pr.id), pr.color))}
      </div>
      <Card title={shownFilter === 'me' ? 'My routine checklist' : shownFilter ? 'Routines' : 'All routines'}>
        <p className="settings__hint">Your own routines first, then each project’s. Type in a cell to add one; click one to see its hours, output and history.</p>
        <div className="rgrid">
          <div />
          {CADENCES.map((c) => (
            <div key={c.key} className="rgrid__colhead">
              {c.label}
              <div className="small dim">{c.resets}</div>
            </div>
          ))}
          {showMine &&
            SECTIONS.map((s) => (
              <Fragment key={s.key}>
                <div className="rgrid__rowhead">
                  {s.key === 'planning' ? '🙋 Me · ' : ''}
                  {s.label}
                </div>
                {CADENCES.map((c) => (
                  <RoutineCell key={`${s.key}-${c.key}`} cadence={c.key} section={s.key} />
                ))}
              </Fragment>
            ))}
          {projects.map((pr) => (
            <Fragment key={pr.id}>
              <div className="rgrid__rowhead rgrid__rowhead--project" style={{ '--pc': pr.color } as CSSProperties}>
                <button className="linkbtn" onClick={() => nav.go({ name: 'project', id: pr.id })} title="Open the project">
                  <span>{pr.icon}</span> {pr.name}
                </button>
              </div>
              {CADENCES.map((c) => (
                <div key={c.key} className="rgrid__pcell" style={{ '--pc': pr.color } as CSSProperties}>
                  <div className="rgrid__pcell-tag">
                    {pr.icon} {pr.name} · {c.label}
                  </div>
                  <RoutineCell cadence={c.key} section="core" projectId={pr.id} placeholder={`+ ${c.label.toLowerCase()}`} />
                </div>
              ))}
            </Fragment>
          ))}
        </div>
        {projects.length === 0 && !showMine && <p className="settings__hint">No active projects.</p>}
      </Card>

      {projects.length > 0 && <Card title="Project work sessions" actions={<PublishSessions />}>
        <p className="settings__hint">
          Recurring time for each project. “Plan my week” fills these with that project’s tasks, by estimated hours.
        </p>
        <table className="sesstable">
          <thead>
            <tr>
              <th>Project</th>
              <th>Sessions</th>
              <th>Hours / week</th>
            </tr>
          </thead>
          <tbody>
            {projects.map((pr) => {
              const load = projectWeekLoad(pr.id)
              const open = p.list('tasks').filter((t) => t.projectId === pr.id && t.status !== 'done').reduce((s, t) => s + t.estimateHours, 0)
              const short = pr.weeklyHours > 0 && load.available < pr.weeklyHours
              const over = load.available > 0 && open > load.available * 4
              return (
                <tr key={pr.id}>
                  <td>
                    <span className="pdot" style={{ background: pr.color }} /> {pr.icon} {pr.name}
                  </td>
                  <td>
                    <SessionEditor projectId={pr.id} compact />
                  </td>
                  <td className="sesstable__hours">
                    <div>
                      Sessions <b>{formatHours(load.available)}</b>
                    </div>
                    <div>
                      Budget{' '}
                      <input
                        className="num-sm"
                        type="number"
                        min={0}
                        step={0.5}
                        value={pr.weeklyHours}
                        onChange={(e) => store.patch('projects', pr.id, { weeklyHours: Math.max(0, Number(e.target.value) || 0) })}
                      />
                      h
                    </div>
                    <div>
                      Open work <b>{formatHours(open)}</b>
                    </div>
                    <div>
                      Booked <b>{formatHours(load.booked)}</b>
                    </div>
                    <ProgressBar value={load.available ? load.booked / load.available : 0} color={pr.color} />
                    {short && <div className="warn-text small">Under-allocated: sessions are below the budget.</div>}
                    {over && <div className="warn-text small">Over-allocated: open work is more than 4 weeks of sessions.</div>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Card>}

      {showMine && <Card title="Protected personal time">
        <p className="settings__hint">Family Time, Me Time, Workout… The planner never puts project work here.</p>
        <SessionEditor projectId={null} />
      </Card>}
    </div>
  )
}
