import { useState } from 'react'
import { store, newId, usePlanner } from '../store'
import { runStepAgent } from '../claude'
import { defaultStepModel, hasKeyFor, keyHint, modelName } from '../aiModels'
import { InlineText } from '../ui'
import { ModelSelect } from './ModelSelect'
import type { RoutineItem, RoutineStep, SmartParts, Subtask, Task } from '../types'
import { allInput, money, sum, tokens, type AiTag } from '../aiUsage'
import { ResultAttachment } from './Markdown'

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

/** Steps can carry AI prompts and run: the task's own choice, else on when a step already has a prompt. */
export const automationOn = (task: Task) => task.automate ?? task.subtasks.some((s) => !!s.prompt)

/** How many notifications Recent notifications shows for a task, routine or project. */
export function recentNotificationCount({ taskId, routineId, projectId }: { taskId?: string | null; routineId?: string | null; projectId: string | null }) {
  const now = Date.now()
  return Math.min(
    8,
    store
      .list('reminders')
      .filter((r) => (taskId && r.taskId === taskId) || (routineId && r.routineId === routineId) || (projectId && r.projectId === projectId))
      .filter((r) => Math.abs(new Date(r.doneAt ?? r.at).getTime() - now) < 14 * 86400000).length,
  )
}

/** AI calls made for this task or routine: count, tokens and estimated cost. */
export function AiUsageLine({ taskId, routineId }: { taskId?: string | null; routineId?: string | null }) {
  const p = usePlanner()
  const calls = p.list('aiCalls').filter((c) => (taskId && c.taskId === taskId) || (routineId && c.routineId === routineId))
  if (!calls.length) return <span className="small dim taiuse">No AI used yet</span>
  const t = sum(calls)
  return (
    <span className="small dim taiuse" title={`Input ${tokens(allInput(t))} tokens · output ${tokens(t.outputTokens)} tokens${t.unpriced ? ` · ${t.unpriced} call(s) without a price` : ''}`}>
      🪙 {t.calls} AI call{t.calls === 1 ? '' : 's'} · {tokens(allInput(t) + t.outputTokens)} tokens · {money(t.usd)}
    </span>
  )
}

export interface SuggestedStep {
  title: string
  prompt: string | null
}

/**
 * An objective: type it, or build it with the SMART helper. The model picked
 * here is the default for its suggestions and steps. ✨ Suggest asks that model
 * for steps, prompts and tips; ticked ones are built out as steps.
 */
export function ObjectiveBox({
  value,
  smart: smartIn,
  model,
  onPatch,
  brief,
  usage,
  usageIds,
  onSteps,
  stepsWord = 'steps',
}: {
  value: string | null | undefined
  smart: SmartParts | null | undefined
  model: string | null | undefined
  onPatch: (c: { objective?: string | null; smart?: SmartParts | null; aiModel?: string | null }, label: string) => void
  brief: () => string
  usage: AiTag
  usageIds: { taskId?: string | null; routineId?: string | null }
  onSteps: (steps: SuggestedStep[], model: string | null, objective: string | null) => void
  stepsWord?: string
}) {
  const [smartOpen, setSmartOpen] = useState(false)
  const [smart, setSmart] = useState<SmartParts>(smartIn ?? EMPTY_SMART)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [sug, setSug] = useState<Suggestion | null>(null)
  const [pick, setPick] = useState<Set<string>>(new Set())
  const useModel = model || defaultStepModel()

  const suggest = async () => {
    if (!hasKeyFor(useModel)) return setErr(keyHint(useModel))
    setBusy(true)
    setErr('')
    setSug(null)
    try {
      const res = await runStepAgent({
        system:
          'You help someone plan work in their planner. Be concrete and short. Steps are things a person does, in order, each a few words. A step gets a prompt only when an AI model could do or draft that step; the prompt is written to the model, in plain words, and says what to produce.',
        text: `${brief()}\n\nSuggest: a sharper one-sentence SMART objective (specific, measurable, achievable, relevant, time-bound), 3 to 8 steps to reach it, up to 4 standalone prompts that would help (research, drafting, checking), and up to 3 short tips.\nReply with JSON only, no code fences: {"objective":"...","subtasks":[{"title":"...","prompt":"... or empty"}],"prompts":[{"title":"...","prompt":"..."}],"tips":["..."]}`,
        materials: [],
        pages: [],
        search: false,
        model: useModel,
        usage: { feature: 'Taskpad suggest', ...usage },
      })
      const s = parseSuggestion(res.text)
      setSug(s)
      setPick(new Set([...s.subtasks.map((_, i) => `s${i}`), ...(s.objective && !value?.trim() ? ['obj'] : [])]))
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const accept = () => {
    if (!sug) return
    const steps: SuggestedStep[] = [
      ...sug.subtasks.filter((_, i) => pick.has(`s${i}`)).map((x) => ({ title: x.title, prompt: x.prompt.trim() || null })),
      ...sug.prompts.filter((_, i) => pick.has(`p${i}`)).map((x) => ({ title: x.title, prompt: x.prompt })),
    ]
    onSteps(steps, model ?? null, pick.has('obj') && sug.objective ? sug.objective : null)
    setSug(null)
  }
  const toggle = (k: string) => setPick((s) => (s.has(k) ? new Set([...s].filter((x) => x !== k)) : new Set([...s, k])))
  const n = [...pick].filter((k) => k !== 'obj').length

  return (
    <section className="tpad__sec tobj" aria-label="Objective">
      <div className="panel-sub tobj__head">
        🎯 Objective
        <span className="grow" />
        <button className={`btn btn--sm ${smartOpen ? 'btn--primary' : ''}`} onClick={() => setSmartOpen(!smartOpen)} aria-expanded={smartOpen} title="Build the objective from Specific, Measurable, Achievable, Relevant, Time-bound">
          SMART
        </button>
      </div>
      <InlineText multiline className="tobj__text" value={value ?? ''} placeholder="What does done look like? (Ctrl+Enter to save)" onSave={(v) => onPatch({ objective: v.trim() || null }, 'Edited objective')} />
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
                onPatch({ objective: smartSentence(smart), smart }, 'Set SMART objective')
                setSmartOpen(false)
              }}
            >
              Use as objective
            </button>
          </div>
        </div>
      )}
      <div className="row wrap tobj__ai">
        <button className="btn btn--sm" disabled={busy} onClick={suggest} title={`Suggest steps, prompts and tips with ${modelName(useModel)}`}>
          {busy ? '✨ Thinking…' : '✨ Suggest steps & prompts'}
        </button>
        <ModelSelect value={model} onChange={(id) => onPatch({ aiModel: id }, 'Changed AI model')} allowDefault label="Default model for suggestions and steps" defaultLabel="Settings default" />
        <AiUsageLine {...usageIds} />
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
              Build out {n || ''} {n === 1 ? stepsWord.replace(/s$/, '') : stepsWord}
              {pick.has('obj') ? ' + objective' : ''}
            </button>
            <span className="small dim">Steps with a prompt run on {modelName(useModel)} unless you pick another for a step.</span>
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

/** A suggested step as a routine step: one with a prompt runs with AI and writes Markdown. */
export function toRoutineStep(x: SuggestedStep, model: string | null, fromTask: boolean): RoutineStep {
  return {
    id: newId(),
    title: x.title,
    ...(x.prompt
      ? { auto: { inputs: [{ id: newId(), kind: fromTask ? ('taskNotes' as const) : ('text' as const), ...(fromTask ? {} : { text: '' }) }], action: 'summarise' as const, prompt: x.prompt, output: 'md' as const, model } }
      : {}),
  }
}

/** The task's objective. For a routine task, built-out steps go on the routine (they come back each time). */
export function TaskObjective({ task }: { task: Task }) {
  const routine = task.routineId ? store.get('routineItems', task.routineId) : undefined
  return (
    <ObjectiveBox
      value={task.objective}
      smart={task.smart}
      model={task.aiModel}
      onPatch={(c, label) => store.patch('tasks', task.id, c, label)}
      brief={() => taskBrief(task)}
      usage={{ label: task.title, taskId: task.id, projectId: task.projectId, routineId: task.routineId ?? null }}
      usageIds={{ taskId: task.id, routineId: task.routineId ?? null }}
      onSteps={(steps, model, objective) =>
        store.transact('Built steps with AI', () => {
          if (objective) store.patch('tasks', task.id, { objective }, 'Set objective')
          if (!steps.length) return
          if (routine) store.patch('routineItems', routine.id, { steps: [...(routine.steps ?? []), ...steps.map((x) => toRoutineStep(x, model, true))] }, 'Added routine steps')
          else
            store.patch(
              'tasks',
              task.id,
              { subtasks: [...task.subtasks, ...steps.map((x) => ({ id: newId(), title: x.title, done: false, ...(x.prompt ? { prompt: x.prompt, model } : {}) }))], ...(steps.some((x) => x.prompt) ? { automate: true } : {}) },
              'Added steps',
            )
        })
      }
    />
  )
}

/** A routine's objective, for a routine with no task. */
export function RoutineObjective({ item }: { item: RoutineItem }) {
  const pr = item.projectId ? store.get('projects', item.projectId) : undefined
  return (
    <ObjectiveBox
      value={item.objective}
      smart={item.smart}
      model={item.aiModel}
      onPatch={(c, label) => store.patch('routineItems', item.id, c, label)}
      brief={() =>
        [
          `Routine (${item.cadence}): ${item.title}`,
          pr ? `Project: ${pr.name}` : '',
          item.objective?.trim() ? `Objective each time: ${item.objective.trim()}` : '',
          item.steps?.length ? `Steps so far:\n${item.steps.map((s) => `- ${s.title}`).join('\n')}` : '',
        ]
          .filter(Boolean)
          .join('\n')
      }
      usage={{ label: item.title, routineId: item.id, projectId: item.projectId ?? null }}
      usageIds={{ routineId: item.id }}
      onSteps={(steps, model, objective) =>
        store.transact('Built steps with AI', () => {
          if (objective) store.patch('routineItems', item.id, { objective }, 'Set objective')
          if (steps.length) store.patch('routineItems', item.id, { steps: [...(item.steps ?? []), ...steps.map((x) => toRoutineStep(x, model, false))] }, 'Added routine steps')
        })
      }
    />
  )
}

// A step's last result stays in this browser only.
const resultKey = (taskId: string, subId: string) => `nexus.planner.subResult.${taskId}.${subId}`
const metaKey = (taskId: string, subId: string) => `nexus.planner.subResultMeta.${taskId}.${subId}`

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
  const auto = automationOn(task)

  const run = async (s: Subtask) => {
    const m = s.model || task.aiModel || defaultStepModel()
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
      localStorage.setItem(metaKey(task.id, s.id), `${modelName(m)} · ${new Date().toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`)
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
      <div className="panel-sub tsteps__head">
        ☑ Steps {task.subtasks.length > 0 && <span className="small dim">· {done} of {task.subtasks.length} done</span>}
        <span className="grow" />
        <label className="tauto" title={auto ? 'Automation on: steps can carry an AI prompt and run' : 'Automation off: steps are a plain checklist'}>
          <input type="checkbox" role="switch" checked={auto} onChange={() => store.patch('tasks', task.id, { automate: !auto }, auto ? 'Turned automation off' : 'Turned automation on')} />
          <span>⚙ Automation</span>
        </label>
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
                {auto && s.prompt && (
                  <button className="btn btn--sm" disabled={busy === s.id} onClick={() => run(s)} title={`Run this step’s prompt on ${modelName(s.model || task.aiModel || defaultStepModel())}`}>
                    {busy === s.id ? '…' : '▶ Run'}
                  </button>
                )}
                {auto && <button className={`icon-btn ${s.prompt ? 'is-on' : ''}`} onClick={() => setOpen(isOpen ? null : s.id)} title={s.prompt ? 'Prompt and result' : 'Add an AI prompt to this step'} aria-expanded={isOpen}>
                  ✨
                </button>}
              </div>
              {auto && isOpen && (
                <div className="tstep__more">
                  <textarea rows={3} defaultValue={s.prompt ?? ''} placeholder="What should the AI do for this step?" aria-label="Prompt" onBlur={(e) => e.target.value.trim() !== (s.prompt ?? '') && patchSub(s.id, { prompt: e.target.value.trim() || null }, 'Edited step prompt')} />
                  <div className="row wrap">
                    <ModelSelect value={s.model} onChange={(id) => patchSub(s.id, { model: id }, 'Changed step model')} allowDefault label="Model for this step" defaultId={task.aiModel} defaultLabel={task.aiModel ? 'Task model' : 'Default'} />
                  </div>
                </div>
              )}
              {auto && result && (
                <ResultAttachment
                  title={s.title}
                  text={result}
                  meta={localStorage.getItem(metaKey(task.id, s.id)) ?? undefined}
                  defaultOpen={isOpen}
                  onToNotes={() => store.patch('tasks', task.id, { notes: `${task.notes ? `${task.notes}\n\n` : ''}${s.title}:\n${result}` }, 'Added step result to notes')}
                  onRemove={() => {
                    localStorage.removeItem(resultKey(task.id, s.id))
                    localStorage.removeItem(metaKey(task.id, s.id))
                    bump((n) => n + 1)
                  }}
                />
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
