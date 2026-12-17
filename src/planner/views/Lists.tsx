import { useEffect, useMemo, useRef, useState } from 'react'
import { store, usePlanner } from '../store'
import {
  callBackTasks,
  compareUrgency,
  isOverdue,
  sortedProjects,
  tasksOf,
  toggleDone,
  workstreamsOf,
} from '../actions'
import { addDays, formatHours, formatTime, startOfWeek, todayStr, ymd } from '../dates'
import { scheduleSoon } from '../scheduleOps'
import { TaskRow } from '../components/TaskRow'
import { WorkstreamColumn } from '../components/Board'
import { Card, Empty, ProjectDot, Segmented, useNav } from '../ui'
import { periodKey } from '../dates'
import type { Task } from '../types'

/**
 * Keyboard: j/k move, x complete, e open, s schedule next free slot,
 * w toggle this week, / focus search.
 */
export function useTaskKeys(ids: string[], searchRef?: React.RefObject<HTMLInputElement>) {
  const nav = useNav()
  const [sel, setSel] = useState<string | null>(null)
  const idsRef = useRef(ids)
  idsRef.current = ids
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return
      const list = idsRef.current
      const i = sel ? list.indexOf(sel) : -1
      const pick = (n: number) => {
        const id = list[Math.max(0, Math.min(list.length - 1, n))]
        if (!id) return
        setSel(id)
        document.querySelector(`[data-task-id="${id}"]`)?.scrollIntoView({ block: 'nearest' })
      }
      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault()
        pick(i + 1)
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault()
        pick(i - 1)
      } else if (e.key === '/' && searchRef?.current) {
        e.preventDefault()
        searchRef.current.focus()
      } else if (sel) {
        const task = store.get('tasks', sel)
        if (!task) return
        if (e.key === 'x') toggleDone(task)
        else if (e.key === 'e' || e.key === 'Enter') nav.openTask(sel)
        else if (e.key === 's') {
          const when = scheduleSoon(sel)
          nav.toast(when ? `Scheduled “${task.title}” for ${when}` : 'No free time found in the next 3 weeks')
        } else if (e.key === 'w') store.patch('tasks', sel, { thisWeek: !task.thisWeek })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sel, nav, searchRef])
  return sel
}

function Group({ title, tasks, sel, showProject = true, empty }: { title: string; tasks: Task[]; sel: string | null; showProject?: boolean; empty?: string }) {
  if (!tasks.length && !empty) return null
  return (
    <Card title={`${title} · ${tasks.length}`}>
      {tasks.length === 0 ? (
        <p className="settings__hint">{empty}</p>
      ) : (
        tasks.map((t) => <TaskRow key={t.id} task={t} showProject={showProject} selected={sel === t.id} />)
      )}
    </Card>
  )
}

export function Today() {
  const p = usePlanner()
  const nav = useNav()
  const today = todayStr()
  const open = p.list('tasks').filter((t) => t.status !== 'done')
  const overdue = open.filter(isOverdue).sort(compareUrgency)
  const dueToday = open.filter((t) => t.dueDate === today).sort(compareUrgency)
  const followUps = open.filter((t) => t.followUpDate && t.followUpDate <= today && t.dueDate !== today).sort(compareUrgency)
  const now = new Date()
  const dayStart = new Date(today + 'T00:00:00')
  const dayEnd = addDays(dayStart, 1)
  const blocks = p
    .list('blocks')
    .filter((b) => new Date(b.start) >= dayStart && new Date(b.start) < dayEnd)
    .sort((a, b) => a.start.localeCompare(b.start))
  const callBack = callBackTasks()
  const ids = [...overdue, ...dueToday, ...followUps].map((t) => t.id)
  const sel = useTaskKeys(ids)
  const routineToday = p
    .list('routineItems')
    .filter((i) => i.cadence === 'daily' && (!i.projectId || p.get('projects', i.projectId)?.status === 'active'))
    .sort((a, b) => (a.projectId ? 1 : 0) - (b.projectId ? 1 : 0))
  const ticked = new Set(p.list('routineChecks').filter((c) => c.period === periodKey('daily')).map((c) => c.itemId))

  return (
    <div className="view">
      <div className="view__head">
        <h2>Today</h2>
        <span className="dim">{now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
        <button className="btn btn--primary" onClick={() => nav.quickAdd()}>
          + Quick add
        </button>
      </div>
      <div className="cols">
        <div className="cols__main">
          <Group title="Overdue" tasks={overdue} sel={sel} />
          <Group title="Due today" tasks={dueToday} sel={sel} empty="Nothing due today." />
          <Group title="Follow-ups due" tasks={followUps} sel={sel} />
        </div>
        <div className="cols__side">
          <Card title="Today’s plan" actions={<button className="btn btn--sm" onClick={() => nav.go({ name: 'calendar' })}>Calendar</button>}>
            {blocks.length === 0 && <p className="settings__hint">No work blocks today. Use “Plan my week” on the calendar.</p>}
            {blocks.map((b) => {
              const t = p.get('tasks', b.taskId)
              const pr = t && p.get('projects', t.projectId)
              const past = new Date(b.end) < now
              return (
                <div key={b.id} className={`blockrow ${past ? 'is-past' : ''}`} onClick={() => t && nav.openTask(t.id)}>
                  <span className="blockrow__time">{formatTime(new Date(b.start))}</span>
                  <ProjectDot project={pr} />
                  <span className={t?.status === 'done' ? 'strike' : ''}>{t?.title ?? '(deleted task)'}</span>
                </div>
              )
            })}
          </Card>
          <Card title="Daily routine" actions={<button className="btn btn--sm" onClick={() => nav.go({ name: 'routines' })}>Edit</button>}>
            {routineToday.length === 0 && <p className="settings__hint">Add daily routine items on the Routines page.</p>}
            {routineToday.map((i) => (
              <label key={i.id} className={`ritem ${ticked.has(i.id) ? 'is-done' : ''}`}>
                <input
                  type="checkbox"
                  checked={ticked.has(i.id)}
                  onChange={() => {
                    const ch = p.list('routineChecks').find((c) => c.itemId === i.id && c.period === periodKey('daily'))
                    if (ch) store.remove('routineChecks', ch.id, `Unticked ${i.title}`)
                    else store.put('routineChecks', { id: crypto.randomUUID(), updatedAt: new Date().toISOString(), itemId: i.id, period: periodKey('daily') }, `Ticked ${i.title}`)
                  }}
                />
                {i.projectId && <ProjectDot project={p.get('projects', i.projectId)} />}
                {i.title}
              </label>
            ))}
          </Card>
          <Card title={`Call back · ${callBack.length}`}>
            {callBack.length === 0 && <p className="settings__hint">Tasks in a “Call Back” list, or waiting with a follow-up date, show here.</p>}
            {callBack.map((t) => (
              <TaskRow key={t.id} task={t} showProject />
            ))}
          </Card>
        </div>
      </div>
    </div>
  )
}

export function ThisWeek() {
  const p = usePlanner()
  const nav = useNav()
  const weekStart = startOfWeek(new Date())
  const weekEnd = ymd(addDays(weekStart, 6))
  const tasks = p
    .list('tasks')
    .filter((t) => t.status !== 'done' && (t.thisWeek || (t.dueDate && t.dueDate <= weekEnd)))
    .sort(compareUrgency)
  const sel = useTaskKeys(tasks.map((t) => t.id))
  const byProject = new Map<string, Task[]>()
  for (const t of tasks) byProject.set(t.projectId, [...(byProject.get(t.projectId) ?? []), t])
  const total = tasks.reduce((s, t) => s + t.estimateHours, 0)
  let available = 0
  for (const s of p.list('routineSessions')) if (s.projectId) available += (s.weekdays.length * s.minutes) / 60

  return (
    <div className="view">
      <div className="view__head">
        <h2>This week</h2>
        <span className="dim">
          {tasks.length} tasks · <b>{formatHours(total)}</b> estimated · <b>{formatHours(available)}</b> of project sessions
        </span>
        {total > available && available > 0 && <span className="chip chip--danger">Over by {formatHours(total - available)}</span>}
        <button className="btn" onClick={() => nav.go({ name: 'calendar' })}>
          Plan on calendar →
        </button>
      </div>
      {tasks.length === 0 && (
        <Empty icon="🗓" title="Nothing flagged for this week">
          Add <code>*week</code> in quick add, press <kbd>w</kbd> on a selected task, or use “+ This week” in a task.
        </Empty>
      )}
      {sortedProjects()
        .filter((pr) => byProject.has(pr.id))
        .map((pr) => {
          const list = byProject.get(pr.id)!
          return (
            <Card
              key={pr.id}
              title={
                <span className="row">
                  <ProjectDot project={pr} /> {pr.name} · {formatHours(list.reduce((s, t) => s + t.estimateHours, 0))}
                </span>
              }
            >
              {list.map((t) => (
                <TaskRow key={t.id} task={t} selected={sel === t.id} />
              ))}
            </Card>
          )
        })}
    </div>
  )
}

type Filter = 'all' | 'week' | 'overdue' | 'waiting' | 'high'

export function MasterList() {
  const p = usePlanner()
  const nav = useNav()
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [contact, setContact] = useState('')
  const [showDone, setShowDone] = useState(false)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('nexus.planner.collapsed') ?? '{}')
    } catch {
      return {}
    }
  })
  const searchRef = useRef<HTMLInputElement>(null)
  const toggleCollapse = (id: string) => {
    const next = { ...collapsed, [id]: !collapsed[id] }
    setCollapsed(next)
    localStorage.setItem('nexus.planner.collapsed', JSON.stringify(next))
  }

  const match = useMemo(() => {
    const term = q.trim().toLowerCase()
    return (t: Task) => {
      if (term && !t.title.toLowerCase().includes(term) && !t.notes.toLowerCase().includes(term)) return false
      if (contact && !t.contactIds.includes(contact)) return false
      if (filter === 'week') return t.thisWeek
      if (filter === 'overdue') return isOverdue(t)
      if (filter === 'waiting') return t.status === 'waiting'
      if (filter === 'high') return t.priority === 'high'
      return true
    }
  }, [q, contact, filter])

  const projects = sortedProjects()
  const visibleIds = tasksOf((t) => (showDone || t.status !== 'done') && match(t))
    .filter((t) => !collapsed[t.projectId])
    .map((t) => t.id)
  const sel = useTaskKeys(visibleIds, searchRef)
  const filtering = filter !== 'all' || !!q || !!contact

  return (
    <div className="view">
      <div className="view__head">
        <h2>Master list</h2>
        <input ref={searchRef} className="search" placeholder="Search tasks  ( / )" value={q} onChange={(e) => setQ(e.target.value)} />
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'week', label: 'This week' },
            { value: 'overdue', label: 'Overdue' },
            { value: 'waiting', label: 'Waiting' },
            { value: 'high', label: 'High' },
          ]}
        />
        <select value={contact} onChange={(e) => setContact(e.target.value)}>
          <option value="">Anyone</option>
          {p
            .list('contacts')
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
        <label className="small row">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Done
        </label>
      </div>
      <p className="keyhint">
        <kbd>j</kbd>/<kbd>k</kbd> move · <kbd>x</kbd> done · <kbd>e</kbd> open · <kbd>s</kbd> schedule · <kbd>w</kbd> this week · <kbd>/</kbd> search · <kbd>n</kbd> quick add
      </p>
      {projects.length === 0 && <Empty icon="📋" title="Your master list is empty">Create a project on Home or import your Evernote list in Settings.</Empty>}
      {projects.map((pr) => {
        const wss = workstreamsOf(pr.id)
        const count = p.list('tasks').filter((t) => t.projectId === pr.id && t.status !== 'done' && match(t)).length
        if (filtering && count === 0) return null
        return (
          <section key={pr.id} className="mproj" style={{ borderLeftColor: pr.color }}>
            <header className="mproj__head">
              <button className="icon-btn" onClick={() => toggleCollapse(pr.id)} aria-label="Collapse">
                {collapsed[pr.id] ? '▸' : '▾'}
              </button>
              <span className="mproj__name" onClick={() => nav.go({ name: 'project', id: pr.id })}>
                {pr.icon} {pr.name}
              </span>
              <span className="dim small">{count} open</span>
              <button className="btn btn--sm btn--ghost" onClick={() => nav.quickAdd({ projectId: pr.id })}>
                + Task
              </button>
            </header>
            {!collapsed[pr.id] && (
              <div className="board board--master">
                {wss.map((w) => (
                  <WorkstreamColumn key={w.id} workstream={w} filter={match} showDone={showDone} selectedId={sel} />
                ))}
              </div>
            )}
          </section>
        )
      })}
      {sel && <span className="sr-only">Selected {p.get('tasks', sel)?.title}</span>}
    </div>
  )
}
