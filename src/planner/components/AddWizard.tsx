import { useEffect, useRef, useState } from 'react'
import { store, usePlanner } from '../store'
import { scheduleSoon } from '../scheduleOps'
import { setNowPick } from '../nowPick'
import { createProject, createTask, createWorkstream, sortedProjects, startTask, workstreamsOf } from '../actions'
import { formatDate, formatHours, parseHumanDate } from '../dates'
import type { Priority, Recurrence } from '../types'
import { SlotPlanner } from './SlotPlanner'
import { bookSlot, scheduleBest, slotLabel, type SlotSuggestion } from '../slots'
import { useNav } from '../ui'
import { WsRoutineRing } from './RoutineRings'
import { wsColor } from './WsStyle'

type Step = 1 | 2 | 3 | 4

const ESTIMATES = [0.25, 0.5, 1, 2, 3, 4]
const DUES: { label: string; icon: string; key: string | null }[] = [
  { label: 'No date', icon: '∅', key: null },
  { label: 'Today', icon: '☀️', key: 'today' },
  { label: 'Tomorrow', icon: '🌅', key: 'tomorrow' },
  { label: 'Friday', icon: '📅', key: 'fri' },
  { label: 'Next week', icon: '⏭', key: 'next week' },
]
const PRIORITIES: { value: Priority; label: string; icon: string }[] = [
  { value: 'high', label: 'High', icon: '🔴' },
  { value: 'med', label: 'Normal', icon: '🟡' },
  { value: 'low', label: 'Low', icon: '⚪' },
]
const LAST_KEY = 'nexus.planner.wizardLast'
const WHEN_KEY = 'nexus.planner.wizardWhen'
const REPEATS: { value: Recurrence; label: string }[] = [
  { value: 'none', label: 'Once' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'yearly', label: 'Yearly' },
]

/**
 * Adding work as a short process: pick a project, pick a workstream, then
 * add tasks with big buttons for time, due date and priority.
 */
export function AddWizard({
  defaults,
  onClose,
}: {
  defaults: { projectId?: string; workstreamId?: string }
  onClose: () => void
}) {
  const p = usePlanner()
  const nav = useNav()
  const wsDefault = defaults.workstreamId ? p.get('workstreams', defaults.workstreamId) : undefined
  const [projectId, setProjectId] = useState<string | null>(wsDefault?.projectId ?? defaults.projectId ?? null)
  const [workstreamId, setWorkstreamId] = useState<string | null>(wsDefault?.id ?? null)
  const [step, setStep] = useState<Step>(wsDefault ? 3 : defaults.projectId ? 2 : 1)
  const [newName, setNewName] = useState('')
  const [adding, setAdding] = useState(false)

  const last = (() => {
    try {
      return JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}') as { estimate?: number; priority?: Priority }
    } catch {
      return {}
    }
  })()
  const [title, setTitle] = useState('')
  const [estimate, setEstimate] = useState<number>(last.estimate ?? 1)
  const [due, setDue] = useState<string | null>(null)
  const [priority, setPriority] = useState<Priority>(last.priority ?? 'med')
  const [thisWeek, setThisWeek] = useState(false)
  const [repeat, setRepeat] = useState<Recurrence>('none')
  const [slot, setSlot] = useState<SlotSuggestion | null>(null)
  const [showWhen, setShowWhen] = useState(() => localStorage.getItem(WHEN_KEY) !== '0')
  const [added, setAdded] = useState<string[]>([])
  const [objective, setObjective] = useState('')
  const titleRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (step === 3) titleRef.current?.focus()
  }, [step])

  // Option buttons don't take focus, so Enter keeps adding from the title box.
  const keepFocus = (e: React.MouseEvent) => e.preventDefault()

  const project = projectId ? p.get('projects', projectId) : undefined
  const workstream = workstreamId ? p.get('workstreams', workstreamId) : undefined
  const projects = sortedProjects().filter((x) => x.status !== 'done')

  const pickProject = (id: string) => {
    setProjectId(id)
    setWorkstreamId(null)
    setAdding(false)
    setNewName('')
    // A project with one workstream needs no second question.
    const streams = workstreamsOf(id)
    if (streams.length === 1) {
      setWorkstreamId(streams[0].id)
      setStep(3)
    } else setStep(2)
  }
  const pickWorkstream = (id: string) => {
    setWorkstreamId(id)
    setAdding(false)
    setNewName('')
    setStep(3)
  }

  /** Save adds it; Work now also starts it and opens it in work mode; Schedule books its time too. */
  const addTask = (then: 'save' | 'work' | 'schedule' = 'save') => {
    const t = title.trim()
    if (!t || !projectId || !workstreamId) return
    const task = createTask({ title: t, projectId, workstreamId, estimateHours: estimate, priority, dueDate: due, thisWeek, recurrence: repeat })
    if (objective.trim()) store.patch('tasks', task.id, { objective: objective.trim() }, 'Set objective')
    let when = slot ? slotLabel(slot) : ''
    if (slot) bookSlot(task.id, slot)
    else if (then === 'schedule') when = scheduleBest(task.id) ?? scheduleSoon(task.id) ?? 'no free time in the next 3 weeks'
    localStorage.setItem(LAST_KEY, JSON.stringify({ estimate, priority }))
    if (then === 'work') {
      startTask(store.get('tasks', task.id) ?? task)
      setNowPick(`task:${task.id}`)
      onClose()
      nav.go({ name: 'now' })
      return
    }
    setAdded((a) => [`${t}${when ? ` · ${when}` : ''}${repeat !== 'none' ? ` · ${repeat} routine` : ''}`, ...a])
    setTitle('')
    setObjective('')
    setSlot(null)
    setRepeat('none')
    titleRef.current?.focus()
  }

  const steps: { n: Step; label: string; value?: string }[] = [
    { n: 1, label: 'Project', value: project ? `${project.icon} ${project.name}` : undefined },
    { n: 2, label: 'Workstream', value: workstream?.name },
    { n: 3, label: 'Tasks', value: added.length ? `${added.length} added` : undefined },
    { n: 4, label: 'Done' },
  ]
  const canGo = (n: Step) => n === 1 || (n === 2 && !!projectId) || (n === 3 && !!workstreamId) || (n === 4 && added.length > 0)

  return (
    <div className="wiz">
      <ol className="wiz__steps">
        {steps.map((s) => (
          <li key={s.n} className={`wiz__step ${step === s.n ? 'is-on' : ''} ${step > s.n ? 'is-done' : ''}`}>
            <button disabled={!canGo(s.n)} onClick={() => setStep(s.n)}>
              <span className="wiz__num">{step > s.n ? '✓' : s.n}</span>
              <span className="wiz__steplabel">
                {s.label}
                {s.value && <small>{s.value}</small>}
              </span>
            </button>
          </li>
        ))}
      </ol>

      {step === 1 && (
        <section>
          <h3 className="wiz__q">Which project is this for?</h3>
          <div className="wiz__tiles">
            {projects.map((pr) => {
              const open = p.list('tasks').filter((t) => t.projectId === pr.id && t.status !== 'done').length
              return (
                <button
                  key={pr.id}
                  className={`wiz__tile ${pr.id === projectId ? 'is-on' : ''}`}
                  style={{ ['--c' as string]: pr.color }}
                  onClick={() => pickProject(pr.id)}
                >
                  <span className="wiz__icon">{pr.icon}</span>
                  <span className="wiz__name">{pr.name}</span>
                  <span className="wiz__sub">{open} open</span>
                </button>
              )
            })}
            <NewTile
              label="New project"
              adding={adding}
              setAdding={setAdding}
              value={newName}
              setValue={setNewName}
              onCreate={(name) => {
                const pr = createProject(name)
                pickProject(pr.id)
              }}
            />
          </div>
        </section>
      )}

      {step === 2 && project && (
        <section>
          <h3 className="wiz__q">
            Which workstream in <span style={{ color: project.color }}>{project.name}</span>?
          </h3>
          <div className="wiz__tiles">
            {workstreamsOf(project.id).map((w) => {
              const all = p.list('tasks').filter((t) => t.workstreamId === w.id)
              const done = all.filter((t) => t.status === 'done').length
              return (
                <button
                  key={w.id}
                  className={`wiz__tile ${w.id === workstreamId ? 'is-on' : ''}`}
                  style={{ ['--c' as string]: wsColor(w, project.color) }}
                  onClick={() => pickWorkstream(w.id)}
                >
                  <span className="wiz__icon wiz__icon--ring">
                    <WsRoutineRing wsId={w.id} color={wsColor(w, project.color)} size={34} />
                  </span>
                  <span className="wiz__name">
                    {w.name}
                  </span>
                  <span className="wiz__sub">
                    {all.length - done} open{all.length ? ` · ${done}/${all.length} done` : ''}
                  </span>
                  <span className="wiz__bar">
                    <span style={{ width: `${all.length ? (done / all.length) * 100 : 0}%` }} />
                  </span>
                </button>
              )
            })}
            <NewTile
              label="New workstream"
              adding={adding}
              setAdding={setAdding}
              value={newName}
              setValue={setNewName}
              onCreate={(name) => pickWorkstream(createWorkstream(project.id, name).id)}
            />
          </div>
          <div className="wiz__nav">
            <button className="btn btn--lg" onClick={() => setStep(1)}>
              ← Back
            </button>
          </div>
        </section>
      )}

      {step === 3 && project && workstream && (
        <section>
          <h3 className="wiz__q">
            What needs doing in{' '}
            <span style={{ color: project.color }}>
              {project.name} › {workstream.name}
            </span>
            ?
          </h3>
          <input
            ref={titleRef}
            className="wiz__title"
            placeholder="Type a task, press Enter to add it"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addTask()
              }
            }}
          />
          <input
            className="wiz__objective"
            placeholder="🎯 Objective, optional: what does done look like?"
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addTask()
              }
            }}
            aria-label="Objective"
          />
          <div className="wiz__group">
            <div className="wiz__glabel">⏱ How long?</div>
            <div className="wiz__chips">
              {ESTIMATES.map((h) => (
                <button key={h} onMouseDown={keepFocus} className={`wiz__chip ${estimate === h ? 'is-on' : ''}`} onClick={() => setEstimate(h)}>
                  {formatHours(h)}
                </button>
              ))}
            </div>
          </div>
          <div className="wiz__group">
            <div className="wiz__glabel">📅 When is it due?</div>
            <div className="wiz__chips">
              {DUES.map((d) => {
                const value = d.key ? parseHumanDate(d.key) : null
                return (
                  <button key={d.label} onMouseDown={keepFocus} className={`wiz__chip ${due === value ? 'is-on' : ''}`} onClick={() => setDue(value)} title={value ? formatDate(value) : ''}>
                    <span>{d.icon}</span> {d.label}
                  </button>
                )
              })}
              <label className={`wiz__chip wiz__chip--date ${due && !DUES.some((d) => d.key && parseHumanDate(d.key) === due) ? 'is-on' : ''}`}>
                🗓 <input type="date" value={due ?? ''} onChange={(e) => setDue(e.target.value || null)} aria-label="Pick a date" />
              </label>
            </div>
          </div>
          <div className="wiz__group">
            <div className="wiz__glabel">🚩 Priority</div>
            <div className="wiz__chips">
              {PRIORITIES.map((x) => (
                <button key={x.value} onMouseDown={keepFocus} className={`wiz__chip ${priority === x.value ? 'is-on' : ''}`} onClick={() => setPriority(x.value)}>
                  <span>{x.icon}</span> {x.label}
                </button>
              ))}
              <button onMouseDown={keepFocus} className={`wiz__chip ${thisWeek ? 'is-on' : ''}`} onClick={() => setThisWeek(!thisWeek)}>
                ⭐ Do this week
              </button>
            </div>
          </div>
          <div className="wiz__group">
            <div className="wiz__glabel">🔁 Done once, or a routine?</div>
            <div className="wiz__chips">
              {REPEATS.map((r) => (
                <button key={r.value} onMouseDown={keepFocus} className={`wiz__chip ${repeat === r.value ? 'is-on' : ''}`} onClick={() => setRepeat(r.value)}>
                  {r.label}
                </button>
              ))}
            </div>
            {repeat !== 'none' && <div className="small dim wiz__hint">A {repeat} routine with a ring on {workstream.name}: it comes back each period. Ticking the task or the ring ticks both.</div>}
          </div>
          <div className="wiz__group">
            <button
              type="button"
              className="wiz__glabel wiz__glabel--toggle"
              onMouseDown={keepFocus}
              onClick={() => {
                localStorage.setItem(WHEN_KEY, showWhen ? '0' : '1')
                setShowWhen(!showWhen)
              }}
              aria-expanded={showWhen}
            >
              🗓 When will you work on it? {slot ? <b className="wiz__picked">{slotLabel(slot)}</b> : <span className="dim">(optional)</span>} <span className="dim">{showWhen ? '▾' : '▸'}</span>
            </button>
            {showWhen && (
              <SlotPlanner projectId={project.id} workstreamId={workstream.id} hours={estimate} dueDate={due} value={slot} onPick={setSlot} color={wsColor(workstream, project.color)} />
            )}
          </div>
          <div className="wiz__nav">
            <button className="btn btn--lg" onClick={() => setStep(workstreamsOf(project.id).length > 1 ? 2 : 1)}>
              ← Back
            </button>
            <span className="grow" />
            <button className="btn btn--lg btn--primary" onClick={() => addTask('work')} disabled={!title.trim()} title="Add it, start its timer and open it in work mode">
              ▶ Work now
            </button>
            <button className="btn btn--lg" onClick={() => addTask('schedule')} disabled={!title.trim()} title={slot ? `Add it and book ${slotLabel(slot)}` : 'Add it and book the next free slot'}>
              🗓 Schedule
            </button>
            <button className="btn btn--lg" onClick={() => addTask('save')} disabled={!title.trim()} title="Add it and type the next one (Enter)">
              💾 Save
            </button>
            <button className="btn btn--lg" onClick={() => setStep(4)} disabled={!added.length}>
              Finish →
            </button>
          </div>
          {added.length > 0 && (
            <ul className="wiz__added">
              {added.map((t, i) => (
                <li key={`${t}${i}`}>
                  <span className="wiz__tick">✓</span> {t}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {step === 4 && project && workstream && (
        <section className="wiz__done">
          <div className="wiz__bigtick">✓</div>
          <h3 className="wiz__q">
            Added {added.length} task{added.length === 1 ? '' : 's'} to {project.name} › {workstream.name}
          </h3>
          <div className="wiz__tiles wiz__tiles--actions">
            <button
              className="wiz__tile"
              style={{ ['--c' as string]: project.color }}
              onClick={() => {
                setAdded([])
                setStep(3)
              }}
            >
              <span className="wiz__icon">＋</span>
              <span className="wiz__name">Add more here</span>
            </button>
            <button className="wiz__tile" onClick={() => setStep(1)}>
              <span className="wiz__icon">🗂</span>
              <span className="wiz__name">Another project</span>
            </button>
            <button
              className="wiz__tile"
              onClick={() => {
                onClose()
                nav.go({ name: 'workstream', id: workstream.id })
              }}
            >
              <span className="wiz__icon">🕘</span>
              <span className="wiz__name">Set its time slot</span>
              <span className="wiz__sub">e.g. weekdays 9–11</span>
            </button>
            <button
              className="wiz__tile"
              onClick={() => {
                onClose()
                sessionStorage.setItem('nexus.planner.calFocus', `w:${workstream.id}`)
                nav.go({ name: 'calendar' })
              }}
            >
              <span className="wiz__icon">✨</span>
              <span className="wiz__name">Plan my week</span>
              <span className="wiz__sub">open the calendar</span>
            </button>
          </div>
          <div className="wiz__nav">
            <span className="grow" />
            <button className="btn btn--lg btn--primary" onClick={onClose}>
              Close
            </button>
          </div>
        </section>
      )}
    </div>
  )
}

function NewTile({
  label,
  adding,
  setAdding,
  value,
  setValue,
  onCreate,
}: {
  label: string
  adding: boolean
  setAdding: (v: boolean) => void
  value: string
  setValue: (v: string) => void
  onCreate: (name: string) => void
}) {
  if (!adding)
    return (
      <button className="wiz__tile wiz__tile--new" onClick={() => setAdding(true)}>
        <span className="wiz__icon">＋</span>
        <span className="wiz__name">{label}</span>
      </button>
    )
  return (
    <div className="wiz__tile wiz__tile--new is-on">
      <input
        autoFocus
        className="wiz__newinput"
        placeholder={`${label} name`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && value.trim()) onCreate(value.trim())
          if (e.key === 'Escape') setAdding(false)
        }}
      />
      <button className="btn btn--primary" disabled={!value.trim()} onClick={() => onCreate(value.trim())}>
        Create
      </button>
    </div>
  )
}

