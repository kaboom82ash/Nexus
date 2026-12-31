import { Suspense, lazy, useState } from 'react'
import { store, newId, usePlanner } from '../store'
import { checkFor, setStepState, stepProgress, toggleStep } from '../routines'
import type { Contact, RoutineItem, RoutineStep } from '../types'
import { StepAutoSetup, StepRunDialog, StepRunInfo } from './StepAuto'
import { modelName } from '../aiModels'
import { stepModel } from '../stepRunner'

const StepDiagram = lazy(() => import('./StepDiagram').then((m) => ({ default: m.StepDiagram })))
const VIEW_KEY = 'nexus.planner.stepsView'

const saveSteps = (item: RoutineItem, steps: RoutineStep[], label: string) => store.patch('routineItems', item.id, { steps }, label)

/**
 * A routine's steps for one occurrence: tick them off, with each step's
 * instructions, notes, deliverable and people a click away. "Edit steps"
 * changes the list itself (for every occurrence): add, rename, reorder,
 * delete, and set what each step holds.
 */
export function RoutineSteps({ item, period, readOnly }: { item: RoutineItem; period: string; readOnly?: boolean }) {
  const p = usePlanner()
  const ch = checkFor(item.id, period)
  const steps = item.steps ?? []
  const [editing, setEditing] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState('')
  const [drag, setDrag] = useState<string | null>(null)
  const [runFrom, setRunFrom] = useState<{ id: string; only: boolean } | null>(null)
  const [view, setViewState] = useState<'list' | 'diagram'>(() => (localStorage.getItem(VIEW_KEY) === 'diagram' ? 'diagram' : 'list'))
  const setView = (v: 'list' | 'diagram') => {
    setViewState(v)
    localStorage.setItem(VIEW_KEY, v)
  }
  const diagram = view === 'diagram' && !editing && steps.length > 0
  const firstAuto = steps.find((x) => x.auto && !ch?.stepState?.[x.id]?.doneAt) ?? steps.find((x) => x.auto)
  const prog = stepProgress(item, ch)

  const add = () => {
    const t = adding.trim()
    if (!t) return
    saveSteps(item, [...steps, { id: newId(), title: t }], `Added step “${t}”`)
    setAdding('')
  }
  const patchStep = (id: string, changes: Partial<RoutineStep>, label = 'Changed step') =>
    saveSteps(item, steps.map((x) => (x.id === id ? { ...x, ...changes } : x)), label)
  const move = (from: number, to: number) => {
    if (to < 0 || to >= steps.length || from === to) return
    const next = [...steps]
    const [x] = next.splice(from, 1)
    next.splice(to, 0, x)
    saveSteps(item, next, 'Reordered steps')
  }

  return (
    <div className={`rsteps ${editing ? 'is-editing' : ''}`}>
      <div className="rsteps__head">
        <span className="rsteps__title">☑ Steps</span>
        {prog.of > 0 && (
          <>
            <span className="small dim">
              {prog.done} of {prog.of} done
            </span>
            <span className="rsteps__bar" aria-hidden>
              <span style={{ width: `${(prog.done / prog.of) * 100}%` }} />
            </span>
          </>
        )}
        {steps.length > 0 && !editing && (
          <span className="pl-seg rsteps__view" role="tablist" aria-label="Show steps as">
            <button role="tab" aria-selected={view === 'list'} className={`pl-seg__btn ${view === 'list' ? 'is-on' : ''}`} onClick={() => setView('list')}>
              ☰ List
            </button>
            <button role="tab" aria-selected={view === 'diagram'} className={`pl-seg__btn ${view === 'diagram' ? 'is-on' : ''}`} onClick={() => setView('diagram')}>
              ⇢ Diagram
            </button>
          </span>
        )}
        {!readOnly && !editing && firstAuto && (
          <button className="btn btn--sm" onClick={() => setRunFrom({ id: firstAuto.id, only: false })} title="Run the automated steps in order, checking each result">
            ▶ Run all
          </button>
        )}
        {!readOnly && (
          <button className={`btn btn--sm ${editing ? 'btn--primary' : 'btn--ghost'}`} onClick={() => setEditing(!editing)} aria-pressed={editing}>
            {editing ? 'Done editing' : '✏ Edit steps'}
          </button>
        )}
      </div>
      {steps.length === 0 && !editing && <p className="small dim">No steps yet. Add the steps you go through each time.</p>}
      {diagram && (
        <Suspense fallback={<p className="small dim">Loading the diagram…</p>}>
          <StepDiagram
            item={item}
            period={period}
            readOnly={readOnly}
            onRun={(id) => setRunFrom({ id, only: true })}
            onOpen={(id) => {
              setView('list')
              setOpen(id)
            }}
          />
        </Suspense>
      )}
      {!diagram && <ol className="rsteps__list">
        {steps.map((st, i) => {
          const s = ch?.stepState?.[st.id]
          const isOpen = open === st.id || editing
          const people = (st.contactIds ?? []).map((id) => p.get('contacts', id)).filter(Boolean) as Contact[]
          const hasMore = !!(st.instructions || st.deliverable || people.length || st.notes || st.auto)
          return (
            <li
              key={st.id}
              className={`rstep ${s?.doneAt ? 'is-done' : ''} ${drag === st.id ? 'is-drag' : ''}`}
              draggable={editing}
              onDragStart={() => setDrag(st.id)}
              onDragEnd={() => setDrag(null)}
              onDragOver={(e) => editing && drag && e.preventDefault()}
              onDrop={() => {
                if (!drag) return
                move(steps.findIndex((x) => x.id === drag), i)
                setDrag(null)
              }}
            >
              <div className="rstep__row">
                {editing ? (
                  <span className="rstep__grip" title="Drag to reorder" aria-hidden>
                    ⠿
                  </span>
                ) : (
                  <input type="checkbox" checked={!!s?.doneAt} disabled={readOnly} onChange={() => toggleStep(item, period, st.id)} aria-label={`Done: ${st.title}`} />
                )}
                {editing ? (
                  <input className="rstep__titlein" defaultValue={st.title} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== st.title && patchStep(st.id, { title: e.target.value.trim() }, 'Renamed step')} aria-label="Step name" />
                ) : (
                  <button className="rstep__title" onClick={() => setOpen(open === st.id ? null : st.id)} aria-expanded={isOpen}>
                    {st.title}
                  </button>
                )}
                {!editing && (
                  <span className="rstep__marks">
                    {st.auto && <span title="Runs with Claude">⚙</span>}
                    {st.instructions && <span title="Has instructions">📘</span>}
                    {st.deliverable && <span title={`Deliverable: ${st.deliverable}`}>{s?.deliverableUrl || s?.deliverableName ? '📦✓' : '📦'}</span>}
                    {people.length > 0 && <span title={people.map((c) => c.name).join(', ')}>👤{people.length > 1 ? people.length : ''}</span>}
                    {s?.notes && <span title="Has notes">📝</span>}
                    {s?.doneAt && <span className="small dim">{new Date(s.doneAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>}
                    {hasMore && <span className="dim">{isOpen ? '▾' : '▸'}</span>}
                  </span>
                )}
                {!editing && !readOnly && st.auto && (
                  <button className="btn btn--sm" onClick={() => setRunFrom({ id: st.id, only: true })} title={`Run this step with ${modelName(stepModel(st))} (you can change the model before it starts)`}>
                    ▶ Run
                  </button>
                )}
                {editing && (
                  <span className="rstep__tools">
                    <button className="icon-btn" title="Move up" disabled={i === 0} onClick={() => move(i, i - 1)}>
                      ↑
                    </button>
                    <button className="icon-btn" title="Move down" disabled={i === steps.length - 1} onClick={() => move(i, i + 1)}>
                      ↓
                    </button>
                    <button
                      className="icon-btn"
                      title="Delete step"
                      onClick={() => confirm(`Delete the step “${st.title}”? Past occurrences keep their ticks.`) && saveSteps(item, steps.filter((x) => x.id !== st.id), `Deleted step “${st.title}”`)}
                    >
                      ✕
                    </button>
                  </span>
                )}
              </div>
              {isOpen && (
                <div className="rstep__more">
                  {editing ? (
                    <StepSetup item={item} step={st} onChange={(c, l) => patchStep(st.id, c, l)} />
                  ) : (
                    <>
                      {st.auto && <StepRunInfo item={item} period={period} step={st} />}
                      {st.instructions && <div className="rstep__instr">{st.instructions}</div>}
                      {st.deliverable && (
                        <label className="rstep__field">
                          <span>📦 {st.deliverable}</span>
                          <input
                            placeholder="Link (https://…) or file name"
                            defaultValue={s?.deliverableUrl ?? s?.deliverableName ?? ''}
                            key={`d${ch?.updatedAt ?? ''}`}
                            disabled={readOnly}
                            onBlur={(e) => {
                              const v = e.target.value.trim()
                              const cur = s?.deliverableUrl ?? s?.deliverableName ?? ''
                              if (v === cur) return
                              const isUrl = /^https?:\/\//i.test(v)
                              setStepState(item, period, st.id, { deliverableUrl: isUrl ? v : null, deliverableName: isUrl ? null : v || null }, 'Saved deliverable')
                            }}
                          />
                          {s?.deliverableUrl && (
                            <a href={s.deliverableUrl} target="_blank" rel="noreferrer" className="small">
                              Open ↗
                            </a>
                          )}
                        </label>
                      )}
                      {people.length > 0 && (
                        <div className="rstep__people">
                          {people.map((c) => (
                            <span key={c.id} className="rstep__person">
                              👤 {c.name}
                              {c.emails[0] && (
                                <a href={`mailto:${c.emails[0]}`} title={c.emails[0]}>
                                  ✉
                                </a>
                              )}
                              {c.phone && (
                                <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} title={c.phone}>
                                  📞
                                </a>
                              )}
                            </span>
                          ))}
                        </div>
                      )}
                      {(st.notes || s?.notes) && (
                        <textarea
                          className="rstep__notes"
                          rows={2}
                          placeholder="Notes for this step, this time…"
                          defaultValue={s?.notes ?? ''}
                          key={`n${ch?.updatedAt ?? ''}`}
                          disabled={readOnly}
                          onBlur={(e) => {
                            const v = e.target.value.trim()
                            if (v !== (s?.notes ?? '')) setStepState(item, period, st.id, { notes: v || null }, 'Saved step notes')
                          }}
                        />
                      )}
                    </>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ol>}
      {runFrom && <StepRunDialog item={item} period={period} startId={runFrom.id} only={runFrom.only} onClose={() => setRunFrom(null)} />}
      {!readOnly && (
        <div className="row rsteps__add">
          <input className="grow" placeholder="+ Add a step" value={adding} onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} aria-label="New step" />
          {adding.trim() && (
            <button className="btn btn--sm btn--primary" onClick={add}>
              Add
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/** What a step holds: instructions, a deliverable, people, a notes box. */
function StepSetup({ item, step, onChange }: { item: RoutineItem; step: RoutineStep; onChange: (c: Partial<RoutineStep>, label: string) => void }) {
  const p = usePlanner()
  const contacts = p.list('contacts').sort((a, b) => a.name.localeCompare(b.name))
  const ids = step.contactIds ?? []
  return (
    <div className="rstep__setup">
      <StepAutoSetup item={item} step={step} onChange={(auto, l) => onChange({ auto }, l)} />
      <label className="rstep__field">
        <span>📘 Instructions (shown every time)</span>
        <textarea rows={2} defaultValue={step.instructions ?? ''} placeholder="e.g. Log in to the bank, download last month's statement as CSV" onBlur={(e) => e.target.value.trim() !== (step.instructions ?? '') && onChange({ instructions: e.target.value.trim() || null }, 'Changed step instructions')} />
      </label>
      <label className="rstep__field">
        <span>📦 Deliverable (what it produces)</span>
        <input defaultValue={step.deliverable ?? ''} placeholder="e.g. Bank statement PDF" onBlur={(e) => e.target.value.trim() !== (step.deliverable ?? '') && onChange({ deliverable: e.target.value.trim() || null }, 'Changed step deliverable')} />
      </label>
      <div className="rstep__field">
        <span>👤 People</span>
        <div className="rstep__people">
          {ids.map((id) => {
            const c = p.get('contacts', id)
            return (
              <span key={id} className="rstep__person">
                {c?.name ?? 'Removed contact'}
                <button className="icon-btn" title="Remove" onClick={() => onChange({ contactIds: ids.filter((x) => x !== id) }, 'Removed person from step')}>
                  ✕
                </button>
              </span>
            )
          })}
          <select value="" onChange={(e) => e.target.value && onChange({ contactIds: [...ids, e.target.value] }, 'Added person to step')} aria-label="Add a person">
            <option value="">+ Add a person…</option>
            {contacts
              .filter((c) => !ids.includes(c.id))
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.company ? ` · ${c.company}` : ''}
                </option>
              ))}
          </select>
        </div>
      </div>
      <label className="rstep__check">
        <input type="checkbox" checked={!!step.notes} onChange={(e) => onChange({ notes: e.target.checked }, e.target.checked ? 'Step notes on' : 'Step notes off')} /> 📝 Notes box each time
      </label>
    </div>
  )
}
