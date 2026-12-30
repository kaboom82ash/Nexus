import { useEffect, useState } from 'react'
import { store, usePlanner } from '../store'
import { pauseTask, runningTimers, startTask, stopTimer, timerHours, toggleDone } from '../actions'
import { formatHours } from '../dates'
import { useNav } from '../ui'
import type { Task } from '../types'
import { setNowPick } from '../nowPick'

/**
 * The timer behind ▶ Start. Start begins it; pause, done or ■ stops it and
 * logs the time as work on the task's workstream. A timer left running for
 * hours asks how long you really worked before it logs anything.
 */

/** Re-render every `ms` while `on`. */
export function useTick(on: boolean, ms = 1000) {
  const [, set] = useState(0)
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => set((n) => n + 1), ms)
    return () => clearInterval(t)
  }, [on, ms])
}

/** 0:07, 1:23:05 */
export function elapsedText(hours: number): string {
  const s = Math.floor(hours * 3600)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = String(m).padStart(h ? 2 : 1, '0')
  return h ? `${h}:${mm}:${String(sec).padStart(2, '0')}` : `${mm}:${String(sec).padStart(2, '0')}`
}

/** Timers longer than this ask before logging. */
const LONG_HOURS = 4

/**
 * How many hours to log for a stopped timer: what it counted, or, for a long
 * one, what you type. undefined = cancelled.
 */
export function confirmHours(task: Task): number | null | undefined {
  const h = timerHours(task)
  if (h < LONG_HOURS) return null
  const ans = window.prompt(`The timer on “${task.title}” ran ${formatHours(h)}. How many hours did you really work? (0 logs nothing)`, String(Math.round(h * 4) / 4))
  if (ans == null) return undefined
  const n = Number(ans.replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? n : undefined
}

export function stopTimerUI(task: Task, how: 'stop' | 'pause' | 'done' = 'stop') {
  const hours = confirmHours(task)
  if (hours === undefined) return
  if (how === 'pause') pauseTask(task, hours)
  else if (how === 'done') toggleDone(task, { hours })
  else stopTimer(task, hours)
}

/** ▶ Start / ⏸ with the time counted so far. */
export function TimerButton({ task, big = false }: { task: Task; big?: boolean }) {
  const running = !!task.timerStartedAt
  useTick(running)
  const doing = task.status === 'doing'
  // In progress with its timer stopped (another task took over): ▶ times it again.
  const resume = doing && !running
  return (
    <button
      className={`tstart ${doing ? 'is-doing' : ''} ${running ? 'is-timing' : ''} ${big ? 'tstart--big' : ''}`}
      title={running ? 'Timer running: click to pause and log the time' : resume ? 'In progress, timer stopped: click to time it again' : 'Start this task now (starts a timer)'}
      aria-label={running ? `Pause ${task.title}` : resume ? `Resume ${task.title}` : `Start ${task.title}`}
      onClick={(e) => {
        e.stopPropagation()
        if (running) stopTimerUI(task, 'pause')
        else {
          startTask(task)
          setNowPick(`t:${task.id}`)
        }
      }}
    >
      {running ? '⏸' : '▶'}
      {running && <span className="tstart__time">{elapsedText(timerHours(task))}</span>}
      {big && !running && <span className="tstart__time">{resume ? 'Resume' : 'Start'}</span>}
    </button>
  )
}

/** A bar at the top of every page while a timer runs. */
export function RunningTimerBar() {
  usePlanner()
  const nav = useNav()
  const list = runningTimers()
  useTick(list.length > 0)
  if (!list.length) return null
  return (
    <div className="timerbar" role="status">
      {list.map((t) => {
        const ws = store.get('workstreams', t.workstreamId)
        return (
          <div key={t.id} className="timerbar__item">
            <span className="timerbar__dot" aria-hidden />
            <button className="timerbar__task" onClick={() => nav.openTask(t.id)} title="Open the task">
              ⏱ <b>{t.title}</b>
              {ws && <span className="dim small"> · {ws.name}</span>}
            </button>
            <span className="timerbar__time">{elapsedText(timerHours(t))}</span>
            <button className="btn btn--sm" onClick={() => stopTimerUI(t, 'pause')} title="Stop the timer, log the time and put the task back to to-do">
              ⏸ Pause
            </button>
            <button className="btn btn--sm btn--primary" onClick={() => stopTimerUI(t, 'done')} title="Log the time and mark the task done">
              ✓ Done
            </button>
          </div>
        )
      })}
    </div>
  )
}
