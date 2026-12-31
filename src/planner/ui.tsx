import { createContext, useContext, useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import { store, usePlanner } from './store'
import type { Project } from './types'

// ---- navigation ------------------------------------------------------------
export type View =
  | { name: 'home' }
  | { name: 'today' }
  | { name: 'now' }
  | { name: 'week' }
  | { name: 'master' }
  | { name: 'calendar' }
  | { name: 'routines' }
  | { name: 'contacts' }
  | { name: 'settings' }
  | { name: 'timeline' }
  | { name: 'exchange' }
  | { name: 'notifications' }
  | { name: 'triage' }
  | { name: 'review' }
  | { name: 'assistant' }
  | { name: 'inbox' }
  | { name: 'bookmarks' }
  | { name: 'files' }
  | { name: 'meetings' }
  | { name: 'utilities' }
  | { name: 'digest' }
  | { name: 'aispend' }
  | { name: 'project'; id: string }
  | { name: 'workstream'; id: string }
  | { name: 'area'; id: string }

export interface Nav {
  view: View
  go: (v: View) => void
  openTask: (id: string | null) => void
  taskId: string | null
  quickAdd: (opts?: { projectId?: string; workstreamId?: string; text?: string }) => void
  toast: (msg: string) => void
}

export const NavContext = createContext<Nav | null>(null)
export function useNav(): Nav {
  const n = useContext(NavContext)
  if (!n) throw new Error('useNav outside PlannerApp')
  return n
}

// ---- small building blocks -----------------------------------------------------

/** Click-to-edit text. Enter saves, Escape cancels. */
export function InlineText({
  value,
  onSave,
  className = '',
  placeholder = 'Click to edit',
  multiline = false,
  title,
  editOn = 'click',
}: {
  value: string
  onSave: (v: string) => void
  className?: string
  placeholder?: string
  multiline?: boolean
  title?: string
  /** 'dblclick' lets a single click reach the parent (e.g. to open a task). */
  editOn?: 'click' | 'dblclick'
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    setEditing(false)
    if (draft.trim() !== value.trim()) onSave(draft.trim())
  }
  if (editing) {
    const common = {
      autoFocus: true,
      className: `inline-edit ${className}`,
      value: draft,
      onBlur: commit,
      onClick: (e: React.MouseEvent) => e.stopPropagation(),
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && (!multiline || e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          commit()
        }
        if (e.key === 'Escape') {
          setDraft(value)
          setEditing(false)
        }
        e.stopPropagation()
      },
    }
    return multiline ? (
      <textarea {...common} rows={4} onChange={(e) => setDraft(e.target.value)} />
    ) : (
      <input {...common} onChange={(e) => setDraft(e.target.value)} />
    )
  }
  return (
    <span
      className={`inline-text ${value ? '' : 'inline-text--empty'} ${className}`}
      title={title ?? (editOn === 'click' ? 'Click to edit' : 'Double-click to rename')}
      tabIndex={editOn === 'click' ? 0 : undefined}
      onClick={(e) => {
        if (editOn !== 'click') return
        e.stopPropagation()
        setEditing(true)
      }}
      onDoubleClick={(e) => {
        if (editOn !== 'dblclick') return
        e.stopPropagation()
        setEditing(true)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') setEditing(true)
      }}
    >
      {value || placeholder}
    </span>
  )
}

export function ProjectDot({ project, size = 10 }: { project?: Project; size?: number }) {
  return (
    <span
      className="pdot"
      style={{ background: project?.color ?? 'var(--text-faint)', width: size, height: size }}
    />
  )
}

export function Empty({ icon = '✨', title, children }: { icon?: string; title: string; children?: ReactNode }) {
  return (
    <div className="pl-empty">
      <div className="pl-empty__icon">{icon}</div>
      <div className="pl-empty__title">{title}</div>
      {children && <div className="pl-empty__body">{children}</div>}
    </div>
  )
}

export function Card({
  title,
  actions,
  children,
  className = '',
  id,
  sectionProps,
}: {
  title?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  id?: string
  /** Extra props for the card element, e.g. drop-target handlers. */
  sectionProps?: HTMLAttributes<HTMLElement>
}) {
  return (
    <section className={`pl-card ${className}`} id={id} {...sectionProps}>
      {(title || actions) && (
        <header className="pl-card__head">
          <h3 className="pl-card__title">{title}</h3>
          <div className="pl-card__actions">{actions}</div>
        </header>
      )}
      <div className="pl-card__body">{children}</div>
    </section>
  )
}

/** Small donut showing a fraction done, with the percentage inside. */
export function ProgressRing({ value, color, size = 40 }: { value: number; color?: string; size?: number }) {
  const r = size / 2 - 4
  const c = 2 * Math.PI * r
  const v = Math.max(0, Math.min(1, value))
  return (
    <svg className="pring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${Math.round(v * 100)}% done`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--bg-elev-2)" strokeWidth="5" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color ?? 'var(--accent)'}
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={`${c * v} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" fontSize={size * 0.27} fill="currentColor">
        {Math.round(v * 100)}%
      </text>
    </svg>
  )
}

export function ProgressBar({ value, color }: { value: number; color?: string }) {
  return (
    <div className="pl-progress">
      <div
        className="pl-progress__fill"
        style={{ width: `${Math.max(0, Math.min(100, value * 100))}%`, background: color }}
      />
    </div>
  )
}

/** Undo toast: shows the last action for 10 seconds with an Undo button. */
export function UndoToast({ message, onClose }: { message: string | null; onClose: () => void }) {
  const p = usePlanner()
  const last = p.lastAction
  const [, force] = useState(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Keep the latest callback without restarting the timer on every render.
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      store.lastAction = null
      closeRef.current()
      force((n) => n + 1)
    }, message ? 5_000 : 10_000)
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [last?.at, message])
  const text = message ?? (last && Date.now() - last.at < 10_000 ? last.label : null)
  if (!text) return null
  return (
    <div className="pl-toast" role="status">
      <span>{text}</span>
      {!message && p.canUndo() && (
        <button
          className="btn btn--sm"
          onClick={() => {
            store.undo()
            onClose()
          }}
        >
          Undo
        </button>
      )}
      <button
        className="pl-toast__x"
        aria-label="Dismiss"
        onClick={() => {
          store.lastAction = null
          onClose()
          force((n) => n + 1)
        }}
      >
        ✕
      </button>
    </div>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="pl-seg">
      {options.map((o) => (
        <button
          key={o.value}
          className={`pl-seg__btn ${o.value === value ? 'is-on' : ''}`}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): {
  data: T | null
  error: unknown
  loading: boolean
  reload: () => void
} {
  const [state, setState] = useState<{ data: T | null; error: unknown; loading: boolean }>({
    data: null,
    error: null,
    loading: true,
  })
  const [n, setN] = useState(0)
  useEffect(() => {
    let alive = true
    setState((s) => ({ ...s, loading: true, error: null }))
    fn().then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (error) => alive && setState({ data: null, error, loading: false }),
    )
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n])
  return { ...state, reload: () => setN((x) => x + 1) }
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** A colour picker that shows its colour as a swatch (the native input sits invisibly on top). */
export function ColorSwatch({ value, onChange, label, className = '' }: { value: string; onChange: (v: string) => void; label: string; className?: string }) {
  return (
    <label className={`cswatch ${className}`} style={{ background: value }} title={label} onClick={(e) => e.stopPropagation()}>
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} />
    </label>
  )
}
