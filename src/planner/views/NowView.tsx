import { AutoBadge } from '../components/AutoBadge'
import { useEffect, useState, type ReactNode } from 'react'
import { store, usePlanner } from '../store'
import { compareTasks, startTask, taskRoutinePeriod, toggleDone } from '../actions'
import { formatDate, periodKey, todayStr } from '../dates'
import { useNav } from '../ui'
import { checkFor, completeOccurrence, isRunning, pauseOccurrence, periodKeyLabel, setOccurrence, startOccurrence, stepProgress, workstreamRoutines } from '../routines'
import { routineDays } from '../routineWhen'
import { getNowPick, setNowPick } from '../nowPick'
import { RoutineSteps } from '../components/RoutineSteps'
import { RoutineRing } from '../components/RoutineRings'
import { WorkTimes } from '../components/RoutineDialog'
import { TaskRow } from '../components/TaskRow'
import { TimerButton, stopTimerUI, useTick } from '../components/Timer'
import { EmailCard, TaskAttachments } from '../components/TaskPanel'
import { References } from '../components/References'
import { PreviewRow } from '../components/WsFiles'
import { wsColor } from '../components/WsStyle'
import { fileIcon } from '../files'
import type { Contact, RoutineItem, Task, TaskOutput } from '../types'

type Reason = 'running' | 'now' | 'doing' | 'today'
type NowItem =
  | { key: string; kind: 'routine'; item: RoutineItem; period: string; task?: Task; reason: Reason; startedAt?: string; time?: string }
  | { key: string; kind: 'task'; task: Task; reason: Reason; startedAt?: string; time?: string }

const REASON_LABEL: Record<Reason, string> = { running: '⏱ Running', now: '🕒 Scheduled now', doing: '▶ In progress', today: '📅 Today' }
const RANK: Record<Reason, number> = { running: 0, now: 1, doing: 2, today: 3 }

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + (m || 0)
}

/** Everything that could be "now": running clocks, what is scheduled now, what is in progress, and what is due today. */
function nowItems(now: Date): NowItem[] {
  const today = todayStr()
  const nowMin = now.getHours() * 60 + now.getMinutes()
  const out: NowItem[] = []
  const routineTasks = new Set<string>()
  for (const item of store.list('routineItems')) {
    const task = item.taskId ? store.get('tasks', item.taskId) : undefined
    const period = task && task.status !== 'done' ? taskRoutinePeriod(task, item.cadence) : periodKey(item.cadence)
    const ch = checkFor(item.id, period)
    const base = { key: `r:${item.id}:${period}`, kind: 'routine' as const, item, period, task, time: item.days?.time ?? undefined }
    if (isRunning(ch)) {
      out.push({ ...base, reason: 'running', startedAt: [...(ch!.workLog ?? [])].reverse().find((w) => !w.end)?.start })
    } else if (ch?.status === 'done' || ch?.status === 'skipped') {
      continue
    } else if (routineDays(item, now, now).includes(today)) {
      const t = item.days?.time
      const inWindow = !!t && nowMin >= minutesOf(t) && nowMin < minutesOf(t) + Math.max(30, (item.estimateHours ?? 1) * 60)
      out.push({ ...base, reason: inWindow ? 'now' : ch?.status === 'doing' ? 'doing' : 'today' })
    } else if (ch?.status === 'doing') out.push({ ...base, reason: 'doing' })
    else continue
    if (task) routineTasks.add(task.id)
  }
  const blocksNow = new Set(store.list('blocks').filter((b) => new Date(b.start) <= now && new Date(b.end) > now).map((b) => b.taskId))
  for (const task of store.list('tasks')) {
    if (task.status === 'done' || routineTasks.has(task.id)) continue
    const base = { key: `t:${task.id}`, kind: 'task' as const, task }
    if (task.timerStartedAt) out.push({ ...base, reason: 'running', startedAt: task.timerStartedAt })
    else if (blocksNow.has(task.id)) out.push({ ...base, reason: 'now' })
    else if (task.status === 'doing') out.push({ ...base, reason: 'doing' })
    else if (task.dueDate && task.dueDate <= today) out.push({ ...base, reason: 'today' })
  }
  return out.sort((a, b) => RANK[a.reason] - RANK[b.reason] || (b.startedAt ?? '').localeCompare(a.startedAt ?? '') || (a.time ?? '99').localeCompare(b.time ?? '99'))
}

const titleOf = (x: NowItem) => (x.kind === 'routine' ? x.item.title : x.task.title)

/** A folding side panel that remembers whether it is open. */
function Panel({ id, title, count, children }: { id: string; title: ReactNode; count?: number; children: ReactNode }) {
  const key = `nexus.planner.nowPanel.${id}`
  const [open, setOpen] = useState(() => localStorage.getItem(key) !== '0')
  return (
    <details
      className="nowp"
      open={open}
      onToggle={(e) => {
        const o = (e.target as HTMLDetailsElement).open
        setOpen(o)
        localStorage.setItem(key, o ? '1' : '0')
      }}
    >
      <summary className="nowp__head">
        <span className="grow">{title}</span>
        {count != null && <span className="nowp__count">{count}</span>}
      </summary>
      <div className="nowp__body">{children}</div>
    </details>
  )
}

/**
 * The Now page: one place to work on what is current, with its steps, clock,
 * notes, workstream, people, related tasks, files and emails.
 */
export function NowView() {
  const p = usePlanner()
  const nav = useNav()
  const [pick, setPick] = useState(getNowPick())
  useTick(true, 30_000)
  useEffect(() => {
    const on = () => setPick(getNowPick())
    window.addEventListener('nexus:now-pick', on)
    return () => window.removeEventListener('nexus:now-pick', on)
  }, [])
  const items = nowItems(new Date())
  const cur = items.find((x) => x.key === pick) ?? items[0]
  const [scope, setScope] = useState<'ws' | 'project'>(() => (localStorage.getItem('nexus.planner.nowScope') === 'project' ? 'project' : 'ws'))

  if (!cur)
    return (
      <div className="nowv">
        <h2 className="view-title">▶ Now</h2>
        <p className="settings__hint">Nothing is running, scheduled now, in progress or due today. Press ▶ Start on a task or routine and it shows here.</p>
      </div>
    )

  const task = cur.task
  const routine = cur.kind === 'routine' ? cur.item : task?.routineId ? p.get('routineItems', task.routineId) : undefined
  const period = cur.kind === 'routine' ? cur.period : routine && task ? taskRoutinePeriod(task, routine.cadence) : undefined
  const projectId = routine?.projectId ?? task?.projectId ?? null
  const wsId = task?.workstreamId ?? routine?.workstreamId ?? null
  const project = projectId ? p.get('projects', projectId) : undefined
  const ws = wsId ? p.get('workstreams', wsId) : undefined
  const color = ws ? wsColor(ws, project?.color) : project?.color ?? '#8b5cf6'
  const ch = routine && period ? checkFor(routine.id, period) : undefined
  const running = cur.kind === 'routine' ? isRunning(ch) : !!task?.timerStartedAt

  // People: the item's, its steps', then the workstream's and project's tasks'.
  const ids: string[] = [...(task?.contactIds ?? []), ...(routine?.steps ?? []).flatMap((s) => s.contactIds ?? [])]
  for (const t of p.list('tasks')) if ((wsId && t.workstreamId === wsId) || (projectId && t.projectId === projectId)) ids.push(...t.contactIds)
  const people = [...new Set(ids)].map((id) => p.get('contacts', id)).filter(Boolean).slice(0, 30) as Contact[]

  const related = p
    .list('tasks')
    .filter((t) => t.status !== 'done' && t.id !== task?.id && (scope === 'ws' && wsId ? t.workstreamId === wsId : t.projectId === projectId))
    .sort(compareTasks)
    .slice(0, 25)

  const wsTasks = wsId ? p.list('tasks').filter((t) => t.workstreamId === wsId) : []
  const nextDue = wsTasks.filter((t) => t.status !== 'done' && t.dueDate).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))[0]
  const wsRoutines = wsId ? workstreamRoutines(wsId).filter((r) => r.id !== routine?.id) : []

  // Files for a routine with no task: its records and step outputs.
  const routineFiles: { key: string; out: TaskOutput; label: string }[] =
    routine && !task
      ? p
          .list('routineChecks')
          .filter((c) => c.itemId === routine.id)
          .sort((a, b) => b.period.localeCompare(a.period))
          .flatMap((c) => [
            ...(c.recordFile ? [{ key: `${c.id}:rec`, out: c.recordFile, label: `record · ${periodKeyLabel(c.period)}` }] : []),
            ...Object.entries(c.stepState ?? {})
              .filter(([, s]) => s.output && s.output.ref !== c.recordFile?.ref)
              .map(([sid, s]) => ({ key: `${c.id}:${sid}`, out: s.output!, label: `step “${routine.steps?.find((x) => x.id === sid)?.title ?? 'step'}” · ${periodKeyLabel(c.period)}` })),
          ])
      : []

  const emails = p.list('links').filter((l) => l.kind === 'email' && ((task && l.taskId === task.id) || (!task && l.projectId === projectId)))
  const wsEmails = wsId ? p.list('links').filter((l) => l.kind === 'email' && l.taskId && l.taskId !== task?.id && store.get('tasks', l.taskId)?.workstreamId === wsId).slice(0, 10) : []

  const start = () => {
    setNowPick(cur.key)
    if (cur.kind === 'routine') startOccurrence(cur.item, cur.period)
    else startTask(cur.task)
  }
  const done = () => {
    if (cur.kind === 'routine') completeOccurrence(cur.item, cur.period)
    else if (task?.timerStartedAt) stopTimerUI(task, 'done')
    else if (task) toggleDone(task)
    setNowPick(null)
  }
  const sp = routine && period ? stepProgress(routine, ch) : null

  return (
    <div className="nowv" style={{ ['--nc' as string]: color }}>
      <div className="nowv__bar">
        {routine && <RoutineRing item={routine} color={color} size={44} readOnly />}
        <div className="nowv__title grow">
          <div className="small dim">
            {REASON_LABEL[cur.reason]}
            {project && (
              <>
                {' · '}
                <button className="linklike" onClick={() => nav.go({ name: 'project', id: project.id })}>
                  {project.icon} {project.name}
                </button>
              </>
            )}
            {ws && (
              <>
                {' · '}
                <button className="linklike" onClick={() => nav.go({ name: 'workstream', id: ws.id })}>
                  {ws.icon} {ws.name}
                </button>
              </>
            )}
            {period && ` · ${periodKeyLabel(period)}`}
          </div>
          <h2>
            {titleOf(cur)} {routine && <AutoBadge item={routine} />}
            {task && (
              <button className="icon-btn" title="Open the task" onClick={() => nav.openTask(task.id)}>
                ↗
              </button>
            )}
          </h2>
          {ch && (ch.startedAt || ch.completedAt) && <WorkTimes ch={ch} running={running} />}
          {sp && sp.of > 0 && (
            <div className="small dim">
              ☑ {sp.done} of {sp.of} steps
            </div>
          )}
        </div>
        <div className="nowv__clock">
          {cur.kind === 'task' ? (
            <TimerButton task={cur.task} big />
          ) : running ? (
            <button className="btn" onClick={() => pauseOccurrence(cur.item, cur.period)}>
              ⏸ Pause
            </button>
          ) : (
            <button className="btn" onClick={start}>
              ▶ {ch?.startedAt ? 'Resume' : 'Start'}
            </button>
          )}
          <button className="btn btn--primary" onClick={done}>
            ✓ Done
          </button>
        </div>
        {items.length > 1 && (
          <select className="nowv__pick" value={cur.key} onChange={(e) => setNowPick(e.target.value)} aria-label="Switch to">
            {items.map((x) => (
              <option key={x.key} value={x.key}>
                {REASON_LABEL[x.reason]}: {titleOf(x)}
                {x.time ? ` · ${x.time}` : ''}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="nowv__grid">
        <main className="nowv__main">
          {routine && period ? (
            <RoutineSteps item={routine} period={period} />
          ) : task && task.subtasks.length > 0 ? (
            <div className="rsteps">
              <div className="rsteps__head">
                <span className="rsteps__title">☑ Checklist</span>
                <span className="small dim">
                  {task.subtasks.filter((s) => s.done).length} of {task.subtasks.length} done
                </span>
              </div>
              <ol className="rsteps__list">
                {task.subtasks.map((s) => (
                  <li key={s.id} className={`rstep ${s.done ? 'is-done' : ''}`}>
                    <label className="rstep__row">
                      <input type="checkbox" checked={s.done} onChange={() => store.patch('tasks', task.id, { subtasks: task.subtasks.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)) }, s.done ? 'Unticked' : 'Ticked')} />
                      <span className="rstep__title">{s.title}</span>
                    </label>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
          <div className="nowv__notes">
            <div className="panel-sub">✎ {task ? 'Task notes' : 'Notes for this one'}</div>
            <textarea
              rows={8}
              key={`${cur.key}:${task?.updatedAt ?? ch?.updatedAt ?? ''}`}
              defaultValue={task ? task.notes : (ch?.notes ?? '')}
              placeholder="Notes…"
              aria-label="Notes"
              onBlur={(e) => {
                const v = e.target.value
                if (task) {
                  if (v !== task.notes) store.patch('tasks', task.id, { notes: v }, 'Edited notes')
                } else if (routine && period && v.trim() !== (ch?.notes ?? '')) setOccurrence(routine, period, { notes: v.trim() || null })
              }}
            />
          </div>
          <div className="nowv__scratch small dim">🧠 Scratchpad (mind maps and flow charts) comes in Phase 2.</div>
        </main>

        <aside className="nowv__side">
          {ws && (
            <Panel id="ws" title={<>🧭 Workstream</>}>
              <button className="nowv__ws" onClick={() => nav.go({ name: 'workstream', id: ws.id })}>
                <span className="nowv__dot" />
                {ws.icon} <b>{ws.name}</b>
              </button>
              <div className="small dim">
                {wsTasks.filter((t) => t.status !== 'done').length} open · {wsTasks.filter((t) => t.status === 'done').length} done
              </div>
              {nextDue && (
                <button className="linklike small" onClick={() => nav.openTask(nextDue.id)}>
                  ⏭ Next due: {nextDue.title} · {formatDate(nextDue.dueDate!)}
                </button>
              )}
              {wsRoutines.length > 0 && (
                <div className="nowv__rings">
                  {wsRoutines.map((r) => (
                    <span key={r.id} className="nowv__ring" title={r.title}>
                      <RoutineRing item={r} color={color} size={30} readOnly />
                      <span className="small">{r.title}</span>
                    </span>
                  ))}
                </div>
              )}
            </Panel>
          )}

          <Panel id="people" title="👤 Contacts" count={people.length}>
            {people.length ? (
              people.map((c) => (
                <div key={c.id} className="nowv__person">
                  <span className="grow">
                    <b>{c.name}</b>
                    {(c.role || c.company) && <span className="small dim"> · {[c.role, c.company].filter(Boolean).join(', ')}</span>}
                  </span>
                  {c.emails[0] && (
                    <a className="icon-btn" href={`mailto:${c.emails[0]}`} title={c.emails[0]}>
                      ✉
                    </a>
                  )}
                  {c.phone && (
                    <a className="icon-btn" href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} title={c.phone}>
                      📞
                    </a>
                  )}
                </div>
              ))
            ) : (
              <p className="small dim">No one linked yet.</p>
            )}
          </Panel>

          <Panel id="tasks" title="☑ Related tasks" count={related.length}>
            {wsId && (
              <div className="pl-seg">
                {(['ws', 'project'] as const).map((s) => (
                  <button
                    key={s}
                    className={`pl-seg__btn ${scope === s ? 'is-on' : ''}`}
                    onClick={() => {
                      setScope(s)
                      localStorage.setItem('nexus.planner.nowScope', s)
                    }}
                  >
                    {s === 'ws' ? 'Workstream' : 'Whole project'}
                  </button>
                ))}
              </div>
            )}
            {related.length ? related.map((t) => <TaskRow key={t.id} task={t} startable />) : <p className="small dim">No other open tasks.</p>}
          </Panel>

          <Panel id="files" title="📎 Files">
            {task && <TaskAttachments task={task} />}
            {routineFiles.map((f) => (
              <PreviewRow key={f.key} output={f.out}>
                <div className="tatt__row">
                  <span className="tatt__icon">{fileIcon(f.out.name ?? '', false)}</span>
                  <span className="tatt__name">{f.out.name}</span>
                  <span className="tatt__src small dim">{f.label}</span>
                </div>
              </PreviewRow>
            ))}
            {projectId && <References scope={{ projectIds: [projectId], ...(wsId ? { workstreamId: wsId } : {}) }} title={<span className="panel-sub">📚 {ws ? 'Workstream and project' : 'Project'} references</span>} />}
          </Panel>

          <Panel id="mail" title="✉️ Emails" count={emails.length + wsEmails.length}>
            {emails.map((l) => (
              <EmailCard key={l.id} link={l} />
            ))}
            {wsEmails.length > 0 && <div className="panel-sub">In this workstream</div>}
            {wsEmails.map((l) => (
              <EmailCard key={l.id} link={l} />
            ))}
            {!emails.length && !wsEmails.length && <p className="small dim">No linked emails.</p>}
          </Panel>
        </aside>
      </div>
    </div>
  )
}
