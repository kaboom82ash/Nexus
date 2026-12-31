import { store, usePlanner } from '../planner/store'
import { runningTimers, startTask, timerHours } from '../planner/actions'
import { elapsedText, stopTimerUI, useTick } from '../planner/components/Timer'

/**
 * In the app's top bar: the task being worked on and its live timer, with
 * pause and done. With no timer running, the task last in progress offers ▶.
 */
export function HeaderTimer() {
  usePlanner()
  const running = runningTimers()
  useTick(running.length > 0)
  const t =
    running[0] ??
    store
      .list('tasks')
      .filter((x) => x.status === 'doing')
      .sort((a, b) => (b.lastWorkedAt ?? '').localeCompare(a.lastWorkedAt ?? ''))[0]
  if (!t) return null
  const on = !!t.timerStartedAt
  const open = () => window.dispatchEvent(new CustomEvent('nexus:planner-task', { detail: t.id }))
  return (
    <div className={`htimer ${on ? 'is-on' : ''}`} role="timer" aria-live="off">
      <span className="htimer__dot" aria-hidden />
      <button className="htimer__task" onClick={open} title={`Open “${t.title}”`}>
        {t.title}
      </button>
      {on ? (
        <>
          <span className="htimer__time" aria-label="Time on this task">{elapsedText(timerHours(t))}</span>
          <button className="htimer__btn" onClick={() => stopTimerUI(t, 'pause')} title="Pause: stop the timer and log the time" aria-label="Pause the timer">
            ⏸
          </button>
          <button className="htimer__btn" onClick={() => stopTimerUI(t, 'done')} title="Done: log the time and mark the task done" aria-label="Mark done">
            ✓
          </button>
        </>
      ) : (
        <button className="htimer__btn" onClick={() => startTask(t)} title="In progress, timer stopped: time it again" aria-label="Resume the timer">
          ▶
        </button>
      )}
    </div>
  )
}
