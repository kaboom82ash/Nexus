import { useState } from 'react'
import { store, usePlanner } from '../store'
import { compareTasks, deleteWorkstream, moveTask } from '../actions'
import { addDays, formatHours, startOfWeek } from '../dates'
import { AddTaskRow } from '../components/Board'
import { TaskRow } from '../components/TaskRow'
import { SessionEditor } from './Routines'
import { Gantt } from './Timeline'
import { Card, Empty, InlineText, ProgressBar, ProjectDot, Segmented, useNav } from '../ui'
import { Bookmarks } from '../components/Bookmarks'
import { BlockedBadge, WsLinks } from '../components/WsLinks'
import { WsMailIcon } from '../components/WsMail'

/**
 * One workstream: its tasks as a checklist, its recurring time slots, and a
 * timeline of when its work is planned.
 */
export function WorkstreamView({ id }: { id: string }) {
  const p = usePlanner()
  const nav = useNav()
  const [tab, setTab] = useState<'checklist' | 'timeline'>(
    () => (localStorage.getItem('nexus.planner.wsTab') as 'checklist' | 'timeline') || 'checklist',
  )
  const [showDone, setShowDone] = useState(false)
  const ws = p.get('workstreams', id)
  const pr = ws && p.get('projects', ws.projectId)
  if (!ws || !pr) return <Empty title="This workstream no longer exists" />

  const tasks = p.list('tasks').filter((t) => t.workstreamId === id).sort(compareTasks)
  const open = tasks.filter((t) => t.status !== 'done')
  const done = tasks.filter((t) => t.status === 'done')
  const left = open.reduce((s, t) => s + t.estimateHours, 0)

  // This week: hours reserved in its slots vs hours of its tasks booked.
  const weekStart = startOfWeek(new Date())
  const weekEnd = addDays(weekStart, 7)
  const slotHours = p
    .list('routineSessions')
    .filter((s) => s.workstreamId === id)
    .reduce((s, x) => s + (x.weekdays.length * x.minutes) / 60, 0)
  const taskIds = new Set(tasks.map((t) => t.id))
  const booked = p
    .list('blocks')
    .filter((b) => taskIds.has(b.taskId) && new Date(b.start) >= weekStart && new Date(b.start) < weekEnd)
    .reduce((s, b) => s + (+new Date(b.end) - +new Date(b.start)) / 3_600_000, 0)

  const setTabKeep = (t: 'checklist' | 'timeline') => {
    setTab(t)
    localStorage.setItem('nexus.planner.wsTab', t)
  }

  return (
    <div className="view view--ws">
      <div className="wshead" style={{ borderColor: pr.color }}>
        <div className="wshead__crumbs">
          <button className="linkbtn" onClick={() => nav.go({ name: 'project', id: pr.id })}>
            <ProjectDot project={pr} /> {pr.name}
          </button>
          <span className="dim">›</span>
        </div>
        <h2>
          <InlineText value={ws.name} onSave={(v) => v && store.patch('workstreams', id, { name: v }, 'Renamed workstream')} />
        </h2>
        <BlockedBadge wsId={id} />
        <WsMailIcon wsId={id} always />
        <div className="wshead__stats small">
          <b>{done.length}</b>/{tasks.length} done · <b>{formatHours(left)}</b> left
          {slotHours > 0 ? (
            <>
              {' '}
              · this week <b>{formatHours(booked)}</b> planned of <b>{formatHours(slotHours)}</b> in its slots
            </>
          ) : (
            ' · no time slot yet'
          )}
        </div>
        <ProgressBar value={tasks.length ? done.length / tasks.length : 0} color={pr.color} />
        <div className="row wshead__actions">
          <Segmented
            value={tab}
            onChange={setTabKeep}
            options={[
              { value: 'checklist', label: '☑ Checklist' },
              { value: 'timeline', label: '▤ Timeline' },
            ]}
          />
          <button
            className="btn btn--sm"
            onClick={() => {
              sessionStorage.setItem('nexus.planner.calFocus', `w:${id}`)
              nav.go({ name: 'calendar' })
            }}
            title="Open the calendar with this workstream highlighted"
          >
            📆 Show on calendar
          </button>
          <button className="btn btn--sm" onClick={() => nav.quickAdd({ projectId: pr.id, workstreamId: id })}>
            + Quick add
          </button>
          <span className="grow" />
          <button
            className="btn btn--sm btn--danger"
            onClick={() => {
              if (!confirm(`Delete “${ws.name}” and its ${tasks.length} tasks?`)) return
              deleteWorkstream(id)
              nav.go({ name: 'project', id: pr.id })
            }}
          >
            Delete
          </button>
        </div>
      </div>

      <div className="wsgrid">
        <div>
          {tab === 'checklist' ? (
            <Card
              title={`Checklist · ${open.length} open`}
              actions={
                <label className="small row">
                  <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show {done.length} done
                </label>
              }
            >
              <div className="checklist">
                {open.map((t) => (
                  <TaskRow key={t.id} task={t} onDropBefore={(dragged) => moveTask(dragged, id, t.id)} />
                ))}
                <AddTaskRow workstream={ws} />
                {showDone && done.map((t) => <TaskRow key={t.id} task={t} />)}
              </div>
            </Card>
          ) : (
            <Card title="Timeline">
              <Gantt workstreamId={id} weeks={4} />
            </Card>
          )}
        </div>
        <div>
          <Card title="Time slots">
            <p className="settings__hint">
              Recurring time for this workstream. “Plan my week” fills it with these tasks, most urgent first. You can also drag on
              the calendar to add one.
            </p>
            <SessionEditor projectId={pr.id} workstreamId={id} compact />
          </Card>
          <Card title="⛓ Linked workstreams">
            <WsLinks wsId={id} />
          </Card>
          <Card title="🔗 Bookmarks & web">
            <Bookmarks projectId={pr.id} workstreamId={id} />
          </Card>
        </div>
      </div>
    </div>
  )
}
