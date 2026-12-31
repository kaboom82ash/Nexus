import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePlanner } from '../store'
import { useNav } from '../ui'
import { formatTime } from '../dates'
import { slotName } from './SlotDialog'
import type { RoutineItem, RoutineSession, ScheduledBlock, Task } from '../types'

/**
 * Hover cards on the calendar: point at a work session, a work block or a
 * routine's session plan to see its project, workstreams and tasks, with links.
 * The card stays open while the pointer is on it, so its links can be clicked.
 */
export function useHoverCard() {
  const [card, setCard] = useState<{ rect: DOMRect; node: () => ReactNode } | null>(null)
  const openT = useRef<number>()
  const closeT = useRef<number>()
  const clear = () => {
    window.clearTimeout(openT.current)
    window.clearTimeout(closeT.current)
  }
  const hide = useCallback(() => {
    clear()
    closeT.current = window.setTimeout(() => setCard(null), 180)
  }, [])
  const now = useCallback(() => {
    clear()
    setCard(null)
  }, [])
  useEffect(() => clear, [])
  /** Props for an element that shows a card on hover (or keyboard focus). */
  const bind = (node: () => ReactNode, disabled = false) => ({
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      if (disabled || e.buttons) return
      clear()
      const el = e.currentTarget
      openT.current = window.setTimeout(() => setCard({ rect: el.getBoundingClientRect(), node }), card ? 60 : 280)
    },
    onMouseLeave: hide,
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      if (disabled || e.target !== e.currentTarget) return
      clear()
      setCard({ rect: e.currentTarget.getBoundingClientRect(), node })
    },
    onBlur: hide,
    onPointerDownCapture: now,
  })
  const el = card
    ? createPortal(
        <CardBox rect={card.rect} onEnter={clear} onLeave={hide} onEscape={now}>
          {card.node()}
        </CardBox>,
        document.body,
      )
    : null
  return { bind, card: el, hide: now }
}

function CardBox({ rect, children, onEnter, onLeave, onEscape }: { rect: DOMRect; children: ReactNode; onEnter: () => void; onLeave: () => void; onEscape: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const gap = 8
    const vw = window.innerWidth
    const vh = window.innerHeight
    let left = rect.right + gap
    if (left + w > vw - 8) left = rect.left - gap - w
    if (left < 8) left = Math.min(Math.max(8, rect.left), vw - w - 8)
    const top = Math.min(Math.max(8, rect.top), vh - h - 8)
    setPos({ left, top })
  }, [rect])
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onEscape()
    window.addEventListener('keydown', k)
    window.addEventListener('scroll', onEscape, true)
    return () => {
      window.removeEventListener('keydown', k)
      window.removeEventListener('scroll', onEscape, true)
    }
  }, [onEscape])
  return (
    <div
      ref={ref}
      className="calhover"
      role="dialog"
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  )
}

const hours = (ms: number) => {
  const h = ms / 3_600_000
  return `${Math.round(h * 10) / 10}h`
}
const STATUS_ICON: Record<Task['status'], string> = { todo: '○', doing: '◐', waiting: '⏸', done: '✓' }

function TaskList({ blocks, title }: { blocks: ScheduledBlock[]; title: string }) {
  const p = usePlanner()
  const nav = useNav()
  // One row per task, with the time it has in this span.
  const byTask = new Map<string, { t: Task | undefined; ms: number; first: number }>()
  for (const b of blocks) {
    const cur = byTask.get(b.taskId) ?? { t: p.get('tasks', b.taskId), ms: 0, first: +new Date(b.start) }
    cur.ms += +new Date(b.end) - +new Date(b.start)
    cur.first = Math.min(cur.first, +new Date(b.start))
    byTask.set(b.taskId, cur)
  }
  const rows = [...byTask.entries()].sort((a, b) => a[1].first - b[1].first)
  if (!rows.length) return <p className="calhover__empty small dim">No tasks booked here yet. Plan the week to fill it.</p>
  return (
    <div className="calhover__sec">
      <span className="calhover__label">
        {title} · {rows.length}
      </span>
      <ul className="calhover__tasks">
        {rows.slice(0, 8).map(([id, { t, ms, first }]) => (
          <li key={id} className={t?.status === 'done' ? 'is-done' : ''}>
            <button className="calhover__task" onClick={() => t && nav.openTask(t.id)} disabled={!t}>
              <span className="calhover__st" aria-label={t?.status ?? 'deleted'}>
                {t ? STATUS_ICON[t.status] : '·'}
              </span>
              <span className="calhover__tt">{t?.title ?? '(deleted task)'}</span>
              <span className="calhover__meta">
                {formatTime(new Date(first))} · {hours(ms)}
                {t?.dueDate ? ` · due ${new Date(`${t.dueDate}T00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {rows.length > 8 && <span className="small dim">and {rows.length - 8} more</span>}
    </div>
  )
}

function ProjectLine({ projectId }: { projectId: string | null | undefined }) {
  const p = usePlanner()
  const nav = useNav()
  const pr = projectId ? p.get('projects', projectId) : undefined
  if (!pr) return null
  const area = pr.areaId ? p.get('areas', pr.areaId) : undefined
  return (
    <div className="calhover__sec">
      <span className="calhover__label">Project</span>
      <button className="calhover__link" onClick={() => nav.go({ name: 'project', id: pr.id })} style={{ ['--pc' as string]: pr.color }}>
        <i className="calhover__dot" />
        {pr.icon ? `${pr.icon} ` : ''}
        {pr.name}
        {area ? <span className="small dim"> · {area.name}</span> : null}
        <span className="calhover__go">→</span>
      </button>
      {pr.goal ? <span className="small dim calhover__goal">{pr.goal}</span> : null}
    </div>
  )
}

function WorkstreamLinks({ ids, label = 'Workstreams' }: { ids: string[]; label?: string }) {
  const p = usePlanner()
  const nav = useNav()
  const list = ids.map((id) => p.get('workstreams', id)).filter((w): w is NonNullable<typeof w> => !!w)
  if (!list.length) return null
  return (
    <div className="calhover__sec">
      <span className="calhover__label">{label}</span>
      <div className="calhover__chips">
        {list.slice(0, 8).map((w) => {
          const open = p.list('tasks').filter((t) => t.workstreamId === w.id && t.status !== 'done').length
          return (
            <button key={w.id} className="calhover__chip" onClick={() => nav.go({ name: 'workstream', id: w.id })} style={w.color ? { ['--wc' as string]: w.color } : undefined}>
              {w.icon ? `${w.icon} ` : ''}
              {w.name}
              <span className="dim"> · {open} open</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** A project (or workstream) work session: when, the project, its workstreams, and the tasks booked in it. */
export function SessionCard({ session, start, end, blocks }: { session: RoutineSession; start: number; end: number; blocks: ScheduledBlock[] }) {
  const p = usePlanner()
  const inside = blocks.filter((b) => +new Date(b.start) < end && +new Date(b.end) > start)
  const booked = inside.reduce((a, b) => a + Math.min(+new Date(b.end), end) - Math.max(+new Date(b.start), start), 0)
  const wsIds = session.workstreamId
    ? [session.workstreamId]
    : [...new Set(inside.map((b) => p.get('tasks', b.taskId)?.workstreamId).filter((x): x is string => !!x))]
  const projectWs = !session.workstreamId && !wsIds.length && session.projectId
    ? p.list('workstreams').filter((w) => w.projectId === session.projectId).sort((a, b) => a.sortOrder - b.sortOrder).map((w) => w.id)
    : []
  return (
    <>
      <div className="calhover__head">
        <b>{slotName(session)}</b>
        <span className="small dim">
          {session.projectId ? (session.workstreamId ? 'Workstream time slot' : 'Project work session') : 'Protected personal time'} · {formatTime(new Date(start))}–{formatTime(new Date(end))} · {hours(end - start)}
        </span>
      </div>
      {session.projectId && (
        <div className="calhover__bar" title={`${hours(booked)} booked of ${hours(end - start)}`}>
          <span style={{ width: `${Math.min(100, (booked / (end - start)) * 100)}%` }} />
          <em className="small">
            {hours(booked)} booked of {hours(end - start)}
          </em>
        </div>
      )}
      <ProjectLine projectId={session.projectId} />
      {wsIds.length > 0 && <WorkstreamLinks ids={wsIds} label={session.workstreamId ? 'Workstream' : 'Workstreams in this session'} />}
      {projectWs.length > 0 && <WorkstreamLinks ids={projectWs} label="Workstreams in this project" />}
      {session.projectId && <TaskList blocks={inside} title="Tasks booked in this session" />}
      <span className="calhover__hint small dim">Click the session to change its time or days.</span>
    </>
  )
}

/** A work block: its task, the task's workstream and project, and the rest of that session. */
export function BlockCard({ block, blocks, session }: { block: ScheduledBlock; blocks: ScheduledBlock[]; session: { session: RoutineSession; start: number; end: number } | null }) {
  const p = usePlanner()
  const nav = useNav()
  const t = p.get('tasks', block.taskId)
  const start = +new Date(block.start)
  const end = +new Date(block.end)
  const confirmed = !!block.gcalEventId && block.gcalStart === block.start && block.gcalEnd === block.end
  const others = session ? blocks.filter((b) => b.id !== block.id && +new Date(b.start) < session.end && +new Date(b.end) > session.start) : []
  return (
    <>
      <div className="calhover__head">
        <button className="calhover__link calhover__title" onClick={() => t && nav.openTask(t.id)} disabled={!t}>
          {t?.title ?? '(deleted task)'}
          <span className="calhover__go">→</span>
        </button>
        <span className="small dim">
          {formatTime(new Date(start))}–{formatTime(new Date(end))} · {hours(end - start)}
          {t ? ` · ${t.status === 'done' ? 'done' : t.status === 'doing' ? 'in progress' : t.status === 'waiting' ? 'waiting' : 'to do'}` : ''}
          {t?.estimateHours ? ` · ${t.estimateHours}h estimate` : ''}
          {t?.dueDate ? ` · due ${new Date(`${t.dueDate}T00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}
        </span>
        <span className="small dim">
          {confirmed ? '✅ On Google Calendar' : block.gcalEventId ? '🔄 Moved since it was copied to Google' : 'Planned, not on Google Calendar yet'}
          {block.pinned ? ' · 📌 pinned' : ''}
          {session ? ` · in ${slotName(session.session)}` : ' · outside project sessions'}
        </span>
      </div>
      <ProjectLine projectId={t?.projectId} />
      {t?.workstreamId && <WorkstreamLinks ids={[t.workstreamId]} label="Workstream" />}
      {session && others.length > 0 && <TaskList blocks={others} title="Also in this session" />}
      <span className="calhover__hint small dim">Click to open the task, drag to move.</span>
    </>
  )
}

/** A routine's booked work session. */
export function RoutineCard({ item, start, end }: { item: RoutineItem; start: number; end: number }) {
  const p = usePlanner()
  const task = item.taskId ? p.get('tasks', item.taskId) : undefined
  const steps = item.steps ?? []
  return (
    <>
      <div className="calhover__head">
        <b>🧱 {item.title}</b>
        <span className="small dim">
          Routine work session · {item.cadence} · {formatTime(new Date(start))}–{formatTime(new Date(end))} · {hours(end - start)}
        </span>
      </div>
      <ProjectLine projectId={item.projectId} />
      {item.workstreamId && <WorkstreamLinks ids={[item.workstreamId]} label="Workstream" />}
      {(steps.length > 0 || task) && (
        <div className="calhover__sec">
          <span className="calhover__label">What it covers</span>
          {task && <span className="small">Task: {task.title}</span>}
          {steps.length > 0 && (
            <span className="small">
              {steps.length} step{steps.length === 1 ? '' : 's'}
              {steps.some((s) => s.auto) ? ` · ${steps.filter((s) => s.auto).length} automated` : ''}
            </span>
          )}
        </div>
      )}
      <span className="calhover__hint small dim">Click to open the routine.</span>
    </>
  )
}
