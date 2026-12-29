import { store, usePlanner } from '../store'
import { formatDate, formatHours, todayStr } from '../dates'
import { isOverdue, openPrereqs, toggleDone } from '../actions'
import { TimerButton, stopTimerUI } from './Timer'
import { InlineText, ProjectDot, useNav } from '../ui'
import { CADENCE_LABEL, type Task } from '../types'
import { FILE_MIME } from './ProjectFiles'
import { newId } from '../store'
import { isDocRoutine } from '../routineRecords'
import type { FileEntry } from '../files'

/** A file dragged from the project files list onto a task links it. */
function linkFileToTask(task: Task, payload: string) {
  try {
    const { f, sourceId } = JSON.parse(payload) as { f: FileEntry; sourceId: string }
    store.put(
      'links',
      {
        id: newId(),
        updatedAt: new Date().toISOString(),
        taskId: task.id,
        projectId: task.projectId,
        kind: 'file',
        source: f.source,
        externalId: f.ref,
        title: f.name,
        url: f.url ?? '',
        meta: { sourceId, size: f.size, modified: f.modified, mimeType: f.mimeType },
        pinned: false,
      },
      `Linked “${f.name}” to “${task.title}”`,
    )
  } catch {
    /* not a file payload */
  }
}

export const TASK_MIME = 'application/x-nexus-task'

export function TaskRow({
  task,
  showProject = false,
  selected = false,
  onDropBefore,
  startable = false,
}: {
  /** Show a ▶ Start / ⏸ Pause button. */
  startable?: boolean
  task: Task
  showProject?: boolean
  selected?: boolean
  /** Called when another task is dropped onto this row. */
  onDropBefore?: (draggedId: string) => void
}) {
  const p = usePlanner()
  const nav = useNav()
  const project = p.get('projects', task.projectId)
  const ws = p.get('workstreams', task.workstreamId)
  const docRoutine = task.recurrence !== 'none' && isDocRoutine(task, task.routineId ? p.get('routineItems', task.routineId) : undefined)
  const done = task.status === 'done'
  const overdue = isOverdue(task)
  const links = p.list('links').filter((l) => l.taskId === task.id).length
  const subDone = task.subtasks.filter((s) => s.done).length
  const followUpDue = task.followUpDate && task.followUpDate <= todayStr() && !done
  const waiting = done ? 0 : openPrereqs(task).length

  return (
    <div
      className={`trow ${done ? 'is-done' : ''} ${selected ? 'is-selected' : ''} ${nav.taskId === task.id ? 'is-open' : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(TASK_MIME, task.id)
        e.dataTransfer.setData('text/plain', task.title)
        e.dataTransfer.effectAllowed = 'move'
      }}
      onDragOver={(e) => {
        if (
          (onDropBefore && e.dataTransfer.types.includes(TASK_MIME)) ||
          e.dataTransfer.types.includes(FILE_MIME)
        ) {
          e.preventDefault()
          e.currentTarget.classList.add('is-dropover')
        }
      }}
      onDragLeave={(e) => e.currentTarget.classList.remove('is-dropover')}
      onDrop={(e) => {
        e.currentTarget.classList.remove('is-dropover')
        const file = e.dataTransfer.getData(FILE_MIME)
        if (file) {
          e.preventDefault()
          e.stopPropagation()
          linkFileToTask(task, file)
          return
        }
        const id = e.dataTransfer.getData(TASK_MIME)
        if (id && id !== task.id && onDropBefore) {
          e.preventDefault()
          e.stopPropagation()
          onDropBefore(id)
        }
      }}
      onClick={() => nav.openTask(task.id)}
      data-task-id={task.id}
    >
      <button
        className={`tcheck ${done ? 'is-on' : ''}`}
        aria-label={done ? 'Mark not done' : 'Mark done'}
        onClick={(e) => {
          e.stopPropagation()
          if (task.timerStartedAt && !done) stopTimerUI(task, 'done')
          else toggleDone(task)
        }}
      >
        {done ? '✓' : ''}
      </button>
      <div className="trow__main">
        <div className="trow__title">
          {task.priority === 'high' && !done && <span className="tprio" title="High priority">!</span>}
          {task.starred && <span title="Flagged">⭐</span>}
          {docRoutine && (
            <span className="docrep docrep--sm" title="A routine that produces a document each time" aria-label="Recurring document">
              📄<span className="docrep__loop">🔁</span>
            </span>
          )}
          <InlineText
            value={task.title}
            editOn="dblclick"
            onSave={(v) => v && store.patch('tasks', task.id, { title: v }, 'Renamed task')}
          />
        </div>
        <div className="trow__meta">
          {showProject && project && (
            <span className="chip chip--project" onClick={(e) => { e.stopPropagation(); nav.go({ name: 'project', id: project.id }) }}>
              <ProjectDot project={project} size={8} /> {project.name}
              {ws && ws.name !== 'General' ? ` / ${ws.icon ? ws.icon + ' ' : ''}${ws.name}` : ''}
            </span>
          )}
          {task.dueDate && (
            <span className={`chip ${overdue ? 'chip--danger' : task.dueDate === todayStr() ? 'chip--warn' : ''}`}>
              📅 {formatDate(task.dueDate)}
            </span>
          )}
          {followUpDue && <span className="chip chip--warn">↩ follow up</span>}
          {task.estimateHours > 0 && <span className="chip">⏱ {formatHours(task.estimateHours)}</span>}
          {task.thisWeek && !done && <span className="chip chip--accent">This week</span>}
          {task.status === 'waiting' && <span className="chip">⏸ waiting</span>}
          {task.status === 'doing' && <span className="chip chip--accent">▶ in progress</span>}
          {task.recurrence !== 'none' && <span className="chip" title="A routine: it comes back each period">🔁 {CADENCE_LABEL[task.recurrence]} routine</span>}
          {waiting > 0 && <span className="chip chip--warn" title={`Waits on ${waiting} unfinished task${waiting === 1 ? '' : 's'}`}>⛔ waits on {waiting}</span>}
          {task.output && (task.output.url || task.output.ref) && <span className="chip" title={`Output: ${task.output.name ?? task.output.url ?? ''}`}>📤 output</span>}
          {task.subtasks.length > 0 && <span className="chip">☑ {subDone}/{task.subtasks.length}</span>}
          {task.contactIds.length > 0 && <span className="chip">👤 {task.contactIds.length}</span>}
          {links > 0 && <span className="chip">🔗 {links}</span>}
        </div>
      </div>
      {startable && !done && (
        <TimerButton task={task} />
      )}
    </div>
  )
}
