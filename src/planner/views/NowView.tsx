import { useEffect, useState } from 'react'
import { store, usePlanner } from '../store'
import { startTask, taskRoutinePeriod, toggleDone } from '../actions'
import { periodKey, todayStr } from '../dates'
import { checkFor, completeOccurrence, isRunning, pauseOccurrence, periodKeyLabel, startOccurrence } from '../routines'
import { routineDays } from '../routineWhen'
import { getNowPick, setNowPick } from '../nowPick'
import { stopTimerUI, useTick } from '../components/Timer'
import { Taskpad } from '../components/TaskPanel'
import { RoutinePad } from '../components/RoutineDialog'
import { wsColor } from '../components/WsStyle'
import type { RoutineItem, Task } from '../types'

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

/**
 * The Now page: one place to work on what is current, with its steps, clock,
 * notes, workstream, people, related tasks, files and emails.
 */
export function NowView() {
  const p = usePlanner()
  const [pick, setPick] = useState(getNowPick())
  useTick(true, 30_000)
  useEffect(() => {
    const on = () => setPick(getNowPick())
    window.addEventListener('nexus:now-pick', on)
    return () => window.removeEventListener('nexus:now-pick', on)
  }, [])
  const items = nowItems(new Date())
  // "⤢ Work mode" from a task pins that task here, even when it is not on today's list.
  const pinned = pick?.startsWith('task:') ? p.get('tasks', pick.slice(5)) : undefined
  if (pinned && !items.some((x) => x.kind === 'task' && x.task.id === pinned.id)) items.unshift({ key: pick!, kind: 'task', task: pinned, reason: pinned.timerStartedAt ? 'running' : 'doing' })
  const cur = items.find((x) => x.key === pick || (pinned && x.kind === 'task' && x.task.id === pinned.id)) ?? items[0]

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

  const switcher = items.length > 1 && (
    <select className="nowv__pick" value={cur.key} onChange={(e) => setNowPick(e.target.value)} aria-label="Switch to">
      {items.map((x) => (
        <option key={x.key} value={x.key}>
          {REASON_LABEL[x.reason]}: {titleOf(x)}
          {x.time ? ` · ${x.time}` : ''}
        </option>
      ))}
    </select>
  )

  // Tasks and routines open in the same Taskpad layout as everywhere else.
  if (task)
    return (
      <div className="nowv nowv--pad" style={{ ['--nc' as string]: color }}>
        <div className="nowv__strip small dim">
          {REASON_LABEL[cur.reason]}
          {period && ` · ${periodKeyLabel(period)}`}
          <span className="grow" />
          {switcher}
        </div>
        <Taskpad
          key={task.id}
          taskId={task.id}
          mode="page"
          bar={
            <button className="btn btn--primary" onClick={done}>
              ✓ Done
            </button>
          }
        />
      </div>
    )
  if (cur.kind === 'routine')
    return (
      <div className="nowv nowv--pad" style={{ ['--nc' as string]: color }}>
        <div className="nowv__strip small dim">
          {REASON_LABEL[cur.reason]}
          <span className="grow" />
          {switcher}
        </div>
        <RoutinePad
          key={cur.key}
          item={cur.item}
          period={cur.period}
          bar={
            <div className="nowv__clock">
              {running ? (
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
          }
        />
      </div>
    )
  return null

}
