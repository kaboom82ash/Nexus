import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { store, usePlanner } from '../store'
import { routineHistory, setTaskRepeat } from '../actions'
import { bookCadence, DEFAULT_COUNT, describeSchedule, ORDINALS, planOccurrences, sessionsFor, sessionText, upcomingSessions } from '../cadence'
import { RoutineDialog, RoutineOccurrences } from './RoutineDialog'
import { RoutineWhenEditor } from './RoutineWhenEditor'
import { RoutineRecordsSetup } from './RoutineRecords'
import { RoutineSites } from './RoutineSites'
import { SlotDialog, type SlotDraft } from './SlotDialog'
import { formatHours, parseYmd } from '../dates'
import { slotLabel } from '../slots'
import { useNav } from '../ui'
import { CADENCE_LABEL, CADENCES, type Cadence, type CadenceSchedule, type RoutineOutputKind, type Task } from '../types'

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
  const [msg, setMsg] = useState<string | null>(null)
  const [setupOpen, setSetupOpen] = useState(false)
  const [bookOpen, setBookOpen] = useState(false)
  const [dlg, setDlg] = useState(false)

  if (task.recurrence === 'none' || !routine) {
    return (
      <div className="trout">
        <p className="settings__hint">
          Make this a routine: it comes back each period, keeps a history of when it was done (and what it produced), gets a ring on its workstream, and its
          sessions are booked for you.
          {task.status === 'done' && task.completedAt ? ` Its completion on ${new Date(task.completedAt).toLocaleDateString()} becomes the first entry.` : ''}
        </p>
        <RoutineSetup task={task} onSaved={setMsg} />
      </div>
    )
  }

  const history = routineHistory(routine.id)
  const lastDone = history.find((h) => !h.check.status || h.check.status === 'done')
  const open = routine.taskId ? p.get('tasks', routine.taskId) : undefined
  const sessions = open ? upcomingSessions(open.id) : []
  const isTask = (routine.kind ?? 'task') === 'task'
  const fmt = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

  return (
    <div className="trout">
      {/* Same field layout as the task's own fields above. */}
      <div className="fields">
        <label>
          How often
          <select value={task.recurrence} onChange={(e) => setTaskRepeat(task, e.target.value as Task['recurrence'])} aria-label="Routine cadence">
            {CADENCES.map((c) => (
              <option key={c} value={c}>
                {CADENCE_LABEL[c]}
              </option>
            ))}
            <option value="none">Not a routine (done once)</option>
          </select>
        </label>
        <label>
          Type
          <select value={routine.kind ?? 'task'} onChange={(e) => store.patch('routineItems', routine.id, { kind: e.target.value as 'task' | 'session' }, 'Changed routine type')}>
            <option value="task">☑ Task routine</option>
            <option value="session">🧱 Work session plan</option>
          </select>
        </label>
        <div className="fields__ro">
          <span>Last done</span>
          <b>{lastDone ? fmt(new Date(lastDone.at)) : 'Not yet'}</b>
          {lastDone && <span className="dim small">{ago(lastDone.at)}</span>}
        </div>
        <div className="fields__ro">
          <span>Next</span>
          {open && open.id !== task.id ? (
            <button className="linkish" onClick={() => nav.openTask(open.id)}>
              {open.dueDate ? fmt(parseYmd(open.dueDate)) : 'Open copy'} ↗
            </button>
          ) : (
            <b>{open?.dueDate ? fmt(parseYmd(open.dueDate)) : 'No date'}</b>
          )}
          <span className="dim small">{history.length} done so far</span>
        </div>
      </div>

      {/* The same cards as the routine window: Start / Done / Skip, hours, notes, record. */}
      <RoutineOccurrences item={routine} label={(t) => <div className="panel-sub">{t}</div>} />

      <button className="panel-sub panel-sub--toggle" onClick={() => setSetupOpen(!setupOpen)} aria-expanded={setupOpen}>
        🛠 When, records and websites <span className="dim">{setupOpen ? '▾' : '▸'}</span>
      </button>
      {setupOpen && (
        <div className="rdlg__settings trout__settings">
          <RoutineWhenEditor item={routine} locked />
          {isTask && <RoutineRecordsSetup item={routine} />}
          {isTask && <RoutineSites item={routine} />}
        </div>
      )}

      <button className="panel-sub panel-sub--toggle" onClick={() => setBookOpen(!bookOpen)} aria-expanded={bookOpen}>
        🗓 Book its sessions{sessions.length ? ` (${sessions.length} booked)` : ''} <span className="dim">{bookOpen ? '▾' : '▸'}</span>
      </button>
      {bookOpen && (
        <>
          {open ? <RoutineSetup key={routine.id + task.recurrence} task={open} onSaved={setMsg} /> : <p className="dim small">Open the next copy to book its sessions.</p>}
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
        </>
      )}
      {msg && <p className="settings__hint">{msg}</p>}
      <button className="btn btn--sm btn--ghost" onClick={() => setDlg(true)}>
        Open the routine window ↗
      </button>
      {dlg && createPortal(<RoutineDialog itemId={routine.id} onClose={() => setDlg(false)} />, document.body)}
    </div>
  )
}

const OUTPUTS: { value: RoutineOutputKind; label: string }[] = [
  { value: 'none', label: 'Nothing in particular' },
  { value: 'document', label: '📄 A document' },
  { value: 'task', label: '☐ A follow-up task' },
  { value: 'worksheet', label: '🧮 A worksheet to fill in' },
]

const HOW: Record<string, { icon: string; label: string }> = {
  session: { icon: '🟦', label: 'work session' },
  next: { icon: '🟩', label: 'next open slot' },
  fixed: { icon: '⏰', label: 'set time' },
  none: { icon: '⚠️', label: 'nothing open' },
}

/**
 * The routine as one form, step by step: how often, where its time comes
 * from (the project's work sessions, the next open slot, or a set day and
 * time), how long each takes, what it produces and when it starts, with a
 * preview of the next sessions before anything is booked.
 */
export function RoutineSetup({ task, onSaved }: { task: Task; onSaved?: (msg: string) => void }) {
  const p = usePlanner()
  const routine = task.routineId ? p.get('routineItems', task.routineId) : undefined
  const initial = routine?.schedule ?? null
  const sessions = sessionsFor(task)
  const projectSessions = p.list('routineSessions').filter((x) => x.projectId === task.projectId)
  const project = p.get('projects', task.projectId)
  const [cadence, setCadence] = useState<Cadence>(routine?.cadence ?? (task.recurrence !== 'none' ? task.recurrence : 'weekly'))
  const [mode, setMode] = useState<NonNullable<CadenceSchedule['mode']>>(initial?.mode ?? (initial ? 'fixed' : projectSessions.length ? 'session' : 'next'))
  const [sessionId, setSessionId] = useState<string | null>(initial?.sessionId ?? null)
  const [weekday, setWeekday] = useState<number | null>(initial?.weekday ?? 1)
  const [ordinal, setOrdinal] = useState<number>(initial?.ordinal ?? 1)
  const [time, setTime] = useState(initial?.time ?? store.settings.workStart ?? '09:00')
  const [count, setCount] = useState(initial?.count ?? DEFAULT_COUNT[cadence])
  const [hours, setHours] = useState(task.estimateHours || routine?.estimateHours || 0.5)
  const [outputKind, setOutputKind] = useState<RoutineOutputKind>(routine?.outputKind ?? 'none')
  const [outputNote, setOutputNote] = useState(routine?.outputNote ?? '')
  const [startDate, setStartDate] = useState(routine?.startDate ?? task.dueDate ?? new Date().toISOString().slice(0, 10))
  const [more, setMore] = useState<string | null>(null)
  const [slot, setSlot] = useState<SlotDraft | null>(null)
  const periodic = cadence === 'monthly' || cadence === 'quarterly'
  const sch: CadenceSchedule = {
    mode,
    sessionId: mode === 'session' ? sessionId : null,
    weekday: cadence === 'daily' || cadence === 'yearly' ? null : weekday,
    ordinal: periodic ? ordinal : null,
    time,
    count,
  }
  const from = useMemo(() => {
    const d = new Date(startDate + 'T00:00')
    return d.getTime() > Date.now() ? d : new Date()
  }, [startDate])
  const preview = useMemo(
    () => planOccurrences({ ...task, estimateHours: hours }, cadence, sch, from, from, false),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p, cadence, mode, sessionId, weekday, ordinal, time, count, hours, from, task.id],
  )
  const gaps = preview.filter((x) => x.how === 'none').length
  const fallbacks = preview.filter((x) => x.moved).length
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year' }[cadence]
  const summary = `${CADENCE_LABEL[cadence]}, ${describeSchedule(cadence, sch)}, ${formatHours(hours)} each${outputKind !== 'none' ? `, producing ${outputNote || OUTPUTS.find((o) => o.value === outputKind)!.label.replace(/^\S+ /, '').toLowerCase()}` : ''}.`

  const save = (book: boolean) => {
    const label = book ? `Set up routine “${task.title}”` : `Saved routine “${task.title}”`
    let msg = ''
    store.transact(label, () => {
      store.patch('tasks', task.id, { estimateHours: hours })
      if (task.recurrence !== cadence) setTaskRepeat(store.get('tasks', task.id)!, cadence)
      const t = store.get('tasks', task.id)!
      const r = t.routineId ? store.get('routineItems', t.routineId) : undefined
      if (!r) return
      store.patch('routineItems', r.id, { estimateHours: hours, outputKind, outputNote: outputNote || null, startDate, schedule: sch })
      const openTask = (r.taskId && store.get('tasks', r.taskId)) || t
      if (book) {
        const res = bookCadence(openTask.id, cadence, sch)
        msg = res.booked
          ? `Booked ${res.booked} session${res.booked === 1 ? '' : 's'}, ${describeSchedule(cadence, sch)}${res.moved ? ` (${res.moved} went to the next open slot)` : ''}. They move on to the next copy each time it is done.`
          : 'Saved. Nothing could be booked in that range.'
      } else msg = 'Saved. Book its sessions any time.'
    })
    onSaved?.(msg)
  }

  return (
    <div className="rsetup">
      <section className="rsetup__step">
        <div className="rsetup__head">
          <span className="rsetup__num">1</span> How often
        </div>
        <div className="rsetup__chips" role="radiogroup" aria-label="How often">
          {CADENCES.map((c) => (
            <button
              key={c}
              role="radio"
              aria-checked={cadence === c}
              className={`rsetup__chip ${cadence === c ? 'is-on' : ''}`}
              onClick={() => {
                setCadence(c)
                setCount(DEFAULT_COUNT[c])
              }}
            >
              🔁 {CADENCE_LABEL[c]}
            </button>
          ))}
        </div>
      </section>

      <section className="rsetup__step">
        <div className="rsetup__head">
          <span className="rsetup__num">2</span> When it gets done
        </div>
        <div className="rsetup__modes" role="radiogroup" aria-label="When it gets done">
          <button role="radio" aria-checked={mode === 'session'} className={`rsetup__mode ${mode === 'session' ? 'is-on' : ''}`} onClick={() => setMode('session')}>
            <span className="rsetup__micon">🟦</span>
            <b>In a project work session</b>
            <span className="small dim">{projectSessions.length ? `${projectSessions.length} session${projectSessions.length === 1 ? '' : 's'} on ${project?.name ?? 'the project'}` : 'None set on this project yet'}</span>
          </button>
          <button role="radio" aria-checked={mode === 'next'} className={`rsetup__mode ${mode === 'next' ? 'is-on' : ''}`} onClick={() => setMode('next')}>
            <span className="rsetup__micon">🟩</span>
            <b>Next open time slot</b>
            <span className="small dim">First free time each {unit}, around your calendar</span>
          </button>
          <button role="radio" aria-checked={mode === 'fixed'} className={`rsetup__mode ${mode === 'fixed' ? 'is-on' : ''}`} onClick={() => setMode('fixed')}>
            <span className="rsetup__micon">⏰</span>
            <b>A set day and time</b>
            <span className="small dim">e.g. every Monday at 9</span>
          </button>
        </div>
        {mode === 'session' && (
          <div className="rsetup__detail">
            {projectSessions.length ? (
              <div className="rsetup__sessions" role="radiogroup" aria-label="Which work session">
                <label className={`rsetup__sess ${!sessionId ? 'is-on' : ''}`}>
                  <input type="radio" checked={!sessionId} onChange={() => setSessionId(null)} /> Any of {sessions.length > 1 ? 'these' : 'its'} sessions
                  <span className="small dim">{sessions.map((x) => x.label || 'Work session').join(', ')}</span>
                </label>
                {projectSessions.map((x) => (
                  <label key={x.id} className={`rsetup__sess ${sessionId === x.id ? 'is-on' : ''}`}>
                    <input type="radio" checked={sessionId === x.id} onChange={() => setSessionId(x.id)} /> {sessionText(x)}
                    {x.workstreamId && <span className="small dim">{p.get('workstreams', x.workstreamId)?.name}</span>}
                  </label>
                ))}
              </div>
            ) : (
              <p className="settings__hint">This project has no work sessions yet, so each occurrence goes to the next open slot until you add one.</p>
            )}
            <button
              className="btn btn--sm"
              onClick={() => setSlot({ weekday: 1, startMin: 9 * 60, endMin: 11 * 60, target: `p:${task.projectId}` })}
            >
              ＋ Add a work session
            </button>
            <span className="small dim"> When a session is full, it takes the next open slot that {unit}.</span>
          </div>
        )}
        {mode === 'fixed' && (
          <div className="rsetup__detail cadform">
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
            {periodic && <span className="dim small">of each {unit}</span>}
            {cadence === 'daily' && <span className="dim small">Every work day</span>}
            {cadence === 'yearly' && <span className="dim small">Each year on the start date</span>}
            <label className="cadform__time">
              at <input type="time" value={time} onChange={(e) => setTime(e.target.value || '09:00')} aria-label="Time" />
            </label>
          </div>
        )}
      </section>

      <section className="rsetup__step rsetup__step--row">
        <div>
          <div className="rsetup__head">
            <span className="rsetup__num">3</span> Effort
          </div>
          <label className="rsetup__field">
            Each time takes
            <select value={hours} onChange={(e) => setHours(Number(e.target.value))} aria-label="Hours each time">
              {[0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8].map((h) => (
                <option key={h} value={h}>
                  {formatHours(h)}
                </option>
              ))}
            </select>
          </label>
          <label className="rsetup__field">
            Keep booked ahead
            <input type="number" min={1} max={24} value={count} onChange={(e) => setCount(Math.max(1, Math.min(24, Number(e.target.value) || 1)))} aria-label="How many ahead" />
          </label>
          <label className="rsetup__field">
            Starts
            <input type="date" value={startDate} onChange={(e) => e.target.value && setStartDate(e.target.value)} aria-label="Start date" />
          </label>
        </div>
        <div>
          <div className="rsetup__head">
            <span className="rsetup__num">4</span> What it produces
          </div>
          <select value={outputKind} onChange={(e) => setOutputKind(e.target.value as RoutineOutputKind)} aria-label="Output">
            {OUTPUTS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {outputKind !== 'none' && outputKind !== 'worksheet' && (
            <input
              className="rsetup__note"
              placeholder={outputKind === 'document' ? 'e.g. Monthly status report' : 'e.g. Send the summary to the client'}
              value={outputNote}
              onChange={(e) => setOutputNote(e.target.value)}
              aria-label="Output description"
            />
          )}
          {routine && (
            <button className="btn btn--sm btn--ghost" onClick={() => setMore(routine.id)} title="Worksheet columns, a Claude prompt to run, sections">
              ⚙ More (worksheet, prompt)…
            </button>
          )}
          {!routine && outputKind === 'worksheet' && <p className="small dim">Save first, then set up the worksheet under More.</p>}
        </div>
      </section>

      <section className="rsetup__step">
        <div className="rsetup__head">
          <span className="rsetup__num">5</span> Preview: next {preview.length}
        </div>
        <ul className="rsetup__preview">
          {preview.map((x, i) => (
            <li key={i} className={`is-${x.how} ${x.moved ? 'is-moved' : ''}`}>
              <span title={HOW[x.how].label}>{HOW[x.how].icon}</span>
              {x.how === 'none' ? (
                <span>
                  {x.start.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}: no open time this {unit}
                </span>
              ) : (
                <span>{slotLabel({ start: x.start.getTime(), end: x.end.getTime(), kind: 'free' })}</span>
              )}
              <span className="small dim">{x.moved ? 'session full, next open slot' : HOW[x.how].label}</span>
            </li>
          ))}
        </ul>
        {(gaps > 0 || fallbacks > 0) && (
          <p className="small dim">
            {fallbacks > 0 && `${fallbacks} fall outside the work session because it is already full. `}
            {gaps > 0 && `${gaps} ${unit}${gaps === 1 ? ' has' : 's have'} no open time; try a shorter time or another option.`}
          </p>
        )}
      </section>

      <div className="rsetup__foot">
        <div className="rsetup__summary">
          <span className="dim small">Summary</span> {summary}
        </div>
        <div className="row">
          <button className="btn btn--ghost btn--sm" onClick={() => save(false)}>
            Save only
          </button>
          <button className="btn btn--primary" onClick={() => save(true)}>
            📅 Save &amp; book {count}
          </button>
        </div>
      </div>
      {more && createPortal(<RoutineDialog itemId={more} onClose={() => setMore(null)} />, document.body)}
      {slot && <SlotDialog draft={slot} onClose={() => setSlot(null)} />}
    </div>
  )
}
