import { useState } from 'react'
import { store, usePlanner } from '../store'
import { routineHistory, setTaskRepeat } from '../actions'
import { bookCadence, DEFAULT_COUNT, describeSchedule, ORDINALS, upcomingSessions } from '../cadence'
import { periodKeyLabel } from '../routines'
import { formatHours, parseYmd } from '../dates'
import { slotLabel } from '../slots'
import { useNav } from '../ui'
import { CADENCE_LABEL, CADENCES, type Cadence, type CadenceSchedule, type Task } from '../types'

const DAY = 86_400_000
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0]
const dayName = (d: number) => new Date(2024, 0, 7 + d).toLocaleDateString(undefined, { weekday: 'long' })

function ago(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / DAY)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 60) return `${days} days ago`
  return `${Math.round(days / 30)} months ago`
}

/**
 * A task as a routine: turn it into one at any cadence, see when it was last
 * done and its history (with each period's output), and book its sessions
 * ahead at that cadence.
 */
export function TaskRoutineCard({ task }: { task: Task }) {
  const p = usePlanner()
  const nav = useNav()
  const routine = task.routineId ? p.get('routineItems', task.routineId) : undefined
  const [all, setAll] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  if (task.recurrence === 'none' || !routine) {
    return (
      <div className="trout">
        <p className="settings__hint">
          Make this a routine: it comes back each period, keeps a history of when it was done (and what it produced) and gets a ring on its workstream.
          {task.status === 'done' && task.completedAt ? ` Its completion on ${new Date(task.completedAt).toLocaleDateString()} becomes the first entry.` : ''}
        </p>
        <div className="chips">
          {CADENCES.map((c) => (
            <button key={c} className="chip chip--btn" onClick={() => setTaskRepeat(task, c)}>
              🔁 {CADENCE_LABEL[c]}
            </button>
          ))}
        </div>
      </div>
    )
  }

  const history = routineHistory(routine.id)
  const lastDone = history.find((h) => !h.check.status || h.check.status === 'done')
  const open = routine.taskId ? p.get('tasks', routine.taskId) : undefined
  const sessions = open ? upcomingSessions(open.id) : []
  const shown = all ? history : history.slice(0, 6)

  return (
    <div className="trout">
      <div className="trout__stats">
        <div className="trout__stat">
          <span className="dim small">Routine</span>
          <select value={task.recurrence} onChange={(e) => setTaskRepeat(task, e.target.value as Task['recurrence'])} aria-label="Routine cadence">
            {CADENCES.map((c) => (
              <option key={c} value={c}>
                {CADENCE_LABEL[c]}
              </option>
            ))}
            <option value="none">Not a routine (done once)</option>
          </select>
        </div>
        <div className="trout__stat">
          <span className="dim small">Last done</span>
          <b>{lastDone ? new Date(lastDone.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Not yet'}</b>
          {lastDone && <span className="dim small">{ago(lastDone.at)}</span>}
        </div>
        <div className="trout__stat">
          <span className="dim small">Next</span>
          {open && open.id !== task.id ? (
            <button className="linkish" onClick={() => nav.openTask(open.id)}>
              {open.dueDate ? parseYmd(open.dueDate).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : 'Open copy'} ↗
            </button>
          ) : (
            <b>{open?.dueDate ? parseYmd(open.dueDate).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : 'No date'}</b>
          )}
          <span className="dim small">{history.length} done so far</span>
        </div>
      </div>

      <div className="panel-sub">History</div>
      {history.length === 0 ? (
        <p className="dim small">No occurrences done yet. Ticking the task (or its ring) adds one here.</p>
      ) : (
        <ul className="trout__hist">
          {shown.map(({ check, at, task: t }) => (
            <li key={check.id} className={check.status === 'skipped' ? 'is-skipped' : ''}>
              <span className="trout__period">{periodKeyLabel(check.period)}</span>
              <span className="dim small">
                {check.status === 'skipped' ? 'skipped' : `done ${new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`}
                {check.hours ? ` · ${formatHours(check.hours)}` : ''}
              </span>
              {check.outputUrl ? (
                <a href={check.outputUrl} target="_blank" rel="noreferrer" className="small" title={check.outputUrl}>
                  📄 {check.outputName || 'Output'}
                </a>
              ) : check.outputName ? (
                <span className="small" title="Output file">
                  📄 {check.outputName}
                </span>
              ) : (
                <span />
              )}
              {t && t.id !== task.id ? (
                <button className="icon-btn" title="Open that task" onClick={() => nav.openTask(t.id)}>
                  ↗
                </button>
              ) : (
                <span />
              )}
            </li>
          ))}
        </ul>
      )}
      {history.length > 6 && (
        <button className="btn btn--sm btn--ghost" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${history.length}`}
        </button>
      )}

      <div className="panel-sub">📅 Book at this cadence</div>
      {open ? (
        <CadenceForm
          key={routine.id + task.recurrence}
          cadence={routine.cadence}
          initial={routine.schedule ?? null}
          onBook={(sch) => {
            const r = bookCadence(open.id, routine.cadence, sch)
            setMsg(
              r.booked
                ? `Booked ${r.booked} session${r.booked === 1 ? '' : 's'}, ${describeSchedule(routine.cadence, sch)}${r.moved ? ` (${r.moved} moved to free time that day)` : ''}. They move on to the next copy each time it is done.`
                : 'Nothing to book in that range.',
            )
          }}
        />
      ) : (
        <p className="dim small">Open the next copy to book its sessions.</p>
      )}
      {msg && <p className="settings__hint">{msg}</p>}
      {sessions.length > 0 && (
        <ul className="trout__sessions">
          {sessions.slice(0, 6).map((b) => (
            <li key={b.id}>
              <span>
                🟨 {slotLabel({ start: new Date(b.start).getTime(), end: new Date(b.end).getTime(), kind: 'free' })}
                {b.gcalEventId && <span className="dim small"> · on Google</span>}
              </span>
              <button className="icon-btn" title="Remove this session" onClick={() => store.remove('blocks', b.id, 'Removed session')}>
                ✕
              </button>
            </li>
          ))}
          {sessions.length > 6 && <li className="dim small">+{sessions.length - 6} more on the calendar</li>}
        </ul>
      )}
    </div>
  )
}

function CadenceForm({ cadence, initial, onBook }: { cadence: Cadence; initial: CadenceSchedule | null; onBook: (s: CadenceSchedule) => void }) {
  const [weekday, setWeekday] = useState<number | null>(initial?.weekday ?? (cadence === 'weekly' ? 1 : null))
  const [ordinal, setOrdinal] = useState<number>(initial?.ordinal ?? 1)
  const [time, setTime] = useState(initial?.time ?? store.settings.workStart ?? '09:00')
  const [count, setCount] = useState(initial?.count ?? DEFAULT_COUNT[cadence])
  const periodic = cadence === 'monthly' || cadence === 'quarterly'
  const sch: CadenceSchedule = { weekday: cadence === 'daily' || cadence === 'yearly' ? null : weekday, ordinal: periodic ? ordinal : null, time, count }
  return (
    <div className="cadform">
      {periodic && (
        <select value={ordinal} onChange={(e) => setOrdinal(Number(e.target.value))} aria-label="Which one in the period">
          {ORDINALS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
      {(cadence === 'weekly' || periodic) && (
        <select value={weekday ?? ''} onChange={(e) => setWeekday(e.target.value === '' ? null : Number(e.target.value))} aria-label="Day">
          {periodic && <option value="">work day</option>}
          {WEEKDAYS.map((d) => (
            <option key={d} value={d}>
              {dayName(d)}
            </option>
          ))}
        </select>
      )}
      {periodic && <span className="dim small">of each {cadence === 'monthly' ? 'month' : 'quarter'}</span>}
      {cadence === 'daily' && <span className="dim small">Every work day</span>}
      {cadence === 'yearly' && <span className="dim small">Each year on the due date</span>}
      <label className="cadform__time">
        at <input type="time" value={time} onChange={(e) => setTime(e.target.value || '09:00')} />
      </label>
      <label className="cadform__count">
        next <input type="number" min={1} max={24} value={count} onChange={(e) => setCount(Math.max(1, Math.min(24, Number(e.target.value) || 1)))} />
      </label>
      <button className="btn btn--sm btn--primary" onClick={() => onBook(sch)}>
        📅 Book {count}
      </button>
      <span className="cadform__desc dim small">{describeSchedule(cadence, sch)}</span>
    </div>
  )
}
