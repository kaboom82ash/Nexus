import { AutoBadge } from './AutoBadge'
import { createPortal } from 'react-dom'
import { SaveRoutineTemplate } from './Templates'
import { useEffect, useState, type ReactNode } from 'react'
import { Modal } from '../../components/Modal'
import { store, usePlanner } from '../store'
import { setTaskRepeat, sortedProjects, workstreamsOf } from '../actions'
import { formatHours, todayStr } from '../dates'
import { InlineText, Segmented, useNav } from '../ui'
import { RoutinePromptDialog } from './RoutinePrompt'
import { RoutineWhenEditor } from './RoutineWhenEditor'
import { RecordButton, RoutineRecordsSetup } from './RoutineRecords'
import { RoutineSites } from './RoutineSites'
import { FillRecordDialog } from './FillRecord'
import { createRecord, recordFolderOf } from '../routineRecords'
import { errorText } from '../ui'
import { WorksheetForm, WorksheetSetup, WorksheetSummary } from './Worksheet'
import {
  RING_WINDOW,
  createFollowUpTask,
  openOccurrences,
  perWeek,
  recentOccurrences,
  startPeriod,
  routineProgress,
  setOccurrence,
  completeOccurrence,
  isRunning,
  loggedHours,
  pauseOccurrence,
  startOccurrence,
  stepProgress,
  checkFor,
  periodKeyLabel,
  type Occurrence,
} from '../routines'
import { periodKey } from '../dates'
import type { RoutineCheck, RoutineItem, RoutineOutputKind, Task } from '../types'
import { RoutineObjective } from './TaskpadParts'
import { RoutineSteps } from './RoutineSteps'
import { Taskpad, RecentNotifications } from './TaskPanel'
import { TaskReminders } from './Notifications'
import { ScopeSections } from './ScopeSections'
import { setNowPick } from '../nowPick'

const STATE_LABEL = { todo: 'To do', doing: 'In progress', done: 'Done', skipped: 'Skipped' } as const

const fmtWhen = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** When it started and ended, and the time worked (live while running). */
export function WorkTimes({ ch, running }: { ch: RoutineCheck; running: boolean }) {
  const [, tick] = useState(0)
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [running])
  const h = loggedHours(ch)
  const stretches = ch.workLog?.length ?? 0
  return (
    <div className="occ__times small">
      {ch.startedAt && (
        <span>
          ▶ Started <b>{fmtWhen(ch.startedAt)}</b>
        </span>
      )}
      {ch.completedAt && (
        <span>
          ⏹ Ended <b>{fmtWhen(ch.completedAt)}</b>
        </span>
      )}
      {h > 0 && (
        <span className={running ? 'occ__live' : ''}>
          ⏱ {formatHours(h)} worked{stretches > 1 ? ` in ${stretches} stretches` : ''}
          {running ? ' · running' : ''}
        </span>
      )}
    </div>
  )
}

function hoursValue(v: string): number | null {
  const n = Number(v)
  return v.trim() === '' || !Number.isFinite(n) || n < 0 ? null : Math.round(n * 100) / 100
}

/** An occurrence's steps: a progress line that opens the full list (the Taskpad shows this time's steps above). */
function OccSteps({ item, period }: { item: RoutineItem; period: string }) {
  const [open, setOpen] = useState(false)
  const pr = stepProgress(item, checkFor(item.id, period))
  if (!pr.of) return null
  return (
    <div className="occ__steps">
      <button className="btn btn--sm btn--ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
        ☑ {pr.done} of {pr.of} steps {open ? '▾' : '▸'}
      </button>
      {open && <RoutineSteps item={item} period={period} />}
    </div>
  )
}

/** One occurrence of a routine, tracked like a task: status, hours, notes and its output. */
function OccurrenceCard({ item, occ, onRunPrompt, onWorksheet, onFill }: { item: RoutineItem; occ: Occurrence; onRunPrompt: (period: string) => void; onWorksheet: (period: string) => void; onFill: (period: string) => void }) {
  const p = usePlanner()
  const nav = useNav()
  const ch = occ.check
  const [taskProject, setTaskProject] = useState(item.projectId ?? sortedProjects()[0]?.id ?? '')
  const linked = ch?.outputTaskId ? p.get('tasks', ch.outputTaskId) : undefined
  const kind = item.outputKind ?? 'none'
  const set = (changes: Parameters<typeof setOccurrence>[2]) => setOccurrence(item, occ.period, changes)
  const running = isRunning(ch)
  return (
    <div className={`occ occ--${occ.state} ${occ.current ? 'is-current' : 'is-missed'}`}>
      <div className="occ__head">
        <span className={`occ__state occ__state--${occ.state}`}>{STATE_LABEL[occ.state]}</span>
        <b className="grow">
          {occ.label}
          {!occ.current && occ.state !== 'done' && <span className="warn-text small"> · still open</span>}
        </b>
        {occ.state !== 'done' ? (
          <>
            {running ? (
              <button className="btn btn--sm" onClick={() => pauseOccurrence(item, occ.period)} title="Pause the clock on this one">
                ⏸ Pause
              </button>
            ) : (
              <button
                className="btn btn--sm"
                onClick={() => {
                  startOccurrence(item, occ.period)
                  setNowPick(`r:${item.id}:${occ.period}`)
                  // Starting makes its record, when there is a folder for it.
                  if (!ch?.recordFile && recordFolderOf(item))
                    createRecord(item, occ.period).then(
                      (r) => nav.toast(`Record saved: ${r.ref}`),
                      (e) => nav.toast(errorText(e)),
                    )
                }}
              >
                ▶ {ch?.startedAt ? 'Resume' : 'Start'}
              </button>
            )}
            <button className="btn btn--sm btn--primary" onClick={() => completeOccurrence(item, occ.period)}>
              ✓ Done
            </button>
            {occ.state !== 'todo' && (
              <button
                className="btn btn--sm btn--ghost"
                title="Work on it in the Now page"
                onClick={() => {
                  setNowPick(`r:${item.id}:${occ.period}`)
                  nav.go({ name: 'now' })
                }}
              >
                Now ↗
              </button>
            )}
            {occ.state !== 'skipped' && (
              <button className="btn btn--sm btn--ghost" onClick={() => set({ status: 'skipped' })} title="Close this one without doing it">
                Skip
              </button>
            )}
          </>
        ) : (
          <button className="btn btn--sm btn--ghost" onClick={() => set({ status: 'doing' })}>
            Reopen
          </button>
        )}
      </div>
      {(ch?.startedAt || ch?.completedAt) && <WorkTimes ch={ch} running={running} />}
      <OccSteps item={item} period={occ.period} />
      <div className="occ__grid">
        <label className="occ__field">
          <span>Hours spent</span>
          <input
            type="number"
            min={0}
            step={0.25}
            placeholder={loggedHours(ch) > 0 ? String(loggedHours(ch)) : item.estimateHours ? String(item.estimateHours) : '0'}
            title={loggedHours(ch) > 0 ? 'From the start and stop log; type to change it' : undefined}
            defaultValue={ch?.hours ?? ''}
            key={`h${ch?.updatedAt ?? ''}`}
            onBlur={(e) => {
              const h = hoursValue(e.target.value)
              if (h !== (ch?.hours ?? null)) set({ hours: h })
            }}
          />
        </label>
        {kind === 'document' && (
          <label className="occ__field occ__field--wide">
            <span>Output document (link or file name)</span>
            <input
              placeholder={item.outputNote || 'https://… or Status report 2026-12-17.md'}
              defaultValue={ch?.outputUrl ?? ch?.outputName ?? ''}
              key={`o${ch?.updatedAt ?? ''}`}
              onBlur={(e) => {
                const v = e.target.value.trim()
                const isUrl = /^https?:\/\//i.test(v)
                const cur = ch?.outputUrl ?? ch?.outputName ?? ''
                if (v !== cur) set({ outputUrl: isUrl ? v : null, outputName: isUrl ? null : v || null })
              }}
            />
          </label>
        )}
      </div>
      {(ch?.recordFile || recordFolderOf(item)) && (
        <div className="row wrap">
          <RecordButton item={item} period={occ.period} check={ch} />
          <button className="btn btn--sm" onClick={() => onFill(occ.period)} title="Claude fills the record from the routine's websites and files you add">
            ✨ Fill with Claude
          </button>
        </div>
      )}
      {kind === 'worksheet' && <WorksheetSummary item={item} period={occ.period} onOpen={() => onWorksheet(occ.period)} />}
      {kind === 'document' && ch?.outputUrl && (
        <a className="occ__out" href={ch.outputUrl} target="_blank" rel="noreferrer">
          📄 Open output
        </a>
      )}
      {kind === 'document' && ch?.outputName && !ch.outputUrl && <div className="occ__out">📄 {ch.outputName}</div>}
      {kind === 'task' &&
        (linked ? (
          <button className="occ__out occ__task" onClick={() => nav.openTask(linked.id)}>
            {linked.status === 'done' ? '✅' : '☐'} {linked.title}
          </button>
        ) : (
          <div className="row occ__mk">
            {!item.projectId && (
              <select value={taskProject} onChange={(e) => setTaskProject(e.target.value)} aria-label="Project for the task">
                {sortedProjects().map((pr) => (
                  <option key={pr.id} value={pr.id}>
                    {pr.icon} {pr.name}
                  </option>
                ))}
              </select>
            )}
            <button
              className="btn btn--sm"
              disabled={!taskProject}
              onClick={() => {
                const t = createFollowUpTask(item, occ.period, taskProject, occ.label)
                nav.openTask(t.id)
              }}
            >
              + Create follow-up task
            </button>
          </div>
        ))}
      <textarea
        className="occ__notes"
        rows={2}
        placeholder="Notes for this one…"
        defaultValue={ch?.notes ?? ''}
        key={`n${ch?.updatedAt ?? ''}`}
        onBlur={(e) => {
          const v = e.target.value.trim()
          if (v !== (ch?.notes ?? '')) set({ notes: v || null })
        }}
      />
      {item.prompt && (
        <button className="btn btn--sm occ__run" onClick={() => onRunPrompt(occ.period)}>
          ✨ Run prompt for this one
        </button>
      )}
    </div>
  )
}

/** A routine's own page: settings, open occurrences and history. */
export function RoutineDialog({ itemId, onClose }: { itemId: string; onClose: () => void }) {
  const p = usePlanner()
  const item = p.get('routineItems', itemId)
  if (!item) return null
  const linkedTask = item.taskId ? p.get('tasks', item.taskId) : undefined
  // A routine kept as a repeating task opens as that task's Taskpad, with its routine section.
  if (linkedTask)
    return createPortal(
      <Modal onClose={onClose} wide>
        <div className="rdlg rdlg--pad">
          <Taskpad taskId={linkedTask.id} mode="page" onClose={onClose} top={<RoutineHeader item={item} task={linkedTask} />} />
        </div>
      </Modal>,
      document.body,
    )
  return createPortal(
    <Modal onClose={onClose} wide>
      <div className="rdlg rdlg--pad">
        <RoutinePad item={item} onClose={onClose} />
      </div>
    </Modal>,
    document.body,
  )
}

/**
 * A routine with no task, laid out like a Taskpad: its steps and notes for
 * this time, then its routine and notification settings, then its history;
 * the project's files, contacts, meetings, bookmarks and media alongside.
 */

const MORE_KEY = 'nexus.planner.routineMore'
/**
 * The top of a routine's page: how often it comes up and its notifications,
 * with the rest of its settings (hours, records, sites, output, prompt) folded
 * underneath. The Taskpad sits below it.
 */
export function RoutineHeader({ item, task }: { item: RoutineItem; task?: Task }) {
  const [more, setMoreState] = useState(() => localStorage.getItem(MORE_KEY) === '1')
  const setMore = (v: boolean) => {
    localStorage.setItem(MORE_KEY, v ? '1' : '0')
    setMoreState(v)
  }
  return (
    <section className="rhead" aria-label="Routine settings">
      <div className="rhead__cols">
        <div className="rhead__col">
          <div className="panel-sub">🔁 Frequency</div>
          {task && (
            <Segmented
              value={task.recurrence}
              onChange={(v) => setTaskRepeat(task, v)}
              options={[
                { value: 'daily', label: 'Daily' },
                { value: 'weekly', label: 'Weekly' },
                { value: 'monthly', label: 'Monthly' },
                { value: 'quarterly', label: 'Qtr' },
                { value: 'yearly', label: 'Yearly' },
                { value: 'none', label: 'Stop repeating' },
              ]}
            />
          )}
          <RoutineWhenEditor item={item} locked={!!task} />
        </div>
        <div className="rhead__col">
          <div className="panel-sub">🔔 Notifications</div>
          <TaskReminders taskId={task?.id} routineId={task ? undefined : item.id} projectId={task?.projectId ?? item.projectId ?? null} title={task?.title ?? item.title} />
        </div>
      </div>
      <button className="panel-sub panel-sub--toggle" aria-expanded={more} onClick={() => setMore(!more)}>
        ⚙ More routine settings <span className="small dim">hours, records, sites, output, prompt</span> <span className="dim">{more ? '▾' : '▸'}</span>
      </button>
      {more && <RoutineSettingsBlock item={item} noWhen />}
    </section>
  )
}

export function RoutinePad({ item, period: periodIn, onClose, bar }: { item: RoutineItem; period?: string; onClose?: () => void; bar?: ReactNode }) {
  const p = usePlanner()
  const [promptFor, setPromptFor] = useState<string | null>(null)
  const [sheetFor, setSheetFor] = useState<string | null>(null)
  const [fillFor, setFillFor] = useState<string | null>(null)
  const [setup, setSetup] = useState(false)
  const project = item.projectId ? p.get('projects', item.projectId) : undefined
  const prog = routineProgress(item)
  const open = openOccurrences(item)
  const period = periodIn ?? open[0]?.period ?? periodKey(item.cadence)
  const ch = checkFor(item.id, period)
  const patch = (changes: Partial<RoutineItem>, label = 'Updated routine') => store.patch('routineItems', item.id, changes, label)

  if (promptFor) return <RoutinePromptDialog itemId={item.id} period={promptFor} onClose={() => setPromptFor(null)} />
  if (setup) return <WorksheetSetup item={item} onClose={() => setSetup(false)} />
  if (fillFor) return <FillRecordDialog item={item} period={fillFor} onClose={() => setFillFor(null)} />
  if (sheetFor && item.worksheet) return <WorksheetForm item={item} period={sheetFor} onClose={() => setSheetFor(null)} />

  return (
    <div className="tpad tpad--page">
      <header className="tpad__head">
        <span className="rprompt__icon" style={project ? { background: `${project.color}26` } : undefined}>
          {item.cadence === 'daily' ? '☀️' : item.cadence === 'weekly' ? '🗓' : item.cadence === 'yearly' ? '🎆' : item.cadence === 'quarterly' ? '📊' : '📆'}
        </span>
        <div className="grow">
          <h3 className="tpad__title">
            <InlineText value={item.title} onSave={(v) => v && patch({ title: v }, 'Renamed routine')} /> <AutoBadge item={item} />
          </h3>
          <div className="small dim">
            {project ? `${project.icon} ${project.name}` : 'Personal'} · {item.cadence} · {periodKeyLabel(period)} · {prog.done}/{prog.of} done recently
            {prog.missed > 0 && <span className="warn-text"> · {prog.missed} missed still open</span>}
          </div>
          {ch && (ch.startedAt || ch.completedAt) && <WorkTimes ch={ch} running={isRunning(ch)} />}
        </div>
        {bar}
        {onClose && (
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        )}
      </header>
      <RoutineHeader item={item} />
      <div className="tpad__grid">
        <div className="tpad__main">
          <RoutineObjective item={item} />
          <section className="tpad__sec">
            <RoutineSteps item={item} period={period} label={`Steps · ${periodKeyLabel(period)}`} />
          </section>
          <section className="tpad__sec">
            <div className="panel-sub">✎ Notes for this time</div>
            <textarea
              rows={5}
              key={`${period}:${ch?.updatedAt ?? ''}`}
              defaultValue={ch?.notes ?? ''}
              placeholder="Notes…"
              aria-label="Notes"
              onBlur={(e) => e.target.value.trim() !== (ch?.notes ?? '') && setOccurrence(item, period, { notes: e.target.value.trim() || null })}
            />
          </section>
          <section className="tpad__sec">
            <div className="panel-sub">🕘 Each time</div>
            <RoutineOccurrences item={item} onPrompt={setPromptFor} onSheet={setSheetFor} onFill={setFillFor} />
          </section>
        <div className="row rdlg__foot">
          <SaveRoutineTemplate item={item} />
          <span className="grow" />
          <button
            className="btn btn--sm btn--danger"
            onClick={() => {
              if (!confirm(`Delete the routine “${item.title}” and its history? (You can undo right after.)`)) return
              store.transact(`Deleted routine “${item.title}”`, () => {
                for (const ch of store.list('routineChecks')) if (ch.itemId === item.id) store.remove('routineChecks', ch.id)
                store.remove('routineItems', item.id)
              })
              onClose?.()
            }}
          >
            Delete routine
          </button>
        </div>
        {!item.startDate && (
          <p className="small dim">
            Missed periods count from the routine’s start.{' '}
            <button className="btn btn--sm btn--ghost" onClick={() => patch({ startDate: todayStr() }, 'Set routine start')}>
              Start tracking from today
            </button>
          </p>
        )}
        </div>
        <aside className="tpad__side">
          <RecentNotifications routineId={item.id} projectId={item.projectId ?? null} />
          {item.projectId ? <ScopeSections scope={{ projectIds: [item.projectId], ...(item.workstreamId ? { workstreamId: item.workstreamId } : {}) }} /> : <p className="small dim">A personal routine: link it to a project to see that project’s files, contacts and meetings here.</p>}
        </aside>
      </div>
    </div>
  )
}

/** A routine's settings: workstream, hours, when, records, sites, output, prompt. Shared by the routine pad and a task's routine section. */
export function RoutineSettings({ item, onPrompt, onSetup, noWhen }: { item: RoutineItem; onPrompt: () => void; onSetup: () => void; noWhen?: boolean }) {
  const p = usePlanner()
  const nav = useNav()
  const project = item.projectId ? p.get('projects', item.projectId) : undefined
  const linkedTask = item.taskId ? p.get('tasks', item.taskId) : undefined
  const patch = (changes: Partial<RoutineItem>, label = 'Updated routine') => store.patch('routineItems', item.id, changes, label)
  const setSetup = (_v: boolean) => onSetup()
  const onClose = () => {}
  const doneHours = recentOccurrences(item, 60)
    .filter((o) => o.state === 'done')
    .reduce((s, o) => s + (o.check?.hours ?? item.estimateHours ?? 0), 0)
  return (
        <div className="rdlg__settings">
          {project && (
            <label className="occ__field">
              <span>Workstream</span>
              <select
                value={item.workstreamId ?? ''}
                onChange={(e) => patch({ workstreamId: e.target.value || null }, 'Moved routine to a workstream')}
                disabled={!!linkedTask}
                title={linkedTask ? 'Follows its repeating task' : 'Its ring shows on this workstream'}
              >
                <option value="">Whole project</option>
                {workstreamsOf(project.id).map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {linkedTask && (
            <div className="occ__field">
              <span>Its task</span>
              <button className="btn btn--sm btn--ghost" onClick={() => { onClose(); nav.openTask(linkedTask.id) }} title="Ticking either one ticks both">
                🔁 {linkedTask.title}
                {linkedTask.dueDate ? ` · due ${linkedTask.dueDate}` : ''}
              </button>
            </div>
          )}
          <label className="occ__field">
            <span>Hours each time</span>
            <input
              type="number"
              min={0}
              step={0.25}
              defaultValue={item.estimateHours ?? ''}
              placeholder="0"
              onBlur={(e) => {
                const h = hoursValue(e.target.value)
                if (h !== (item.estimateHours ?? null)) patch({ estimateHours: h }, 'Changed routine hours')
              }}
            />
          </label>
          {!noWhen && <RoutineWhenEditor item={item} locked={!!linkedTask} />}
          <RoutineRecordsSetup item={item} />
          <RoutineSites item={item} />
          <div className="occ__field">
            <span>Each time it produces</span>
            <Segmented
              value={item.outputKind ?? 'none'}
              onChange={(k) => {
                patch({ outputKind: k as RoutineOutputKind }, 'Changed routine output')
                if (k === 'worksheet' && !item.worksheet) setSetup(true)
              }}
              options={[
                { value: 'none', label: 'Nothing' },
                { value: 'document', label: '📄 A document' },
                { value: 'task', label: '☑ A task' },
                { value: 'worksheet', label: '🧾 A worksheet' },
              ]}
            />
          </div>
          {item.outputKind === 'worksheet' && (
            <div className="occ__field occ__field--wide wsheet__cfg">
              <span>Worksheet</span>
              {item.worksheet ? (
                <div className="row small">
                  🧾 {item.worksheet.rows.filter((r) => r.kind === 'item').length} rows · {item.worksheet.columns.filter((c) => c.role === 'entry').map((c) => c.name).join(', ')} filled in each time
                  {item.worksheet.source ? <span className="dim"> · from {item.worksheet.source}</span> : null}
                  <button className="btn btn--sm btn--ghost" onClick={() => setSetup(true)}>
                    Re-import or retype
                  </button>
                </div>
              ) : (
                <button className="btn btn--sm btn--primary" onClick={() => setSetup(true)}>
                  🧾 Set up the worksheet
                </button>
              )}
            </div>
          )}
          {item.outputKind !== 'worksheet' && (item.outputKind ?? 'none') !== 'none' && (
            <label className="occ__field occ__field--wide">
              <span>Output description</span>
              <input
                defaultValue={item.outputNote ?? ''}
                placeholder={item.outputKind === 'document' ? 'e.g. Weekly status report' : 'e.g. Follow up with the client'}
                onBlur={(e) => e.target.value.trim() !== (item.outputNote ?? '') && patch({ outputNote: e.target.value.trim() || null })}
              />
            </label>
          )}
          <div className="rdlg__hours small dim">
            {item.estimateHours
              ? `≈ ${formatHours(Math.round(item.estimateHours * perWeek(item.cadence) * 100) / 100)} of routine time a week · `
              : 'Set hours to count this routine’s time · '}
            {formatHours(Math.round(doneHours * 100) / 100)} logged
          </div>
          <button className={`btn btn--sm ${item.prompt ? 'btn--primary' : ''}`} onClick={onPrompt}>
            {item.prompt ? '✨ Edit or run prompt' : '✨ Add a prompt'}
          </button>
        </div>

  )
}

/** The routine settings with their own prompt and worksheet dialogs, for a task's routine section. */
export function RoutineSettingsBlock({ item, noWhen }: { item: RoutineItem; noWhen?: boolean }) {
  const [promptFor, setPromptFor] = useState<string | null>(null)
  const [setup, setSetup] = useState(false)
  return (
    <>
      <RoutineSettings item={item} noWhen={noWhen} onPrompt={() => setPromptFor(openOccurrences(item)[0]?.period ?? periodKey(item.cadence))} onSetup={() => setSetup(true)} />
      {promptFor && createPortal(<RoutinePromptDialog itemId={item.id} period={promptFor} onClose={() => setPromptFor(null)} />, document.body)}
      {setup && createPortal(<WorksheetSetup item={item} onClose={() => setSetup(false)} />, document.body)}
    </>
  )
}

/**
 * A routine's open occurrences and history, as cards: used in the routine
 * window and in a repeating task's panel, so both look and work the same.
 * Without handlers, its prompt, worksheet and fill dialogs open on their own.
 */
export function RoutineOccurrences({
  item,
  onPrompt,
  onSheet,
  onFill,
  label = (t: string) => <div className="plot__label">{t}</div>,
}: {
  item: RoutineItem
  onPrompt?: (period: string) => void
  onSheet?: (period: string) => void
  onFill?: (period: string) => void
  label?: (text: string) => ReactNode
}) {
  usePlanner()
  const [showAll, setShowAll] = useState(false)
  const [promptFor, setPromptFor] = useState<string | null>(null)
  const [sheetFor, setSheetFor] = useState<string | null>(null)
  const [fillFor, setFillFor] = useState<string | null>(null)
  const open = openOccurrences(item)
  const from = startPeriod(item)
  const history = recentOccurrences(item, RING_WINDOW[item.cadence] * (showAll ? 6 : 2)).filter(
    (o) => !open.some((x) => x.period === o.period) && (o.check || (from !== null && o.period >= from)),
  )
  const doPrompt = onPrompt ?? setPromptFor
  const doSheet = onSheet ?? setSheetFor
  const doFill = onFill ?? setFillFor
  return (
    <>
      {label(open.length ? `To do (${open.length})` : 'This period')}
        {open.length ? (
          open.map((o) => <OccurrenceCard key={o.period} item={item} occ={o} onRunPrompt={doPrompt} onWorksheet={doSheet} onFill={doFill} />)
        ) : (
          <p className="ok-text small">✓ All caught up.</p>
        )}

      {label('History')}
        <div className="rdlg__hist">
          {history.map((o) => (
            <details key={o.period} className={`rhist rhist--${o.state}`}>
              <summary>
                <span className={`occ__state occ__state--${o.state}`}>{STATE_LABEL[o.state]}</span>
                <span className="grow">{o.label}</span>
                {(item.steps?.length ?? 0) > 0 && o.check && <span className="small dim" title="Steps done">☑ {stepProgress(item, o.check).done}/{item.steps!.length}</span>}
                {o.check?.startedAt && <span className="small dim" title="Started">▶ {fmtWhen(o.check.startedAt)}</span>}
                {o.check?.hours != null && <span className="small dim">{formatHours(o.check.hours)}</span>}
                {(o.check?.outputUrl || o.check?.outputName) && <span title={o.check.outputName ?? o.check.outputUrl ?? ''}>📄</span>}
                {o.check?.outputTaskId && <span title="Has a follow-up task">☑</span>}
                {o.check?.recordFile && <span title={`Record: ${o.check.recordFile.name}`}>📗</span>}
                {o.check?.completedAt && <span className="small dim">{new Date(o.check.completedAt).toLocaleDateString()}</span>}
              </summary>
              <OccurrenceCard item={item} occ={o} onRunPrompt={doPrompt} onWorksheet={doSheet} onFill={doFill} />
            </details>
          ))}
          {history.length === 0 && <p className="small dim">Nothing yet.</p>}
          {!showAll && history.length > 0 && (
            <button className="btn btn--sm btn--ghost" onClick={() => setShowAll(true)}>
              Show more history
            </button>
          )}
        </div>
      {promptFor && createPortal(<RoutinePromptDialog itemId={item.id} period={promptFor} onClose={() => setPromptFor(null)} />, document.body)}
      {fillFor && createPortal(<FillRecordDialog item={item} period={fillFor} onClose={() => setFillFor(null)} />, document.body)}
      {sheetFor && item.worksheet && createPortal(<WorksheetForm item={item} period={sheetFor} onClose={() => setSheetFor(null)} />, document.body)}
    </>
  )
}
