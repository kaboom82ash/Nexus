import { useState } from 'react'
import { createPortal } from 'react-dom'
import { store, usePlanner } from '../store'
import { formatHours } from '../dates'
import { useNav } from '../ui'
import { Modal } from '../../components/Modal'
import { fileIcon } from '../files'
import { workLogEntries } from './WorkLog'
import { OutputPreview, hasOutputFile } from './TaskOutput'
import { openLinkedLocal } from './TaskPanel'
import type { TaskOutput } from '../types'

/**
 * A workstream's recent history as a timeline: work logged, tasks started and
 * finished, routines done, and the deliverables made (task outputs and routine
 * output documents), each with a quick preview. Previews are read on the spot.
 */

export type EventKind = 'work' | 'start' | 'pause' | 'done' | 'created' | 'routine' | 'deliverable' | 'link' | 'planned' | 'other'
export interface WsEvent {
  id: string
  at: string
  kind: EventKind
  text: string
  hours?: number | null
  taskId?: string | null
}
export interface Deliverable {
  id: string
  at: string
  name: string
  output: TaskOutput
  taskId?: string | null
  from: string
}

const KIND_ICON: Record<EventKind, string> = { work: '📝', start: '▶', pause: '⏸', done: '✅', created: '➕', routine: '🔁', deliverable: '📦', link: '🔗', planned: '🗓', other: '•' }
const KIND_COLOR: Record<EventKind, string> = { work: '#f59e0b', start: '#3b82f6', pause: '#64748b', done: '#22c55e', created: '#a855f7', routine: '#14b8a6', deliverable: '#ec4899', link: '#06b6d4', planned: '#64748b', other: '#94a3b8' }
type Filter = 'all' | 'work' | 'tasks' | 'routines' | 'deliverables'
const FILTERS: [Filter, string][] = [
  ['all', 'All'],
  ['work', '📝 Work'],
  ['tasks', '✅ Tasks'],
  ['routines', '🔁 Routines'],
  ['deliverables', '📦 Deliverables'],
]
const inFilter = (f: Filter, k: EventKind) =>
  f === 'all' || (f === 'work' && (k === 'work' || k === 'planned')) || (f === 'tasks' && (k === 'start' || k === 'pause' || k === 'done' || k === 'created' || k === 'link')) || (f === 'routines' && k === 'routine') || (f === 'deliverables' && k === 'deliverable')

function classify(text: string): EventKind {
  if (/^Started /.test(text)) return 'start'
  if (/^Paused /.test(text)) return 'pause'
  if (/^Completed /.test(text)) return 'done'
  if (/^Created /.test(text)) return 'created'
  if (/^Linked /.test(text)) return 'link'
  return 'other'
}

/** Output files made on this workstream: done tasks' outputs and its routines' output documents. Newest first. */
export function wsDeliverables(wsId: string): Deliverable[] {
  const out: Deliverable[] = []
  for (const t of store.list('tasks')) {
    if (t.workstreamId !== wsId || t.status !== 'done' || !hasOutputFile(t.output)) continue
    out.push({ id: `t:${t.id}`, at: t.completedAt ?? t.updatedAt, name: t.output!.name || t.output!.url || t.title, output: t.output!, taskId: t.id, from: t.title })
  }
  const routines = new Map(store.list('routineItems').filter((r) => r.workstreamId === wsId).map((r) => [r.id, r]))
  for (const c of store.list('routineChecks')) {
    const r = routines.get(c.itemId)
    if (!r || (!c.outputUrl && !c.outputName) || c.outputTaskId) continue
    out.push({ id: `c:${c.id}`, at: c.completedAt ?? c.updatedAt, name: c.outputName || c.outputUrl || r.title, output: { name: c.outputName ?? null, url: c.outputUrl ?? null }, from: `${r.title} · ${c.period}` })
  }
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

/** Everything that happened on the workstream in the last `days` days, newest first. */
export function wsTimelineEvents(wsId: string, days = 30): WsEvent[] {
  const since = new Date(Date.now() - days * 86_400_000).toISOString()
  const ev: WsEvent[] = []
  for (const e of workLogEntries(wsId)) {
    if (e.at < since) continue
    ev.push({ id: e.id, at: e.at, kind: e.logged ? 'work' : e.planned ? 'planned' : classify(e.text), text: e.text, hours: e.hours, taskId: e.taskId })
  }
  const routines = new Map(store.list('routineItems').filter((r) => r.workstreamId === wsId).map((r) => [r.id, r]))
  for (const c of store.list('routineChecks')) {
    const r = routines.get(c.itemId)
    if (!r || (c.status && c.status !== 'done')) continue
    const at = c.completedAt ?? c.updatedAt
    if (at < since) continue
    ev.push({ id: `rc:${c.id}`, at, kind: 'routine', text: `Routine done: ${r.title} (${c.period})`, hours: c.hours })
  }
  for (const d of wsDeliverables(wsId)) {
    if (d.at < since) continue
    ev.push({ id: `d:${d.id}`, at: d.at, kind: 'deliverable', text: `Deliverable: ${d.name}`, taskId: d.taskId })
  }
  return ev.sort((a, b) => b.at.localeCompare(a.at))
}

function dayLabel(iso: string): string {
  const d = new Date(iso)
  const today = new Date()
  const y = new Date(Date.now() - 86_400_000)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === y.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
}

function openDeliverable(d: Deliverable) {
  const o = d.output
  if (o.url) return void window.open(o.url, '_blank', 'noopener')
  if (o.ref && (o.sourceId || o.ref.startsWith('f:')))
    return openLinkedLocal({ id: d.id, updatedAt: d.at, taskId: d.taskId ?? null, projectId: null, kind: 'file', source: 'local', externalId: o.ref, title: o.name ?? '', url: '', meta: { sourceId: o.sourceId, mimeType: o.mime }, pinned: false })
}

function DeliverablePreview({ d }: { d: Deliverable }) {
  const p = usePlanner()
  const nav = useNav()
  const src = d.output.sourceId ? p.get('fileSources', d.output.sourceId) : undefined
  const [err, setErr] = useState<string | null>(null)
  return (
    <div className="wstl__preview">
      <div className="pinned__ptitle">
        <span>
          {fileIcon(d.name, false)} <b>{d.name}</b> <span className="dim small">· {d.from}</span>
        </span>
        <span className="row">
          {d.taskId && (
            <button className="btn btn--sm btn--ghost" onClick={() => nav.openTask(d.taskId!)}>
              Task
            </button>
          )}
          <button className="btn btn--sm" onClick={() => Promise.resolve(openDeliverable(d)).catch((e) => setErr(String((e as Error)?.message ?? e)))}>
            Open ↗
          </button>
        </span>
      </div>
      {err && <p className="widget__error">{err}</p>}
      <OutputPreview key={d.id} output={d.output} src={src} />
    </div>
  )
}

/** Deliverable cards; clicking one previews it (beside, or in a pop-up when compact). */
function DeliverableStrip({ list, sel, onSel }: { list: Deliverable[]; sel: string | null; onSel: (id: string) => void }) {
  return (
    <div className="wstl__dels">
      {list.map((d) => (
        <button key={d.id} className={`wstl__del ${sel === d.id ? 'is-on' : ''}`} onClick={() => onSel(d.id)} title={`${d.name}\n${d.from}`}>
          <span className="wstl__delicon">{fileIcon(d.name, false)}</span>
          <span className="wstl__delname">{d.name}</span>
          <span className="wstl__delsub dim">{new Date(d.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
        </button>
      ))}
    </div>
  )
}

/** Day-grouped list of events with a line down the side. */
function EventList({ events, onDeliverable }: { events: WsEvent[]; onDeliverable?: (taskOrId: string) => void }) {
  const nav = useNav()
  let day = ''
  return (
    <ol className="wstl__line">
      {events.map((e) => {
        const label = dayLabel(e.at)
        const head = label !== day ? ((day = label), label) : null
        return (
          <li key={e.id} className={`wstl__ev wstl__ev--${e.kind}`} style={{ ['--ec' as string]: KIND_COLOR[e.kind] }}>
            {head && <div className="wstl__day">{head}</div>}
            <div className="wstl__row">
              <span className="wstl__dot" aria-hidden>
                {KIND_ICON[e.kind]}
              </span>
              <span className="wstl__text">
                {e.text}
                {e.hours ? <span className="dim"> · {formatHours(e.hours)}</span> : null}
              </span>
              <span className="wstl__time dim small">{new Date(e.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
              {e.kind === 'deliverable' && onDeliverable && (
                <button className="icon-btn" title="Preview the deliverable" aria-label="Preview the deliverable" onClick={() => onDeliverable(e.id.slice(2))}>
                  👁
                </button>
              )}
              {e.taskId && store.get('tasks', e.taskId) && (
                <button className="icon-btn" title="Open the task" aria-label="Open the task" onClick={() => nav.openTask(e.taskId!)}>
                  ↗
                </button>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

/**
 * The last 30 days of a workstream, for the bottom of its column on the project
 * dashboard: a day-by-day activity strip, totals, and the events newest first.
 */
export function WsHistory({ wsId, days = 30 }: { wsId: string; days?: number }) {
  usePlanner()
  const nav = useNav()
  const key = `nexus.planner.wsHistory.${wsId}`
  const [open, setOpenState] = useState(() => localStorage.getItem(key) !== '0')
  const setOpen = (v: boolean) => {
    setOpenState(v)
    try {
      localStorage.setItem(key, v ? '1' : '0')
    } catch {
      /* storage full or blocked: keep it for this visit only */
    }
  }
  const [all, setAll] = useState(false)
  const [sel, setSel] = useState<string | null>(null)
  const events = wsTimelineEvents(wsId, days)
  const hours = events.filter((e) => e.kind === 'work' || e.kind === 'routine').reduce((s, e) => s + (e.hours ?? 0), 0)
  const done = events.filter((e) => e.kind === 'done').length
  const dels = wsDeliverables(wsId)
  const cur = sel ? dels.find((d) => d.id === sel) : undefined

  // One bar per day, oldest on the left.
  const perDay = new Map<string, { n: number; h: number; done: number }>()
  for (const e of events) {
    const k = dayKey(new Date(e.at))
    const v = perDay.get(k) ?? { n: 0, h: 0, done: 0 }
    v.n++
    v.h += e.kind === 'work' || e.kind === 'routine' ? e.hours ?? 0 : 0
    if (e.kind === 'done' || e.kind === 'deliverable') v.done++
    perDay.set(k, v)
  }
  const bars = Array.from({ length: days }, (_, i) => {
    const d = new Date(Date.now() - (days - 1 - i) * 86_400_000)
    return { d, ...(perDay.get(dayKey(d)) ?? { n: 0, h: 0, done: 0 }) }
  })
  const max = Math.max(1, ...bars.map((b) => b.n))
  const activeDays = bars.filter((b) => b.n > 0).length
  const shown = all ? events : events.slice(0, 6)

  return (
    <div className={`wshist ${open ? 'is-open' : ''}`} onClick={(e) => e.stopPropagation()}>
      <button className="wshist__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="wshist__chev" aria-hidden>
          {open ? '▾' : '▸'}
        </span>
        <span className="wshist__title">🕘 History · last {days} days</span>
        <span className="wshist__sum dim small">
          {events.length} {events.length === 1 ? 'event' : 'events'}
          {hours > 0 && ` · ${formatHours(hours)}`}
          {done > 0 && ` · ✅ ${done}`}
        </span>
      </button>
      <div className="wshist__strip" role="img" aria-label={`Active on ${activeDays} of the last ${days} days`}>
        {bars.map((b) => (
          <span
            key={b.d.toISOString()}
            className={`wshist__bar ${b.n ? 'is-on' : ''} ${b.done ? 'is-done' : ''}`}
            style={{ height: b.n ? `${25 + (75 * b.n) / max}%` : undefined }}
            title={`${b.d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}: ${b.n ? `${b.n} ${b.n === 1 ? 'event' : 'events'}${b.h ? ` · ${formatHours(b.h)}` : ''}` : 'nothing'}`}
          />
        ))}
      </div>
      {open && (
        <div className="wshist__body wstl wstl--compact">
          {events.length ? (
            <>
              <EventList events={shown} onDeliverable={setSel} />
              <div className="wshist__foot small">
                {events.length > 6 && (
                  <button className="linkbtn small" onClick={() => setAll(!all)}>
                    {all ? 'Show less' : `Show all ${events.length}`}
                  </button>
                )}
                <button className="linkbtn small" onClick={() => nav.go({ name: 'workstream', id: wsId })}>
                  Full timeline ›
                </button>
              </div>
            </>
          ) : (
            <p className="small dim">Nothing logged in the last {days} days.</p>
          )}
        </div>
      )}
      {cur &&
        createPortal(
          <Modal onClose={() => setSel(null)}>
            <DeliverablePreview d={cur} />
          </Modal>,
          document.body,
        )}
    </div>
  )
}

export function WsTimeline({ wsId, compact = false }: { wsId: string; compact?: boolean }) {
  usePlanner()
  const [days, setDays] = useState(compact ? 14 : 30)
  const [filter, setFilter] = useState<Filter>('all')
  const [sel, setSel] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const dels = wsDeliverables(wsId)
  const events = wsTimelineEvents(wsId, days).filter((e) => inFilter(filter, e.kind))
  const week = wsTimelineEvents(wsId, 7)
  const stat = {
    done: week.filter((e) => e.kind === 'done').length,
    started: week.filter((e) => e.kind === 'start').length,
    hours: week.filter((e) => e.kind === 'work' || e.kind === 'routine').reduce((s, e) => s + (e.hours ?? 0), 0),
    dels: week.filter((e) => e.kind === 'deliverable').length,
  }
  const limit = compact ? 5 : all ? events.length : 25
  const shown = events.slice(0, limit)
  const cur = dels.find((d) => d.id === sel) ?? (compact ? undefined : dels[0])

  const list = <EventList events={shown} />

  if (compact) {
    return (
      <div className="wstl wstl--compact" onClick={(e) => e.stopPropagation()}>
        {dels.length > 0 && <DeliverableStrip list={dels.slice(0, 6)} sel={sel} onSel={setSel} />}
        {shown.length ? list : <p className="small dim">Nothing in the last two weeks.</p>}
        {cur &&
          createPortal(
            <Modal onClose={() => setSel(null)}>
              <DeliverablePreview d={cur} />
            </Modal>,
            document.body,
          )}
      </div>
    )
  }

  return (
    <div className="wstl">
      <div className="wstl__stats">
        <span className="wstl__stat" style={{ ['--ec' as string]: KIND_COLOR.done }}>
          <b>{stat.done}</b> done
        </span>
        <span className="wstl__stat" style={{ ['--ec' as string]: KIND_COLOR.start }}>
          <b>{stat.started}</b> started
        </span>
        <span className="wstl__stat" style={{ ['--ec' as string]: KIND_COLOR.work }}>
          <b>{formatHours(stat.hours)}</b> logged
        </span>
        <span className="wstl__stat" style={{ ['--ec' as string]: KIND_COLOR.deliverable }}>
          <b>{stat.dels}</b> deliverables
        </span>
        <span className="dim small">in the last 7 days</span>
      </div>
      <div className="wstl__grid">
        <div className="wstl__col">
          <div className="row wrap wstl__tools">
            <div className="pl-seg pl-seg--sm" role="group" aria-label="Show">
              {FILTERS.map(([k, label]) => (
                <button key={k} className={`pl-seg__btn ${filter === k ? 'is-on' : ''}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                  {label}
                </button>
              ))}
            </div>
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="How far back">
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
              <option value={365}>Last year</option>
            </select>
          </div>
          {shown.length ? list : <p className="small dim">Nothing in this period yet. Start a task, log work or finish a routine and it shows here.</p>}
          {events.length > limit && (
            <button className="btn btn--sm btn--ghost" onClick={() => setAll(true)}>
              Show {events.length - limit} more
            </button>
          )}
        </div>
        <div className="wstl__col">
          <div className="panel-sub">📦 Deliverables made {dels.length > 0 && <span className="dim">{dels.length}</span>}</div>
          {dels.length === 0 ? (
            <p className="small dim">None yet. Give a task an output file (📤 in the task panel) and finish it, or save a routine’s output document.</p>
          ) : (
            <>
              <DeliverableStrip list={dels} sel={cur?.id ?? null} onSel={setSel} />
              {cur && <DeliverablePreview d={cur} />}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
