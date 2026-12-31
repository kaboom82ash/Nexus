import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Modal } from '../../components/Modal'
import { newId, usePlanner } from '../store'
import { errorText, useNav } from '../ui'
import { hasKeyFor, keyHint, modelName, providerOf } from '../aiModels'
import { ModelSelect } from './ModelSelect'
import { money, tokens } from '../aiUsage'
import { recordFolderOf, routineSites } from '../routineRecords'
import { checkFor, periodKeyLabel } from '../routines'
import { ResultAttachment } from './Markdown'
import { ACTION_LABEL, OUTPUT_LABEL, cachedResult, logStepFailure, resultText, runStep, saveStepResult, stepModel, stepNeedsFiles, type StepRunResult } from '../stepRunner'
import { LinkFilePicker, type PickedFile } from './LinkFile'
import { openFileRef } from './RoutineRecords'
import type { RoutineItem, RoutineStep, StepAction, StepAuto, StepInput, StepOutputKind, TaskOutput } from '../types'

const INPUT_LABEL: Record<StepInput['kind'], string> = {
  step: '⬆ An earlier step’s result',
  site: '🌐 A website',
  search: '🔎 A web search',
  file: '📄 A project file',
  askFile: '📎 Files added each run',
  text: '🗒 Notes or pasted text',
  contacts: '👤 This step’s people',
  taskNotes: '✎ The task’s notes',
}

const pickedToOutput = (f: PickedFile): TaskOutput => ({
  name: f.title,
  url: f.url || null,
  source: f.source,
  sourceId: f.meta.sourceId ? String(f.meta.sourceId) : null,
  ref: f.source === 'web' ? null : f.externalId,
  mime: f.meta.mimeType ? String(f.meta.mimeType) : null,
  attachedAt: new Date().toISOString(),
})

/** Setup for a step an AI model runs: inputs, what to do, the model, and what it produces. */
export function StepAutoSetup({ item, step, onChange }: { item: RoutineItem; step: RoutineStep; onChange: (auto: StepAuto | null, label: string) => void }) {
  const auto = step.auto
  const [picking, setPicking] = useState<string | null>(null)
  const steps = item.steps ?? []
  const earlier = steps.slice(0, Math.max(0, steps.findIndex((s) => s.id === step.id)))
  const sites = routineSites(item.id)
  const where = recordFolderOf(item)
  if (!auto)
    return (
      <div className="sauto sauto--off">
        <b>⚙ Inputs → Output</b>
        <span className="small dim">This step is done by hand. To have AI (Claude or ChatGPT) do it, set what it reads (inputs, such as an earlier step, a website or a file) and what it makes (output, such as a Markdown, Excel, Word or PDF file).</span>
        <button className="btn btn--sm btn--primary" onClick={() => onChange({ inputs: earlier.length ? [{ id: newId(), kind: 'step', stepId: earlier[earlier.length - 1].id }] : [], action: 'find', output: 'md' }, 'Automated a step')}>
          + Set inputs and output
        </button>
      </div>
    )
  const set = (c: Partial<StepAuto>, label = 'Changed the step’s automation') => onChange({ ...auto, ...c }, label)
  const setInput = (id: string, c: Partial<StepInput>) => set({ inputs: auto.inputs.map((i) => (i.id === id ? { ...i, ...c } : i)) })
  return (
    <div className="sauto">
      <div className="row">
        <b className="grow">⚙ Inputs → Output (run with {modelName(stepModel(step))})</b>
        <button className="btn btn--sm btn--ghost" onClick={() => confirm('Stop running this step with AI? Its setup is removed.') && onChange(null, 'Made the step manual')}>
          Make it manual
        </button>
      </div>

      <div className="sauto__sec">
        <span className="sauto__label">1. Inputs</span>
        {auto.inputs.length === 0 && <span className="small dim">None yet. Add what the model should read.</span>}
        {auto.inputs.map((inp) => (
          <div key={inp.id} className="sauto__input">
            <span className="sauto__kind">{INPUT_LABEL[inp.kind]}</span>
            {inp.kind === 'step' && (
              <select value={inp.stepId ?? ''} onChange={(e) => setInput(inp.id, { stepId: e.target.value })} aria-label="Which step">
                <option value="">Pick a step…</option>
                {earlier.map((s, i) => (
                  <option key={s.id} value={s.id}>
                    {i + 1}. {s.title}
                  </option>
                ))}
              </select>
            )}
            {inp.kind === 'site' && (
              <>
                <input list={`sites-${step.id}`} placeholder="https://…" defaultValue={inp.url ?? ''} aria-label="Website address" onBlur={(e) => {
                  let v = e.target.value.trim()
                  if (v && !/^https?:\/\//i.test(v)) v = `https://${v}`
                  if (v !== (inp.url ?? '')) setInput(inp.id, { url: v || null, login: sites.find((b) => b.url === v)?.needsLogin ?? inp.login ?? false })
                }} />
                <datalist id={`sites-${step.id}`}>
                  {sites.map((b) => (
                    <option key={b.id} value={b.url}>
                      {b.title}
                    </option>
                  ))}
                </datalist>
                <label className="sauto__check">
                  <input type="checkbox" checked={!!inp.login} onChange={(e) => setInput(inp.id, { login: e.target.checked })} /> 🔒 needs login
                </label>
              </>
            )}
            {inp.kind === 'search' && <input placeholder="What to search for" defaultValue={inp.query ?? ''} aria-label="Search for" onBlur={(e) => e.target.value.trim() !== (inp.query ?? '') && setInput(inp.id, { query: e.target.value.trim() })} />}
            {inp.kind === 'file' &&
              (inp.file ? (
                <span className="row">
                  <span className="small">📄 {inp.file.name}</span>
                  <button className="btn btn--sm btn--ghost" onClick={() => setPicking(picking === inp.id ? null : inp.id)}>
                    Change
                  </button>
                </span>
              ) : (
                <button className="btn btn--sm" onClick={() => setPicking(picking === inp.id ? null : inp.id)}>
                  📎 Pick a file
                </button>
              ))}
            {inp.kind === 'askFile' && <span className="small dim">You add them each time you run it (PDF, CSV, Excel, Word, text).</span>}
            {inp.kind === 'text' && <textarea rows={2} defaultValue={inp.text ?? ''} placeholder="Notes or text the model should use" aria-label="Notes" onBlur={(e) => e.target.value.trim() !== (inp.text ?? '') && setInput(inp.id, { text: e.target.value.trim() })} />}
            {inp.kind === 'contacts' && <span className="small dim">{(step.contactIds ?? []).length ? `${step.contactIds!.length} linked` : 'Add people to the step above'}</span>}
            {inp.kind === 'taskNotes' && <span className="small dim">{item.taskId ? 'The routine task’s notes' : 'Only for a routine made from a task'}</span>}
            <button className="icon-btn" title="Remove this input" onClick={() => set({ inputs: auto.inputs.filter((i) => i.id !== inp.id) }, 'Removed a step input')}>
              ✕
            </button>
            {picking === inp.id && (
              <div className="tout__picker sauto__picker">
                <LinkFilePicker
                  projectId={item.projectId ?? ''}
                  onPick={(f) => {
                    setInput(inp.id, { file: pickedToOutput(f) })
                    setPicking(null)
                  }}
                />
              </div>
            )}
          </div>
        ))}
        <select
          value=""
          aria-label="Add an input"
          onChange={(e) => {
            const kind = e.target.value as StepInput['kind']
            if (!kind) return
            set({ inputs: [...auto.inputs, { id: newId(), kind, ...(kind === 'step' && earlier.length ? { stepId: earlier[earlier.length - 1].id } : {}) }] }, 'Added a step input')
          }}
        >
          <option value="">+ Add an input…</option>
          {(Object.keys(INPUT_LABEL) as StepInput['kind'][])
            .filter((k) => k !== 'step' || earlier.length)
            .map((k) => (
              <option key={k} value={k}>
                {INPUT_LABEL[k]}
              </option>
            ))}
        </select>
      </div>

      <div className="sauto__sec">
        <span className="sauto__label">2. What to do</span>
        <select value={auto.action} onChange={(e) => set({ action: e.target.value as StepAction })} aria-label="Action">
          {(Object.keys(ACTION_LABEL) as StepAction[]).map((a) => (
            <option key={a} value={a}>
              {ACTION_LABEL[a]}
            </option>
          ))}
        </select>
        <textarea
          rows={3}
          defaultValue={auto.prompt ?? ''}
          placeholder="Notes for the model, in your words: what to look for and how to lay it out. e.g. Find the closing balance and every payment over $500, as a table."
          aria-label="Notes for the model"
          onBlur={(e) => e.target.value.trim() !== (auto.prompt ?? '') && set({ prompt: e.target.value.trim() || null }, 'Changed the step’s notes')}
        />
      </div>

      <div className="sauto__sec">
        <span className="sauto__label">3. Model</span>
        <ModelSelect value={auto.model} allowDefault onChange={(id) => set({ model: id }, id ? `Set the step to run with ${modelName(id)}` : 'Set the step to use the default model')} />
        {providerOf(stepModel(step)) === 'openai' && (auto.inputs.some((i) => i.kind === 'site' && !i.login) ? <span className="small dim">ChatGPT can’t open a web address directly: it looks the page up with web search instead.</span> : null)}
        {!hasKeyFor(stepModel(step)) && <span className="small warn-text">{keyHint(stepModel(step))}</span>}
      </div>

      <div className="sauto__sec">
        <span className="sauto__label">4. Output</span>
        <select value={auto.output} onChange={(e) => set({ output: e.target.value as StepOutputKind, template: null, intoRecord: null })} aria-label="Output">
          {(Object.keys(OUTPUT_LABEL) as StepOutputKind[]).map((o) => (
            <option key={o} value={o}>
              {OUTPUT_LABEL[o]}
            </option>
          ))}
        </select>
        {(auto.output === 'xlsx' || auto.output === 'docx' || auto.output === 'pdf') && (
          <div className="row wrap">
            <label className="sauto__check">
              <input type="radio" checked={!auto.template && !auto.intoRecord} onChange={() => set({ template: null, intoRecord: null })} /> New {auto.output === 'xlsx' ? 'workbook' : 'document'}
            </label>
            {auto.output === 'xlsx' && (
              <label className="sauto__check" title="Writes into this period’s record file (made from the routine’s template)">
                <input type="radio" checked={!!auto.intoRecord} onChange={() => set({ intoRecord: true, template: null })} /> This period’s record
              </label>
            )}
            <label className="sauto__check">
              <input type="radio" checked={!!auto.template} onChange={() => setPicking('template')} /> Fill a template{auto.template ? `: ${auto.template.name}` : '…'}
            </label>
            {auto.template && (
              <button className="btn btn--sm btn--ghost" onClick={() => setPicking(picking === 'template' ? null : 'template')}>
                Change
              </button>
            )}
          </div>
        )}
        {picking === 'template' && (
          <div className="tout__picker sauto__picker">
            <LinkFilePicker
              projectId={item.projectId ?? ''}
              onPick={(f) => {
                set({ template: pickedToOutput(f), intoRecord: null }, 'Attached a template to the step')
                setPicking(null)
              }}
            />
            <p className="small dim">{auto.output === 'docx' ? 'A Word file with placeholders in curly brackets, such as {total} or {month}.' : auto.output === 'pdf' ? 'A PDF form: one with boxes you can type into. The model fills each box by its name.' : 'An Excel file with labels next to the cells to fill.'} Each run saves a filled copy; the template is not changed.</p>
          </div>
        )}
        {auto.output !== 'text' && (
          <>
            <input defaultValue={auto.fileName ?? ''} placeholder={`File name (default: ${step.title})`} aria-label="File name" onBlur={(e) => e.target.value.trim() !== (auto.fileName ?? '') && set({ fileName: e.target.value.trim() || null })} />
            <span className="small dim">{auto.intoRecord ? 'Written into this period’s record.' : where ? `Saved to 📁 ${where.src.label} / ${where.path}, named with the period.` : 'Connect a folder on this computer to the project to save files.'}</span>
          </>
        )}
      </div>
    </div>
  )
}

/** Last run of an automated step for this occurrence, and its file. */
export function StepRunInfo({ item, period, step }: { item: RoutineItem; period: string; step: RoutineStep }) {
  const nav = useNav()
  const s = checkFor(item.id, period)?.stepState?.[step.id]
  const last = s?.runs?.[s.runs.length - 1]
  const text = cachedResult(item.id, period, step.id)
  if (!last && !s?.output && !text) return null
  return (
    <>
    <div className="sauto__info small">
      {last && (
        <span className={last.ok ? '' : 'warn-text'}>
          {last.ok ? '✓ Ran' : '⚠ Failed'} {new Date(last.startedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
          {last.endedAt ? ` · ${Math.max(1, Math.round((new Date(last.endedAt).getTime() - new Date(last.startedAt).getTime()) / 1000))}s` : ''}
          {last.model ? ` · ${modelName(last.model)}` : ''}
          {last.calls ? ` · ${tokens((last.inputTokens ?? 0) + (last.outputTokens ?? 0))} tokens · ${money(last.usd ?? 0)}` : ''}
          {last.error ? ` · ${last.error}` : ''}
        </span>
      )}
      {s?.output && (
        <button className="btn btn--sm" onClick={() => openFileRef(s.output!).catch((e) => nav.toast(errorText(e)))} title="Open the file">
          📄 {s.output.name}
        </button>
      )}
      {last?.read?.length ? <span className="dim" title={last.read.join('\n')}>read {last.read.length} source{last.read.length > 1 ? 's' : ''}</span> : null}
    </div>
    {text && <ResultAttachment title={step.title} text={text} meta={last?.model ? modelName(last.model) : undefined} defaultOpen={false} />}
    </>
  )
}

type Phase = { k: 'ready' } | { k: 'running'; msg: string } | { k: 'review'; run: StepRunResult } | { k: 'error'; msg: string } | { k: 'saving' }

/**
 * Runs automated steps in order, starting at `startId`: each result is shown
 * for review (and can be edited) before anything is written. Stops at the
 * next manual step, or after one step when `only` is set.
 */
export function StepRunDialog({ item, period, startId, only, onClose }: { item: RoutineItem; period: string; startId: string; only?: boolean; onClose: () => void }) {
  usePlanner()
  const nav = useNav()
  const steps = item.steps ?? []
  const [cur, setCur] = useState(startId)
  const step = steps.find((s) => s.id === cur)
  const [phase, setPhase] = useState<Phase>({ k: 'ready' })
  const [files, setFiles] = useState<File[]>([])
  const [ctl, setCtl] = useState<AbortController | null>(null)
  const [startedAt, setStartedAt] = useState('')
  const [done, setDone] = useState<string[]>([])
  const autoRan = useRef<string | null>(null)
  const needFiles = step ? stepNeedsFiles(step) : false
  /** The model for this run (unset: the step's own, else the default). */
  const [pick, setPick] = useState<string | null>(null)
  const model = step ? stepModel(step, pick) : ''
  const keyOk = !!model && hasKeyFor(model)
  useEffect(() => {
    // The first step waits for ▶ Run (so the model can be changed). Later
    // steps in the same run start on their own once the one before is saved.
    if (!step?.auto || phase.k !== 'ready' || needFiles || !keyOk || autoRan.current === cur || cur === startId) return
    autoRan.current = cur
    void run()
  }, [cur, phase.k]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!step?.auto) return null

  async function run() {
    if (!step?.auto) return
    const c = new AbortController()
    setCtl(c)
    const at = new Date().toISOString()
    const runId = newId()
    setStartedAt(at)
    setPhase({ k: 'running', msg: 'Starting…' })
    try {
      const r = await runStep(item, period, step, { files, signal: c.signal, model, runId, onStep: (msg) => setPhase({ k: 'running', msg }) })
      setPhase({ k: 'review', run: r })
    } catch (e) {
      const msg = errorText(e)
      logStepFailure(item, period, step, at, msg, model, runId)
      setPhase({ k: 'error', msg })
    } finally {
      setCtl(null)
    }
  }

  const accept = async (r: StepRunResult) => {
    setPhase({ k: 'saving' })
    try {
      const out = await saveStepResult(item, period, step, r, startedAt)
      setDone((d) => [...d, `${step.title}${out ? ` → ${out.name}` : ''}`])
      const i = steps.findIndex((s) => s.id === step.id)
      const next = steps[i + 1]
      if (only || !next) {
        nav.toast(out ? `Saved ${out.name}` : `Done: ${step.title}`)
        onClose()
        return
      }
      if (!next.auto) {
        nav.toast(`Next is a manual step: ${next.title}`)
        onClose()
        return
      }
      setCur(next.id)
      setPick(null)
      setFiles([])
      setPhase({ k: 'ready' })
    } catch (e) {
      setPhase({ k: 'error', msg: errorText(e) })
    }
  }

  return createPortal(
    <Modal onClose={() => (ctl ? ctl.abort() : onClose())}>
      <div className="srun">
        <div className="row">
          <h3 className="grow">
            ⚙ {step.title} · {periodKeyLabel(period)}
          </h3>
          <button className="icon-btn" aria-label="Close" onClick={() => (ctl ? ctl.abort() : onClose())}>
            ✕
          </button>
        </div>
        {done.length > 0 && <p className="small dim">Done in this run: {done.join(' · ')}</p>}
        <p className="small dim">
          {ACTION_LABEL[step.auto.action]} → {OUTPUT_LABEL[step.auto.output]}. You check the result before anything is written. Websites are only read.
        </p>
        {!keyOk && <p className="warn-text">{keyHint(model)}</p>}
        {phase.k === 'ready' && (
          <div className="srun__files">
            <label className="small row">
              Run with <ModelSelect value={model} onChange={(id) => setPick(id)} label="Model for this run" />
            </label>
            {needFiles && (
              <label className="btn btn--sm">
                📎 Add files for this run
                <input type="file" multiple hidden accept=".pdf,.csv,.txt,.md,.xlsx,.docx,.json,.html" onChange={(e) => setFiles([...files, ...Array.from(e.target.files ?? [])])} />
              </label>
            )}
            {files.map((f) => (
              <span key={f.name} className="small">
                📄 {f.name}
              </span>
            ))}
            <button className="btn btn--sm btn--primary" disabled={!keyOk} onClick={() => void run()} data-keep-label>
              ▶ Run
            </button>
          </div>
        )}
        {phase.k === 'running' && (
          <div className="row">
            <span className="grow">⏳ {phase.msg}</span>
            <button className="btn btn--sm btn--ghost" onClick={() => ctl?.abort()}>
              Stop
            </button>
          </div>
        )}
        {phase.k === 'saving' && <p>Saving…</p>}
        {phase.k === 'error' && (
          <>
            <p className="warn-text">{phase.msg}</p>
            <div className="row">
              <button className="btn btn--sm btn--primary" onClick={() => void run()}>
                ↻ Try again
              </button>
              <button className="btn btn--sm btn--ghost" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        )}
        {phase.k === 'review' && <StepReview step={step} run={phase.run} onRetry={() => void run()} onAccept={(r) => void accept(r)} onStop={onClose} />}
      </div>
    </Modal>,
    document.body,
  )
}

function StepReview({ step, run, onRetry, onAccept, onStop }: { step: RoutineStep; run: StepRunResult; onRetry: () => void; onAccept: (r: StepRunResult) => void; onStop: () => void }) {
  const r = run.result
  const [text, setText] = useState(r.kind === 'text' ? r.text : '')
  const [vals, setVals] = useState<Record<string, string>>(() =>
    r.kind === 'cells' ? Object.fromEntries(r.cells.map((c, i) => [String(i), String(c.value)])) : r.kind === 'fields' ? { ...r.fields } : {},
  )
  const [pick, setPick] = useState<Record<string, boolean>>(() => (r.kind === 'cells' ? Object.fromEntries(r.cells.map((_, i) => [String(i), true])) : {}))
  const edited = (): StepRunResult => {
    if (r.kind === 'text') return { ...run, result: { ...r, text } }
    if (r.kind === 'cells')
      return {
        ...run,
        result: {
          ...r,
          cells: r.cells.flatMap((c, i) => (pick[String(i)] ? [{ ...c, value: typeof c.value === 'number' && String(c.value) === vals[String(i)] ? c.value : (vals[String(i)] ?? c.value) }] : [])),
        },
      }
    if (r.kind === 'fields') return { ...run, result: { ...r, fields: vals } }
    return run
  }
  const out = step.auto!.output
  const missing = r.kind === 'cells' || r.kind === 'fields' ? r.missing : []
  const note = r.kind === 'text' ? '' : r.note
  return (
    <div className="srun__review">
      <b>Check the result</b>
      {note && <p className="small">{note}</p>}
      {r.kind === 'text' && <textarea className="srun__text" rows={14} value={text} onChange={(e) => setText(e.target.value)} aria-label="Result" />}
      {r.kind === 'cells' && (
        <table className="fillrec__table">
          <thead>
            <tr>
              <th />
              <th>Cell</th>
              <th>Value</th>
              <th>From</th>
            </tr>
          </thead>
          <tbody>
            {r.cells.map((c, i) => (
              <tr key={i}>
                <td>
                  <input type="checkbox" checked={!!pick[String(i)]} onChange={(e) => setPick({ ...pick, [String(i)]: e.target.checked })} aria-label={`Write ${c.cell}`} />
                </td>
                <td>
                  {c.sheet}!{c.cell}
                </td>
                <td>
                  <input value={vals[String(i)] ?? ''} onChange={(e) => setVals({ ...vals, [String(i)]: e.target.value })} aria-label={`Value for ${c.cell}`} />
                </td>
                <td className="small dim">{c.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {r.kind === 'fields' && (
        <table className="fillrec__table">
          <tbody>
            {r.tags.map((t) => (
              <tr key={t}>
                <td>{step.auto?.output === 'pdf' ? t : `{${t}}`}</td>
                <td>
                  <textarea rows={1} value={vals[t] ?? ''} onChange={(e) => setVals({ ...vals, [t]: e.target.value })} aria-label={`Value for ${t}`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {r.kind === 'table' &&
        r.sheets.map((s) => (
          <div key={s.name} className="srun__sheet">
            <span className="small dim">Sheet {s.name}</span>
            <table className="fillrec__table">
              <thead>
                <tr>
                  {s.columns.map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.rows.slice(0, 200).map((row, i) => (
                  <tr key={i}>
                    {row.map((v, j) => (
                      <td key={j}>{String(v ?? '')}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      {missing.length > 0 && <p className="small warn-text">Not found: {missing.join('; ')}</p>}
      {run.read.length > 0 && (
        <details className="small">
          <summary>Read {run.read.length} source{run.read.length > 1 ? 's' : ''}</summary>
          <ul>
            {run.read.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </details>
      )}
      <div className="row wrap">
        <button className="btn btn--sm btn--primary" onClick={() => onAccept(edited())}>
          ✓ {out === 'text' ? 'Use this' : 'Save the file'} and tick the step
        </button>
        <button className="btn btn--sm" onClick={onRetry}>
          ↻ Run again
        </button>
        <button className="btn btn--sm btn--ghost" onClick={onStop}>
          Stop
        </button>
        <span className="small dim grow" style={{ textAlign: 'right' }}>
          {resultText(edited().result).length.toLocaleString()} characters
        </span>
      </div>
    </div>
  )
}
