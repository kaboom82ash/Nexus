import { useState } from 'react'
import { store, usePlanner } from '../store'
import { BlockedBadge } from './WsLinks'
import {
  createTask,
  createWorkstream,
  startTask,
  deleteWorkstream,
  moveTask,
  moveWorkstream,
  sortedProjects,
  tasksOf,
  workstreamsOf,
} from '../actions'
import { parseQuickAdd, splitPastedLines } from '../quickadd'
import { formatHours } from '../dates'
import { InlineText, useNav } from '../ui'
import { TASK_MIME, TaskRow } from './TaskRow'
import type { Priority, Task, Workstream } from '../types'
import { WsColorPicker, wsColor } from './WsStyle'
import { WsRoutineRing, WsRoutineRings } from './RoutineRings'
import { SessionEditor } from '../views/Routines'
import { sessionText } from './WorkTime'
import { WsTimeline } from './WsTimeline'

const PRIOS: { value: Priority; label: string; icon: string }[] = [
  { value: 'high', label: 'High', icon: '🔴' },
  { value: 'med', label: 'Medium', icon: '🟡' },
  { value: 'low', label: 'Low', icon: '🔵' },
]
import { WsMailIcon } from './WsMail'

/** Inline "+ Add task" row: Enter adds and keeps focus; pasting many lines adds many. */
export function AddTaskRow({ workstream, priority, placeholder = '+ Add task  (Enter)' }: { workstream: Workstream; /** Priority for new tasks unless the line says otherwise. */ priority?: Priority; placeholder?: string }) {
  const [text, setText] = useState('')
  const add = (line: string) => {
    const parsed = parseQuickAdd(line, { projects: [], workstreams: [], contacts: [] })
    if (!parsed.title) return
    createTask({
      title: parsed.title,
      projectId: workstream.projectId,
      workstreamId: workstream.id,
      estimateHours: parsed.estimateHours ?? undefined,
      priority: parsed.priority ?? priority ?? undefined,
      dueDate: parsed.dueDate,
      thisWeek: parsed.thisWeek,
      recurrence: parsed.recurrence ?? undefined,
    })
  }
  return (
    <input
      className="addrow"
      placeholder={placeholder}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && text.trim()) {
          add(text)
          setText('')
        }
        if (e.key === 'Escape') (e.target as HTMLInputElement).blur()
        e.stopPropagation()
      }}
      onPaste={(e) => {
        const lines = splitPastedLines(e.clipboardData.getData('text'))
        if (lines.length > 1) {
          e.preventDefault()
          store.transact(`Added ${lines.length} tasks`, () => lines.forEach(add))
        }
      }}
    />
  )
}

export function WorkstreamColumn({
  workstream,
  filter,
  showDone,
  selectedId,
}: {
  workstream: Workstream
  filter?: (t: Task) => boolean
  showDone: boolean
  selectedId?: string | null
}) {
  const p = usePlanner()
  const nav = useNav()
  const [menu, setMenu] = useState(false)
  const [slotsOpen, setSlotsOpen] = useState(false)
  const [recent, setRecent] = useState(false)
  const [addPrio, setAddPrio] = useState<Priority>('med')
  const all = tasksOf((t) => t.workstreamId === workstream.id)
  const tasks = all.filter((t) => (showDone || t.status !== 'done') && (!filter || filter(t)))
  const openHours = all.filter((t) => t.status !== 'done').reduce((s, t) => s + t.estimateHours, 0)
  const doneCount = all.filter((t) => t.status === 'done').length
  const projectColor = p.get('projects', workstream.projectId)?.color ?? '#6366f1'
  const color = wsColor(workstream, projectColor)
  const slots = p.list('routineSessions').filter((s) => s.workstreamId === workstream.id)

  return (
    <div
      className={`wscol ${workstream.color ? 'is-colored' : ''}`}
      style={{ ['--wsc' as string]: color }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(TASK_MIME) || e.dataTransfer.types.includes('application/x-nexus-ws')) {
          e.preventDefault()
          e.currentTarget.classList.add('is-dropover')
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) e.currentTarget.classList.remove('is-dropover')
      }}
      onDrop={(e) => {
        e.currentTarget.classList.remove('is-dropover')
        const id = e.dataTransfer.getData(TASK_MIME)
        if (id) moveTask(id, workstream.id, null)
        const wsId = e.dataTransfer.getData('application/x-nexus-ws')
        if (wsId && wsId !== workstream.id) {
          // Reorder: put the dragged workstream before this one.
          const list = workstreamsOf(workstream.projectId).filter((w) => w.id !== wsId)
          const dragged = p.get('workstreams', wsId)
          if (!dragged) return
          store.transact('Reordered workstreams', () => {
            if (dragged.projectId !== workstream.projectId) moveWorkstream(wsId, workstream.projectId)
            const idx = list.findIndex((w) => w.id === workstream.id)
            list.splice(idx, 0, { ...dragged, projectId: workstream.projectId })
            list.forEach((w, i) => store.patch('workstreams', w.id, { sortOrder: i }))
          })
        }
      }}
    >
      <header
        className="wscol__head"
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData('application/x-nexus-ws', workstream.id)
          e.dataTransfer.effectAllowed = 'move'
        }}
        title="Drag to reorder or onto another project"
      >
        <WsRoutineRing wsId={workstream.id} color={color} size={24} onClick={() => nav.go({ name: 'workstream', id: workstream.id })} />
        <InlineText
          className="wscol__name"
          value={workstream.name}
          onSave={(v) => v && store.patch('workstreams', workstream.id, { name: v }, 'Renamed workstream')}
        />
        <button className="icon-btn" title="Open as checklist & timeline" onClick={() => nav.go({ name: 'workstream', id: workstream.id })}>
          ↗
        </button>
        <BlockedBadge wsId={workstream.id} />
        <WsMailIcon wsId={workstream.id} />
        <button className={`icon-btn wscol__recent ${recent ? 'is-on' : ''}`} title="Recent activity and deliverables" aria-label="Recent activity and deliverables" aria-expanded={recent} onClick={() => setRecent(!recent)}>
          🕘
        </button>
        <span className="wscol__count">
          {all.length - doneCount}
          {openHours > 0 && ` · ${formatHours(openHours)}`}
        </span>
        <button className="icon-btn" title="Workstream options" onClick={() => setMenu((m) => !m)}>
          ⋯
        </button>
        {menu && (
          <div className="pmenu" onMouseLeave={() => setMenu(false)}>
            <div className="pmenu__label">Tile colour</div>
            <WsColorPicker ws={workstream} projectColor={projectColor} />
            <div className="pmenu__sep" />
            <div className="pmenu__label">Move to project</div>
            {sortedProjects()
              .filter((x) => x.id !== workstream.projectId)
              .map((x) => (
                <button
                  key={x.id}
                  className="pmenu__item"
                  onClick={() => {
                    moveWorkstream(workstream.id, x.id)
                    setMenu(false)
                  }}
                >
                  {x.icon} {x.name}
                </button>
              ))}
            <div className="pmenu__sep" />
            <button
              className="pmenu__item pmenu__item--danger"
              onClick={() => {
                if (all.length === 0 || confirm(`Delete “${workstream.name}” and its ${all.length} tasks?`)) {
                  deleteWorkstream(workstream.id)
                }
                setMenu(false)
              }}
            >
              Delete workstream
            </button>
          </div>
        )}
      </header>
      <div className="wscol__sub">
        <WsRoutineRings wsId={workstream.id} color={color} size={30} summary={false} />
        <button
          className={`wscol__slot ${slots.length ? 'is-set' : ''} ${slotsOpen ? 'is-open' : ''}`}
          onClick={() => setSlotsOpen(!slotsOpen)}
          aria-expanded={slotsOpen}
          title={slots.length ? 'This workstream’s time slots: click to change' : 'Give this workstream its own recurring time slot'}
        >
          ⏰ {slots.length ? slots.map(sessionText).join(' · ') : 'Set time slot'}
        </button>
        {slotsOpen && (
          <div className="wscol__sloted">
            <SessionEditor projectId={workstream.projectId} workstreamId={workstream.id} compact />
          </div>
        )}
        {recent && (
          <div className="wscol__recentbox">
            <div className="wscol__recenthead small">
              🕘 Recent activity & deliverables
              <button className="linkbtn small" onClick={() => nav.go({ name: 'workstream', id: workstream.id })}>
                Full timeline ›
              </button>
            </div>
            <WsTimeline wsId={workstream.id} compact />
          </div>
        )}
      </div>
      <div className="wscol__tasks">
        {PRIOS.map((pr) => {
          const group = tasks.filter((t) => t.status !== 'done' && t.priority === pr.value)
          if (!group.length) return null
          const next = group.find((t) => t.status !== 'doing')
          const doing = group.filter((t) => t.status === 'doing').length
          return (
            <div key={pr.value} className={`wscol__prio wscol__prio--${pr.value}`}>
              <div className="wscol__phead">
                <span>
                  {pr.icon} {pr.label} <span className="dim">{group.length}</span>
                  {doing > 0 && <span className="wscol__doing"> · ▶ {doing} in progress</span>}
                </span>
                {next && (
                  <button className="wscol__startnext" onClick={() => startTask(next)} title={`Start “${next.title}”`}>
                    ▶ Start next
                  </button>
                )}
              </div>
              {group.map((t) => (
                <TaskRow
                  key={t.id}
                  task={t}
                  startable
                  selected={selectedId === t.id}
                  onDropBefore={(id) =>
                    store.transact('Moved task', () => {
                      moveTask(id, workstream.id, t.id)
                      // Dropped into another priority group: it takes that priority.
                      if (p.get('tasks', id)?.priority !== pr.value) store.patch('tasks', id, { priority: pr.value })
                    })
                  }
                />
              ))}
            </div>
          )
        })}
        {tasks.filter((t) => t.status === 'done').map((t) => (
          <TaskRow key={t.id} task={t} selected={selectedId === t.id} />
        ))}
        {tasks.length === 0 && <div className="wscol__empty">No tasks yet</div>}
      </div>
      <div className="wscol__add">
        <span className="wscol__addprio" role="group" aria-label="Priority for new tasks">
          {PRIOS.map((pr) => (
            <button key={pr.value} className={addPrio === pr.value ? 'is-on' : ''} aria-pressed={addPrio === pr.value} title={`New tasks: ${pr.label} priority`} onClick={() => setAddPrio(pr.value)}>
              {pr.icon}
            </button>
          ))}
        </span>
        <AddTaskRow workstream={workstream} priority={addPrio} placeholder={`+ Add ${PRIOS.find((x) => x.value === addPrio)!.label.toLowerCase()} task`} />
      </div>
    </div>
  )
}

export function Board({
  projectId,
  filter,
  showDone,
}: {
  projectId: string
  filter?: (t: Task) => boolean
  showDone: boolean
}) {
  usePlanner()
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const list = workstreamsOf(projectId)
  return (
    <div className="board">
      {list.map((w) => (
        <WorkstreamColumn key={w.id} workstream={w} filter={filter} showDone={showDone} />
      ))}
      <div className="wscol wscol--add">
        {adding ? (
          <input
            autoFocus
            className="addrow"
            placeholder="Workstream name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => setAdding(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && name.trim()) {
                createWorkstream(projectId, name.trim())
                setName('')
                setAdding(false)
              }
              if (e.key === 'Escape') setAdding(false)
              e.stopPropagation()
            }}
          />
        ) : (
          <button className="btn btn--ghost wscol__addbtn" onClick={() => setAdding(true)}>
            + Add workstream
          </button>
        )}
      </div>
    </div>
  )
}
