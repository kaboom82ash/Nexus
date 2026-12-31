import { useState } from 'react'
import { store, usePlanner } from '../store'
import { agoText } from '../freshness'
import { periodKeyLabel } from '../routines'
import { setNowPick } from '../nowPick'
import { Card, ProjectDot, useNav } from '../ui'
import { AutoBadge } from './AutoBadge'
import { RoutineDialog } from './RoutineDialog'

type Entry =
  | { kind: 'task'; id: string; at: string }
  | { kind: 'ws'; id: string; at: string }
  | { kind: 'routine'; id: string; period: string; at: string }

const ICON = { task: '✅', ws: '🧩', routine: '🔁' }
const KIND = { task: 'Task', ws: 'Workstream', routine: 'Routine' }

/** What was worked on lately: tasks, the workstreams they belong to, and routines. */
export function recentWork(limit = 10): Entry[] {
  const out: Entry[] = []
  const wsAt = new Map<string, string>()
  for (const t of store.list('tasks')) {
    if (!t.lastWorkedAt) continue
    out.push({ kind: 'task', id: t.id, at: t.lastWorkedAt })
    if (t.workstreamId && (!wsAt.has(t.workstreamId) || wsAt.get(t.workstreamId)! < t.lastWorkedAt)) wsAt.set(t.workstreamId, t.lastWorkedAt)
  }
  for (const [id, at] of wsAt) out.push({ kind: 'ws', id, at })
  const byRoutine = new Map<string, Entry>()
  for (const c of store.list('routineChecks')) {
    const times = [c.completedAt, c.startedAt, ...(c.workLog ?? []).flatMap((w) => [w.start, w.end])].filter((x): x is string => !!x)
    if (!times.length) continue
    const at = times.sort().at(-1)!
    const prev = byRoutine.get(c.itemId)
    if (!prev || prev.at < at) byRoutine.set(c.itemId, { kind: 'routine', id: c.itemId, period: c.period, at })
  }
  out.push(...byRoutine.values())
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit)
}

export function RecentWorkCard() {
  const p = usePlanner()
  const nav = useNav()
  const [kind, setKind] = useState<'all' | Entry['kind']>('all')
  const [open, setOpen] = useState<string | null>(null)
  const all = recentWork(30)
  const list = (kind === 'all' ? all : all.filter((e) => e.kind === kind)).slice(0, 10)
  return (
    <Card title="Recently worked on">
      <div className="pl-seg pl-seg--sm recent__seg" role="group" aria-label="Show">
        {(['all', 'task', 'ws', 'routine'] as const).map((k) => (
          <button key={k} className={`pl-seg__btn ${kind === k ? 'is-on' : ''}`} onClick={() => setKind(k)}>
            {k === 'all' ? 'All' : `${ICON[k]} ${KIND[k]}s`}
          </button>
        ))}
      </div>
      {list.length === 0 && <p className="settings__hint">Start a task’s timer or a routine and it shows here.</p>}
      <ul className="recent">
        {list.map((e) => {
          if (e.kind === 'task') {
            const t = p.get('tasks', e.id)
            if (!t) return null
            const pr = p.get('projects', t.projectId)
            const ws = t.workstreamId ? p.get('workstreams', t.workstreamId) : undefined
            return (
              <li key={`t${e.id}`} className="recent__row" onClick={() => nav.openTask(t.id)} role="button" tabIndex={0} onKeyDown={(k) => k.key === 'Enter' && nav.openTask(t.id)}>
                <span className="recent__icon" title={KIND.task}>{ICON.task}</span>
                <ProjectDot project={pr} />
                <span className="recent__body">
                  <span className="recent__title">{t.title}</span>
                  <span className="recent__meta small dim">{ws?.name ?? pr?.name ?? ''} · {agoText(e.at)}</span>
                </span>
              </li>
            )
          }
          if (e.kind === 'ws') {
            const w = p.get('workstreams', e.id)
            if (!w) return null
            const pr = p.get('projects', w.projectId)
            return (
              <li key={`w${e.id}`} className="recent__row" onClick={() => nav.go({ name: 'workstream', id: w.id })} role="button" tabIndex={0} onKeyDown={(k) => k.key === 'Enter' && nav.go({ name: 'workstream', id: w.id })}>
                <span className="recent__icon" title={KIND.ws}>{ICON.ws}</span>
                <ProjectDot project={pr} />
                <span className="recent__body">
                  <span className="recent__title">{w.name}</span>
                  <span className="recent__meta small dim">{pr?.name ?? ''} · {agoText(e.at)}</span>
                </span>
              </li>
            )
          }
          const r = p.get('routineItems', e.id)
          if (!r) return null
          const pr = r.projectId ? p.get('projects', r.projectId) : undefined
          return (
            <li key={`r${e.id}`} className="recent__row" onClick={() => setOpen(r.id)} role="button" tabIndex={0} onKeyDown={(k) => k.key === 'Enter' && setOpen(r.id)}>
              <span className="recent__icon" title={KIND.routine}>{ICON.routine}</span>
              {pr ? <ProjectDot project={pr} /> : <span className="recent__nodot" />}
              <span className="recent__body">
                  <span className="recent__title">{r.title}</span>
                  <span className="recent__meta small dim">
                    <AutoBadge item={r} /> {periodKeyLabel(e.period)} · {agoText(e.at)}</span>
                </span>
              <button
                className="btn btn--sm btn--ghost recent__now"
                title="Work on it in the Now page"
                onClick={(ev) => {
                  ev.stopPropagation()
                  setNowPick(`r:${r.id}:${e.period}`)
                  nav.go({ name: 'now' })
                }}
              >
                ▶
              </button>
            </li>
          )
        })}
      </ul>
      {open && <RoutineDialog itemId={open} onClose={() => setOpen(null)} />}
    </Card>
  )
}
