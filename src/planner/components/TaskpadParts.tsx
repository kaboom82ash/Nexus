import { useState } from 'react'
import { store, newId, usePlanner } from '../store'
import { runStepAgent } from '../claude'
import { defaultStepModel, hasKeyFor, keyHint, modelName } from '../aiModels'
import { InlineText } from '../ui'
import { ModelSelect } from './ModelSelect'
import type { SmartParts, Subtask, Task } from '../types'

const SMART: { key: keyof SmartParts; letter: string; label: string; hint: string }[] = [
  { key: 'specific', letter: 'S', label: 'Specific', hint: 'What exactly will be done, and by whom?' },
  { key: 'measurable', letter: 'M', label: 'Measurable', hint: 'How will you know it is done? A number, a file, a yes from someone.' },
  { key: 'achievable', letter: 'A', label: 'Achievable', hint: 'What makes it doable: time, people, tools you have?' },
  { key: 'relevant', letter: 'R', label: 'Relevant', hint: 'Why it matters for the project or workstream.' },
  { key: 'timeBound', letter: 'T', label: 'Time-bound', hint: 'By when? A date or a deadline.' },
]

const EMPTY_SMART: SmartParts = { specific: '', measurable: '', achievable: '', relevant: '', timeBound: '' }

/** One sentence built from the SMART parts. */
export function smartSentence(s: SmartParts): string {
  const bits = [
    s.specific.trim(),
    s.measurable.trim() && `done when ${s.measurable.trim().replace(/^done when\s*/i, '')}`,
    s.timeBound.trim() && `by ${s.timeBound.trim().replace(/^by\s*/i, '')}`,
  ].filter(Boolean)
  const main = bits.join(', ')
  const why = s.relevant.trim() ? ` This matters because ${s.relevant.trim().replace(/^because\s*/i, '')}.` : ''
  const how = s.achievable.trim() ? ` Doable with ${s.achievable.trim().replace(/^with\s*/i, '')}.` : ''
  return main ? `${main.charAt(0).toUpperCase()}${main.slice(1)}.${why}${how}`.replace(/\.\./g, '.') : ''
}

interface Suggestion {
  objective: string
  subtasks: { title: string; prompt: string }[]
  prompts: { title: string; prompt: string }[]
  tips: string[]
}

function parseSuggestion(text: string): Suggestion {
  const raw = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as Record<string, unknown>
  const list = (v: unknown) => (Array.isArray(v) ? v : []) as Record<string, unknown>[]
  return {
    objective: typeof raw.objective === 'string' ? raw.objective.slice(0, 1000) : '',
    subtasks: list(raw.subtasks)
      .map((x) => ({ title: String(x.title ?? '').slice(0, 200), prompt: String(x.prompt ?? '').slice(0, 4000) }))
      .filter((x) => x.title)
      .slice(0, 15),
    prompts: list(raw.prompts)
      .map((x) => ({ title: String(x.title ?? '').slice(0, 200), prompt: String(x.prompt ?? '').slice(0, 4000) }))
      .filter((x) => x.title && x.prompt)
      .slice(0, 8),
    tips: (Array.isArray(raw.tips) ? raw.tips : []).map((t) => String(t).slice(0, 300)).slice(0, 6),
  }
}

/** What Claude sees about a task: titles, dates and the objective, never file or email contents. */
function taskBrief(task: Task): string {
  const pr = store.get('projects', task.projectId)
  const ws = store.get('workstreams', task.workstreamId)
  return [
    `Task: ${task.title}`,
    pr ? `Project: ${pr.name}` : '',
    ws ? `Workstream: ${ws.name}` : '',
    task.objective?.trim() ? `Objective: ${task.objective.trim()}` : '',
    task.dueDate ? `Due: ${task.dueDate}` : '',
    task.estimateHours ? `Estimate: ${task.estimateHours} hours` : '',
    task.subtasks.length ? `Steps so far:\n${task.subtasks.map((s) => `- ${s.title}${s.done ? ' (done)' : ''}`).join('\n')}` : '',
    task.notes?.trim() ? `Notes:\n${task.notes.trim().slice(0, 3000)}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * The task's objective: type it, or build it with the SMART helper. ✨ Suggest
 * asks the chosen model for steps, prompts and tips; ticked ones are added as
 * steps, each with its prompt and model, ready to run.
 */
export function TaskObjective({ task }: { task: Task }) {
  const [smartOpen, setSmartOpen] = useState(false)
  const [smart, setSmart] = useState<SmartParts>(task.smart ?? EMPTY_SMART)
  const [model, setModel] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [sug, setSug] = useState<Suggestion | null>(null)
  const [pick, setPick] = useState<Set<string>>(new Set())
  const set = (c: Partial<Task>, label = 'Edited objective') => store.patch('tasks', task.id, c, label)
  const useModel = model || defaultStepModel()

  const suggest = async () => {
    if (!hasKeyFor(useModel)) return setErr(keyHint(useModel))
    setBusy(true)
    setErr('')
    setSug(null)
    try {
      const res = await runStepAgent({
        system:
          'You help someone plan one task in their planner. Be concrete and short. Steps are things a person does, in order, each a few words. A step gets a prompt only when an AI model could do or draft that step; the prompt is written to the model, in plain words, and says what to produce.',
        text: `${taskBrief(task)}\n\nSuggest: a sharper one-sentence SMART objective (specific, measurable, achievable, relevant, time-bound), 3 to 8 steps to reach it, up to 4 standalone prompts that would help (research, drafting, checking), and up to 3 short tips.\nReply with JSON only, no code fences: {"objective":"...","subtasks":[{"title":"...","prompt":"... or empty"}],"prompts":[{"title":"...","prompt":"..."}],"tips":["..."]}`,
        materials: [],
        pages: [],
        search: false,
        model: useModel,
        usage: { feature: 'Taskpad suggest', label: task.title, taskId: task.id, projectId: task.projectId },
      })
      const s = parseSuggestion(res.text)
      setSug(s)
      setPick(new Set([...s.subtasks.map((_, i) => `s${i}`), ...(s.objective && !task.objective?.trim() ? ['obj'] : [])]))
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const accept = () => {
    if (!sug) return
    const steps: Subtask[] = [
      ...sug.subtasks.filter((_, i) => pick.has(`s${i}`)).map((x) => ({ id: newId(), title: x.title, done: false, ...(x.prompt.trim() ? { prompt: x.prompt.trim(), model } : {}) })),
      ...sug.prompts.filter((_, i) => pick.has(`p${i}`)).map((x) => ({ id: newId(), title: x.title, done: false, prompt: x.prompt, model })),
    ]
    store.transact('Built steps with AI', () => {
      if (pick.has('obj') && sug.objective) set({ objective: sug.objective })
      if (steps.length) set({ subtasks: [...task.subtasks, ...steps] }, 'Added steps')
    })
    setSug(null)
  }
  const toggle = (k: string) => setPick((s) => (s.has(k) ? new Set([...s].filter((x) => x !== k)) : new Set([...s, k])))

  return (
    <section className="tpad__sec tobj" aria-label="Objective">
      <div className="panel-sub tobj__head">
        🎯 Objective
        <span className="grow" />
        <button className={`btn btn--sm ${smartOpen ? 'btn--primary' : ''}`} onClick={() => setSmartOpen(!smartOpen)} aria-expanded={smartOpen} title="Build the objective from Specific, Measurable, Achievable, Relevant, Time-bound">
          SMART
        </button>
      </div>
      <InlineText multiline className="tobj__text" value={task.objective ?? ''} placeholder="What does done look like? (Ctrl+Enter to save)" onSave={(v) => set({ objective: v.trim() || null })} />
      {smartOpen && (
        <div className="tsmart">
          {SMART.map((f) => (
            <label key={f.key} className="tsmart__row">
              <span className="tsmart__letter" title={f.label}>
                {f.letter}
              </span>
              <span className="tsmart__field">
                <span className="small dim">
                  <b>{f.label}</b> · {f.hint}
                </span>
                <input value={smart[f.key]} onChange={(e) => setSmart({ ...smart, [f.key]: e.target.value })} aria-label={f.label} />
              </span>
            </label>
          ))}
          <div className="row wrap">
            <span className="small dim grow">{smartSentence(smart) || 'Fill in the parts and the objective is written for you.'}</span>
            <button
              className="btn btn--sm btn--primary"
              disabled={!smartSentence(smart)}
              onClick={() => {
                set({ objective: smartSentence(smart), smart })
                setSmartOpen(false)
              }}
            >
              Use as objective
            </button>
          </div>
        </div>
      )}
      <div className="row wrap tobj__ai">
        <button className="btn btn--sm" disabled={busy} onClick={suggest} title="Suggest steps, prompts and tips for this objective">
          {busy ? '✨ Thinking…' : '✨ Suggest steps & prompts'}
        </button>
        <ModelSelect value={model} onChange={setModel} allowDefault label="Model for suggestions and steps" />
      </div>
      {err && <p className="warn-text small">{err}</p>}
      {sug && (
        <div className="tsug">
          <div className="small dim">From {modelName(useModel)}. Tick what you agree with, then build it out.</div>
          {sug.objective && (
            <label className="tsug__row">
              <input type="checkbox" checked={pick.has('obj')} onChange={() => toggle('obj')} />
              <span>
                <b>Objective:</b> {sug.objective}
              </span>
            </label>
          )}
          {sug.subtasks.length > 0 && <div className="panel-sub">Steps</div>}
          {sug.subtasks.map((x, i) => (
            <label key={`s${i}`} className="tsug__row">
              <input type="checkbox" checked={pick.has(`s${i}`)} onChange={() => toggle(`s${i}`)} />
              <span>
                {x.title}
                {x.prompt && <span className="tsug__prompt">✨ {x.prompt}</span>}
              </span>
            </label>
          ))}
          {sug.prompts.length > 0 && <div className="panel-sub">Suggested prompts</div>}
          {sug.prompts.map((x, i) => (
            <label key={`p${i}`} className="tsug__row">
              <input type="checkbox" checked={pick.has(`p${i}`)} onChange={() => toggle(`p${i}`)} />
              <span>
                <b>{x.title}</b>
                <span className="tsug__prompt">✨ {x.prompt}</span>
              </span>
            </label>
          ))}
          {sug.tips.length > 0 && (
            <ul className="tsug__tips small">
              {sug.tips.map((t, i) => (
                <li key={i}>💡 {t}</li>
              ))}
            </ul>
          )}
          <div className="row wrap">
            <button className="btn btn--sm btn--primary" disabled={!pick.size} onClick={accept}>
              Build out {[...pick].filter((k) => k !== 'obj').length || ''} step{[...pick].filter((k) => k !== 'obj').length === 1 ? '' : 's'}
              {pick.has('obj') ? ' + objective' : ''}
            </button>
            <span className="small dim">Steps with a prompt run on {modelName(useModel)}; you can change each one’s model.</span>
            <span className="grow" />
            <button className="btn btn--sm btn--ghost" onClick={() => setSug(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

// A step's last result stays in this browser only.
const resultKey = (taskId: string, subId: string) => `nexus.planner.subResult.${taskId}.${subId}`

/** The task's steps: tick them off; a step with a prompt can run on its model. */
export function TaskSteps({ task }: { task: Task }) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [, bump] = useState(0)
  const set = (subtasks: Subtask[], label = 'Updated steps') => store.patch('tasks', task.id, { subtasks }, label)
  const patchSub = (id: string, c: Partial<Subtask>, label?: string) => set(task.subtasks.map((x) => (x.id === id ? { ...x, ...c } : x)), label)
  const done = task.subtasks.filter((s) => s.done).length

  const run = async (s: Subtask) => {
    const m = s.model || defaultStepModel()
    if (!hasKeyFor(m)) return setErr(keyHint(m))
    setBusy(s.id)
    setErr('')
    try {
      const res = await runStepAgent({
        system: 'You do one step of a task for someone. Reply in Markdown with the result itself, starting with the most useful part, no preamble.',
        text: `${taskBrief(task)}\n\nThis step: ${s.title}\n\nWhat to do:\n${s.prompt}`,
        materials: [],
        pages: [],
        search: true,
        model: m,
        usage: { feature: 'Taskpad step', label: `${task.title} · ${s.title}`, taskId: task.id, projectId: task.projectId },
      })
      localStorage.setItem(resultKey(task.id, s.id), res.text)
      setOpen(s.id)
      bump((n) => n + 1)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="tpad__sec" aria-label="Steps">
      <div className="panel-sub">
        ☑ Steps {task.subtasks.length > 0 && <span className="small dim">· {done} of {task.subtasks.length} done</span>}
      </div>
      <ol className="tsteps">
        {task.subtasks.map((s) => {
          const result = localStorage.getItem(resultKey(task.id, s.id))
          const isOpen = open === s.id
          return (
            <li key={s.id} className={`tstep ${s.done ? 'is-done' : ''}`}>
              <div className="tstep__row">
                <input type="checkbox" checked={s.done} onChange={() => patchSub(s.id, { done: !s.done }, s.done ? 'Unticked' : 'Ticked')} aria-label={`Done: ${s.title}`} />
                <InlineText value={s.title} onSave={(v) => (v ? patchSub(s.id, { title: v }) : set(task.subtasks.filter((x) => x.id !== s.id), 'Removed step'))} />
                <span className="grow" />
                {s.prompt && (
                  <button className="btn btn--sm" disabled={busy === s.id} onClick={() => run(s)} title={`Run this step’s prompt on ${modelName(s.model || defaultStepModel())}`}>
                    {busy === s.id ? '…' : '▶ Run'}
                  </button>
                )}
                <button className={`icon-btn ${s.prompt ? 'is-on' : ''}`} onClick={() => setOpen(isOpen ? null : s.id)} title={s.prompt ? 'Prompt and result' : 'Add an AI prompt to this step'} aria-expanded={isOpen}>
                  ✨
                </button>
              </div>
              {isOpen && (
                <div className="tstep__more">
                  <textarea rows={3} defaultValue={s.prompt ?? ''} placeholder="What should the AI do for this step?" aria-label="Prompt" onBlur={(e) => e.target.value.trim() !== (s.prompt ?? '') && patchSub(s.id, { prompt: e.target.value.trim() || null }, 'Edited step prompt')} />
                  <div className="row wrap">
                    <ModelSelect value={s.model} onChange={(id) => patchSub(s.id, { model: id }, 'Changed step model')} allowDefault label="Model for this step" />
                    {result && (
                      <button
                        className="btn btn--sm btn--ghost"
                        onClick={() => {
                          set(task.subtasks, 'Kept result')
                          store.patch('tasks', task.id, { notes: `${task.notes ? `${task.notes}\n\n` : ''}${s.title}:\n${result}` }, 'Added step result to notes')
                        }}
                        title="Copy the result into the task notes"
                      >
                        ↧ To notes
                      </button>
                    )}
                  </div>
                  {result && <pre className="tstep__result">{result}</pre>}
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {err && <p className="warn-text small">{err}</p>}
      <input
        className="addrow"
        placeholder="+ Add a step"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && text.trim()) {
            set([...task.subtasks, { id: newId(), title: text.trim(), done: false }], 'Added step')
            setText('')
          }
        }}
      />
    </section>
  )
}

/** Notifications for this task, routine or project from the last two weeks and the next, newest first. */
export function RecentNotifications({ taskId, routineId, projectId }: { taskId?: string | null; routineId?: string | null; projectId: string | null }) {
  const p = usePlanner()
  const now = Date.now()
  const span = 14 * 86400000
  const list = p
    .list('reminders')
    .filter((r) => (taskId && r.taskId === taskId) || (routineId && r.routineId === routineId) || (projectId && r.projectId === projectId))
    .filter((r) => Math.abs(new Date(r.doneAt ?? r.at).getTime() - now) < span)
    .sort((a, b) => (b.doneAt ?? b.at).localeCompare(a.doneAt ?? a.at))
    .slice(0, 8)
  return (
    <section className="ssec tnotes" aria-label="Recent notifications">
      <div className="ssec__head">
        <span className="ssec__icon" style={{ ['--ssec-c' as string]: '#f59e0b' }}>
          🔔
        </span>
        <b>Recent notifications</b>
        {list.length > 0 && <span className="ssec__count">{list.length}</span>}
      </div>
      <div className="ssec__content">
        {list.length ? (
          list.map((r) => {
            const at = new Date(r.doneAt ?? r.at)
            const up = !r.doneAt && at.getTime() <= now
            return (
              <div key={r.id} className={`ssec__row ${up ? 'is-up' : ''}`}>
                <span>{r.doneAt ? '✓' : up ? '🔔' : '⏰'}</span>
                <span className="grow">{r.title}</span>
                <span className="small dim">{at.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
              </div>
            )
          })
        ) : (
          <p className="small dim">Nothing in the last two weeks or the next.</p>
        )}
      </div>
    </section>
  )
}
