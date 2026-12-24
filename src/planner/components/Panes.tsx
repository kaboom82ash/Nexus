import { useCallback, useRef, useState } from 'react'
import { usePlanner, store } from '../store'
import { compareTasks, ensureWorkstream, workstreamsOf } from '../actions'
import { useNav } from '../ui'
import { wsColor } from './WsStyle'
import { WsRoutineRing } from './RoutineRings'
import { WsMailIcon } from './WsMail'
import { WsIcon } from './Emoji'

/**
 * Side panes that can be dragged wider or narrower and folded to a slim rail:
 * the left menu, the workstream panel and the task pane. Width and folded
 * state are remembered per pane on this device.
 */

export interface PaneState {
  width: number
  collapsed: boolean
  setWidth: (w: number) => void
  toggle: () => void
  reset: () => void
}

const KEY = (k: string) => `nexus.planner.pane.${k}`

export function usePane(key: string, def: number, min: number, max: number): PaneState {
  const [st, setSt] = useState<{ w: number; c: boolean }>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(KEY(key)) ?? 'null') as { w?: number; c?: boolean } | null
      if (v) return { w: Math.min(max, Math.max(min, Number(v.w) || def)), c: !!v.c }
    } catch {
      /* ignore */
    }
    return { w: def, c: false }
  })
  const save = (next: { w: number; c: boolean }) => {
    setSt(next)
    try {
      localStorage.setItem(KEY(key), JSON.stringify(next))
    } catch {
      /* ignore */
    }
  }
  return {
    width: st.w,
    collapsed: st.c,
    setWidth: (w) => save({ w: Math.round(Math.min(max, Math.max(min, w))), c: false }),
    toggle: () => save({ ...st, c: !st.c }),
    reset: () => save({ w: def, c: false }),
  }
}

/**
 * A drag handle on a pane's edge. `dir` is +1 when dragging right widens the
 * pane (a left-hand pane) and -1 when dragging left widens it (the task pane).
 * Arrow keys nudge it; double-click puts the default width back.
 */
export function Grip({
  pane,
  dir,
  label,
  style,
}: {
  pane: PaneState
  dir: 1 | -1
  label: string
  style: React.CSSProperties
}) {
  const start = useRef<{ x: number; w: number } | null>(null)
  const [drag, setDrag] = useState(false)
  const onMove = useCallback(
    (e: PointerEvent) => {
      if (!start.current) return
      pane.setWidth(start.current.w + dir * (e.clientX - start.current.x))
    },
    [pane, dir],
  )
  return (
    <div
      className={`pgrip ${drag ? 'is-drag' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={pane.width}
      tabIndex={0}
      title={`${label}: drag to resize, double-click to reset`}
      style={style}
      onPointerDown={(e) => {
        e.preventDefault()
        start.current = { x: e.clientX, w: pane.width }
        setDrag(true)
        const up = () => {
          start.current = null
          setDrag(false)
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', up)
          document.body.classList.remove('is-resizing')
        }
        document.body.classList.add('is-resizing')
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', up)
      }}
      onDoubleClick={() => pane.reset()}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') pane.setWidth(pane.width - 16 * dir)
        else if (e.key === 'ArrowRight') pane.setWidth(pane.width + 16 * dir)
        else return
        e.preventDefault()
      }}
    />
  )
}

/** The workstreams of the project in view, in a panel of their own. */
export function WsSidePanel({ projectId, pane }: { projectId: string; pane: PaneState }) {
  const p = usePlanner()
  const nav = useNav()
  const project = p.get('projects', projectId)
  const list = workstreamsOf(projectId)
  const [open, setOpen] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem('nexus.planner.wsPanelOpen') ?? '[]') as string[])
    } catch {
      return new Set()
    }
  })
  const [name, setName] = useState('')
  const flip = (id: string) => {
    const next = new Set(open)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setOpen(next)
    localStorage.setItem('nexus.planner.wsPanelOpen', JSON.stringify([...next]))
  }
  const current = nav.view.name === 'workstream' ? nav.view.id : null
  const tasks = p.list('tasks')

  if (pane.collapsed) {
    return (
      <aside className="wspane wspane--rail" aria-label="Workstreams">
        <button className="wspane__fold" onClick={pane.toggle} aria-label="Show the workstream panel" title="Show workstreams">
          »
        </button>
        {list.map((w) => (
          <button
            key={w.id}
            className={`wspane__dot ${current === w.id ? 'is-on' : ''} ${w.icon ? 'has-icon' : ''}`}
            style={w.icon ? { borderColor: wsColor(w, project?.color) } : { background: wsColor(w, project?.color) }}
            title={w.name}
            aria-label={`Open ${w.name}`}
            onClick={() => nav.go({ name: 'workstream', id: w.id })}
          >
            {w.icon ?? null}
          </button>
        ))}
      </aside>
    )
  }

  return (
    <aside className="wspane" aria-label="Workstreams">
      <div className="wspane__head">
        <span className="wspane__title">
          🧵 Workstreams
          {project && (
            <button className="wspane__proj" onClick={() => nav.go({ name: 'project', id: project.id })} title="Open the project">
              {project.name}
            </button>
          )}
        </span>
        <button className="wspane__fold" onClick={pane.toggle} aria-label="Fold the workstream panel" title="Fold">
          «
        </button>
      </div>
      <div className="wspane__list">
        {list.map((w) => {
          const all = tasks.filter((t) => t.workstreamId === w.id)
          const done = all.filter((t) => t.status === 'done').length
          const openTasks = all.filter((t) => t.status !== 'done').sort(compareTasks)
          const color = wsColor(w, project?.color)
          const isOpen = open.has(w.id)
          return (
            <div key={w.id} className={`wspane__ws ${current === w.id ? 'is-on' : ''}`} style={{ ['--wsc' as string]: color }}>
              <div className="wspane__row">
                <button className="wspane__chev" onClick={() => flip(w.id)} aria-expanded={isOpen} aria-label={isOpen ? `Hide tasks of ${w.name}` : `Show tasks of ${w.name}`}>
                  {isOpen ? '▾' : '▸'}
                </button>
                <button className="wspane__name" onClick={() => nav.go({ name: 'workstream', id: w.id })}>
                  <WsIcon ws={w} />
                  {w.name}
                </button>
                <WsRoutineRing wsId={w.id} color={color} size={18} />
                <WsMailIcon wsId={w.id} />
                <span className="wspane__count">{all.length ? `${done}/${all.length}` : ''}</span>
              </div>
              <div className="wspane__bar">
                <span style={{ width: all.length ? `${(done / all.length) * 100}%` : 0 }} />
              </div>
              {isOpen && (
                <div className="wspane__tasks">
                  {openTasks.slice(0, 8).map((t) => (
                    <button key={t.id} className={`wspane__task ${t.status === 'doing' ? 'is-doing' : ''}`} onClick={() => nav.openTask(t.id)}>
                      {t.status === 'doing' ? '▶ ' : '○ '}
                      {t.title}
                    </button>
                  ))}
                  {openTasks.length > 8 && (
                    <button className="wspane__more" onClick={() => nav.go({ name: 'workstream', id: w.id })}>
                      + {openTasks.length - 8} more
                    </button>
                  )}
                  {!openTasks.length && <span className="wspane__empty">Nothing open.</span>}
                  <button className="wspane__more" onClick={() => nav.quickAdd({ projectId, workstreamId: w.id })}>
                    ＋ Add a task
                  </button>
                </div>
              )}
            </div>
          )
        })}
        {!list.length && <p className="wspane__empty">No workstreams yet.</p>}
      </div>
      <form
        className="wspane__new"
        onSubmit={(e) => {
          e.preventDefault()
          const n = name.trim()
          if (!n) return
          const w = store.transact('Added workstream', () => ensureWorkstream(projectId, n))
          setName('')
          if (w) nav.go({ name: 'workstream', id: w.id })
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="＋ New workstream" aria-label="New workstream name" />
      </form>
    </aside>
  )
}
