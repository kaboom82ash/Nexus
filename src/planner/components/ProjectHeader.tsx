import { inboxesFor } from '../mailAccounts'
import { useRef, useState } from 'react'
import { store, usePlanner } from '../store'
import { isOverdue, projectStats } from '../actions'
import { openOccurrences, routineProgress, isDone } from '../routines'
import { formatHours, todayStr } from '../dates'
import { searchThreads } from '../google'
import { errorText, useAsync, useNav } from '../ui'
import { PROJECT_COLORS, type Project } from '../types'
import { SaveTemplateRow } from './Templates'
import { ProjectInboxes } from './Inboxes'
import { areaFromParent, createArea, setProjectArea, sortedAreas } from '../areas'

/** Which area the project is in; a new area can be made here, or from a parent and its sub-projects. */
function AreaRow({ project, hasKids }: { project: Project; hasKids: boolean }) {
  usePlanner()
  const nav = useNav()
  const areas = sortedAreas()
  const [naming, setNaming] = useState<string | null>(null)
  return (
    <div className="pstyle__row">
      <span className="pstyle__label">Area</span>
      <select
        value={project.areaId ?? ''}
        aria-label="Area"
        onChange={(e) => {
          if (e.target.value === '__new') setNaming('')
          else setProjectArea(project.id, e.target.value || null)
        }}
      >
        <option value="">No area</option>
        {areas.map((a) => (
          <option key={a.id} value={a.id}>
            {a.icon ? `${a.icon} ` : ''}
            {a.name}
          </option>
        ))}
        <option value="__new">＋ New area…</option>
      </select>
      {naming !== null && (
        <>
          <input
            autoFocus
            placeholder="Area name, e.g. Work"
            value={naming}
            aria-label="New area name"
            onChange={(e) => setNaming(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && naming.trim()) {
                const a = createArea(naming.trim())
                setProjectArea(project.id, a.id)
                setNaming(null)
              } else if (e.key === 'Escape') setNaming(null)
            }}
          />
          <button
            className="btn btn--sm btn--primary"
            disabled={!naming.trim()}
            onClick={() => {
              const a = createArea(naming.trim())
              setProjectArea(project.id, a.id)
              setNaming(null)
            }}
          >
            Add
          </button>
        </>
      )}
      {hasKids && (
        <button
          className="btn btn--sm"
          title="Make an area with this project's name; it moves into it with its sub-projects still nested under it"
          onClick={() => {
            if (!confirm(`Make an area called “${project.name}” and put this project in it? Its sub-projects stay nested under it.`)) return
            const a = areaFromParent(project.id)
            if (a) {
              nav.toast(`Made the area ${a.name}`)
              nav.go({ name: 'area', id: a.id })
            }
          }}
        >
          🗂 Turn into an area
        </button>
      )}
      <span className="small dim">Areas (Work, Family, Finances…) group projects and roll them up.</span>
    </div>
  )
}

/* ---------- Header picture ---------- */

const MAX_W = 1600
const MAX_H = 700

/** Shrinks a picked image to a JPEG data URL small enough to sync (well under 400 KB). */
export async function downscaleImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose a picture file (JPEG, PNG, WebP…).')
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error('That picture could not be opened.'))
      i.src = url
    })
    const scale = Math.min(1, MAX_W / img.naturalWidth, MAX_H / img.naturalHeight)
    const w = Math.max(1, Math.round(img.naturalWidth * scale))
    const h = Math.max(1, Math.round(img.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('This browser cannot resize pictures.')
    ctx.drawImage(img, 0, 0, w, h)
    for (const q of [0.82, 0.7, 0.55, 0.4]) {
      const data = canvas.toDataURL('image/jpeg', q)
      if (data.length < 400_000) return data
    }
    throw new Error('That picture is too detailed to store; try a smaller one.')
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Icon, colour, header picture and parent switch, folded away by default. */
export function StylePanel({ project, hasKids }: { project: Project; hasKids: boolean }) {
  const nav = useNav()
  const fileRef = useRef<HTMLInputElement>(null)
  const [err, setErr] = useState<string | null>(null)
  const set = (changes: Partial<Project>, label: string) => store.patch('projects', project.id, changes, label)
  return (
    <details className="pstyle">
      <summary>
        <span className="pstyle__sw" style={{ background: project.color }} /> Style &amp; setup
      </summary>
      <div className="pstyle__body">
        <div className="pstyle__row">
          <span className="pstyle__label">Colour</span>
          <div className="swatches">
            {PROJECT_COLORS.map((c) => (
              <button
                key={c}
                className={`swatch ${c === project.color ? 'is-on' : ''}`}
                style={{ background: c }}
                onClick={() => set({ color: c }, 'Changed colour')}
                aria-label={`Colour ${c}`}
              />
            ))}
          </div>
        </div>
        <div className="pstyle__row">
          <span className="pstyle__label">Header picture</span>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              try {
                setErr(null)
                set({ headerImage: await downscaleImage(f) }, 'Changed header picture')
              } catch (x) {
                setErr(errorText(x))
              }
            }}
          />
          <button className="btn btn--sm" onClick={() => fileRef.current?.click()}>
            🖼 {project.headerImage ? 'Change picture' : 'Upload picture'}
          </button>
          {project.headerImage && (
            <button className="btn btn--sm btn--ghost" onClick={() => set({ headerImage: null }, 'Removed header picture')}>
              Remove
            </button>
          )}
          {err && <span className="danger-text small">{err}</span>}
        </div>
        <div className="pstyle__row">
          <span className="pstyle__label">Email inboxes</span>
          <ProjectInboxes projectId={project.id} always />
          <span className="small dim">Its email tiles and scans search these. Triage scans every inbox either way.</span>
        </div>
        <AreaRow project={project} hasKids={hasKids} />
        <SaveTemplateRow project={project} />
        <label className="pstyle__row">
          <span className="pstyle__label">Parent project</span>
          <input
            type="checkbox"
            checked={!!project.isParent}
            onChange={(e) => {
              set({ isParent: e.target.checked }, e.target.checked ? 'Made a parent project' : 'No longer a parent project')
              if (e.target.checked && !hasKids) nav.toast('Now a parent. Drag projects onto it (sidebar or Home), or use “Inside” on a project, to add sub-projects.')
            }}
          />
          <span className="small dim">Roll up routines, timeline, calendar, tasks and activity from all its sub-projects</span>
        </label>
      </div>
    </details>
  )
}

/* ---------- Summary for the folded header ---------- */

interface Product {
  label: string
  href?: string
  at: string
  kind: string
}

export function familySummary(ids: string[]) {
  const set = new Set(ids)
  const tasks = store.list('tasks').filter((t) => set.has(t.projectId))
  const taskIds = new Set(tasks.map((t) => t.id))
  const stats = ids.map(projectStats)
  const sum = (k: 'total' | 'done' | 'open' | 'overdue' | 'hoursOpen' | 'hoursDone') => stats.reduce((s, x) => s + x[k], 0)

  const routines = store.list('routineItems').filter((i) => i.projectId && set.has(i.projectId))
  let doneNow = 0
  let open = 0
  for (const r of routines) {
    if (routineProgress(r).current) doneNow++
    open += openOccurrences(r).length
  }
  const byId = new Map(routines.map((r) => [r.id, r]))
  let routineSpent = 0
  const products: Product[] = []
  for (const c of store.list('routineChecks')) {
    const item = byId.get(c.itemId)
    if (!item) continue
    if (isDone(c)) routineSpent += c.hours ?? item.estimateHours ?? 0
    if (c.outputName || c.outputUrl)
      products.push({ label: c.outputName || c.outputUrl!, href: c.outputUrl && /^https?:/.test(c.outputUrl) ? c.outputUrl : undefined, at: c.completedAt ?? c.updatedAt, kind: item.title })
  }
  for (const l of store.list('links')) {
    if (l.kind !== 'file') continue
    if (!(l.projectId && set.has(l.projectId)) && !(l.taskId && taskIds.has(l.taskId))) continue
    products.push({ label: l.title, href: /^https?:/.test(l.url) ? l.url : undefined, at: l.updatedAt, kind: 'File' })
  }
  products.sort((a, b) => b.at.localeCompare(a.at))

  const now = Date.now()
  const sessions = store
    .list('blocks')
    .filter((b) => taskIds.has(b.taskId) && +new Date(b.end) <= now)
    .sort((a, b) => b.start.localeCompare(a.start))
    .slice(0, 3)
    .map((b) => ({ id: b.id, start: new Date(b.start), hours: (+new Date(b.end) - +new Date(b.start)) / 3_600_000, task: store.get('tasks', b.taskId) }))
  const lastDone = tasks
    .filter((t) => t.status === 'done' && t.completedAt)
    .sort((a, b) => b.completedAt!.localeCompare(a.completedAt!))
    .slice(0, 3)

  const soon = todayStr()
  const followUps = tasks.filter((t) => t.status !== 'done' && ((t.followUpDate && t.followUpDate <= soon) || (t.status === 'waiting' && isOverdue(t))))

  return {
    tasks: { total: sum('total'), done: sum('done'), open: sum('open'), overdue: sum('overdue') },
    hours: { done: sum('hoursDone'), open: sum('hoursOpen'), routineSpent },
    routines: { count: routines.length, doneNow, open },
    sessions,
    lastDone,
    product: products[0] ?? null,
    followUps,
  }
}

const when = (d: Date | string) => new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** Folded header: routines, time, last sessions and work product, emails that may need a reply. */
export function HeaderSummary({ ids, emailQuery }: { ids: string[]; emailQuery: string }) {
  usePlanner()
  const nav = useNav()
  const s = familySummary(ids)
  // Gmail is only asked when already connected; nothing pops up from here.
  const inboxes = [...new Set(ids.flatMap((id) => inboxesFor(id)))]
  const mail = useAsync(() => searchThreads(`(${emailQuery}) is:unread newer_than:21d`, 5, false, inboxes), [emailQuery, inboxes.join(',')])
  const spent = s.hours.done + s.hours.routineSpent
  return (
    <div className="hsum">
      <div className="hsum__cell">
        <div className="hsum__label">↻ Routines</div>
        <div className="hsum__big">
          {s.routines.doneNow}/{s.routines.count}
        </div>
        <div className="hsum__sub">{s.routines.count ? `done this period · ${s.routines.open} open` : 'none set'}</div>
      </div>
      <div className="hsum__cell">
        <div className="hsum__label">⏱ Time spent</div>
        <div className="hsum__big">{formatHours(spent)}</div>
        <div className="hsum__sub">
          tasks {formatHours(s.hours.done)} · routines {formatHours(s.hours.routineSpent)}
        </div>
      </div>
      <div className="hsum__cell">
        <div className="hsum__label">📦 Total work</div>
        <div className="hsum__big">{formatHours(s.hours.done + s.hours.open)}</div>
        <div className="hsum__sub">
          {formatHours(s.hours.open)} left · {s.tasks.done}/{s.tasks.total} tasks{s.tasks.overdue ? ` · ${s.tasks.overdue} overdue` : ''}
        </div>
      </div>
      <div className="hsum__cell hsum__cell--wide">
        <div className="hsum__label">🕘 Last work sessions</div>
        {s.sessions.length ? (
          s.sessions.map((x) => (
            <button key={x.id} className="hsum__line linkbtn" onClick={() => x.task && nav.openTask(x.task.id)}>
              {when(x.start)} · {formatHours(x.hours)} · {x.task?.title ?? 'task'}
            </button>
          ))
        ) : s.lastDone.length ? (
          s.lastDone.map((t) => (
            <button key={t.id} className="hsum__line linkbtn" onClick={() => nav.openTask(t.id)}>
              ✓ {when(t.completedAt!)} · {t.title}
            </button>
          ))
        ) : (
          <div className="hsum__sub">No sessions yet</div>
        )}
      </div>
      <div className="hsum__cell hsum__cell--wide">
        <div className="hsum__label">📄 Last work product</div>
        {s.product ? (
          s.product.href ? (
            <a className="hsum__line" href={s.product.href} target="_blank" rel="noopener noreferrer">
              {s.product.label}
            </a>
          ) : (
            <div className="hsum__line">{s.product.label}</div>
          )
        ) : (
          <div className="hsum__sub">No outputs or files linked yet</div>
        )}
        {s.product && (
          <div className="hsum__sub">
            {s.product.kind} · {when(s.product.at)}
          </div>
        )}
      </div>
      <div className="hsum__cell hsum__cell--wide">
        <div className="hsum__label">✉️ May need a reply</div>
        {s.followUps.slice(0, 3).map((t) => (
          <button key={t.id} className="hsum__line linkbtn" onClick={() => nav.openTask(t.id)}>
            ↩ {t.title}
            {t.followUpDate ? ` · follow up ${when(t.followUpDate)}` : ''}
          </button>
        ))}
        {mail.data?.slice(0, 3).map((m) => (
          <a key={m.id} className="hsum__line" href={m.url} target="_blank" rel="noopener noreferrer" title={m.snippet}>
            ✉ {m.subject || '(no subject)'} <span className="dim">· {m.from}</span>
          </a>
        ))}
        {!s.followUps.length && !mail.data?.length && <div className="hsum__sub">{mail.error ? 'Gmail not connected; no follow-ups due' : 'Nothing waiting'}</div>}
      </div>
    </div>
  )
}

/* ---------- Quicklinks ---------- */

export interface QuickItem {
  key: string
  icon: string
  /** Tints the icon's round badge. */
  color?: string
  label: string
  /** A count shown as a badge; hidden when 0 or missing. */
  count?: number
  /** Count in the warning colour (things to do, new mail). */
  alert?: boolean
  /** What the count means, for the tooltip. */
  countLabel?: string
}

export function Quicklinks({ items, onGo }: { items: QuickItem[]; onGo: (key: string) => void }) {
  return (
    <nav className="qlinks" aria-label="Jump to a section">
      {items.map((it) => {
        const tip = it.count ? `${it.label}: ${it.count} ${it.countLabel ?? ''}`.trim() : it.label
        return (
          <button key={it.key} className="qlinks__btn" onClick={() => onGo(it.key)} title={tip} aria-label={tip}>
            <span className={`qlinks__icon ${it.color ? 'qlinks__icon--tint' : ''}`} style={it.color ? { ['--qc' as string]: it.color } : undefined}>
              {it.icon}
            </span>
            <span className="qlinks__txt">{it.label}</span>
            {!!it.count && <span className={`qlinks__count ${it.alert ? 'is-alert' : ''}`}>{it.count > 99 ? '99+' : it.count}</span>}
          </button>
        )
      })}
    </nav>
  )
}
