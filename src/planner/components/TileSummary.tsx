import { usePlanner } from '../store'
import { workstreamsOf } from '../actions'
import { addDays, formatHours, startOfDay, startOfWeek } from '../dates'
import { cachedWeekEvents, projectWeekLoad } from '../scheduleOps'
import { sessionIntervals } from '../scheduler'
import { ProgressRing } from '../ui'
import { RoutineRings } from './RoutineRings'
import type { Project } from '../types'

const DAY = 86_400_000

/** Tiny bar chart: one bar per value, scaled to the largest. */
function Bars({ values, color, labels }: { values: number[]; color: string; labels?: string[] }) {
  const max = Math.max(1e-9, ...values)
  return (
    <div className="tsum__bars" aria-hidden="true">
      {values.map((v, i) => (
        <span key={i} title={labels?.[i]} style={{ height: `${Math.max(v > 0 ? 12 : 4, (v / max) * 100)}%`, background: v > 0 ? color : undefined }} />
      ))}
    </div>
  )
}

function Stat({ n, label }: { n: string | number; label: string }) {
  return (
    <div className="tsum__stat">
      <b>{n}</b>
      <span>{label}</span>
    </div>
  )
}

/**
 * High-level graphical summary shown in place of a collapsed dashboard tile.
 * Uses only local data so collapsing never triggers a network call.
 */
export function TileSummary({ tile, project }: { tile: string; project: Project }) {
  const p = usePlanner()
  const id = project.id
  const color = project.color
  const tasks = p.list('tasks').filter((t) => t.projectId === id)
  const now = Date.now()

  switch (tile) {
    case 'board': {
      const ws = workstreamsOf(id)
      if (!ws.length) return <div className="tsum small dim">No workstreams yet</div>
      return (
        <div className="tsum tsum--ws">
          {ws.map((w) => {
            const all = tasks.filter((t) => t.workstreamId === w.id)
            const done = all.filter((t) => t.status === 'done').length
            return (
              <div key={w.id} className="tsum__wsrow" title={`${w.name}: ${done}/${all.length} done`}>
                <span className="tsum__wsname">{w.name}</span>
                <span className="tsum__track">
                  <span style={{ width: `${all.length ? (done / all.length) * 100 : 0}%`, background: color }} />
                </span>
                <span className="tsum__num">
                  {done}/{all.length}
                </span>
              </div>
            )
          })}
        </div>
      )
    }
    case 'timeline': {
      // Booked hours per day for the next 4 weeks.
      const start = startOfDay(new Date())
      const vals = Array.from({ length: 28 }, () => 0)
      for (const b of p.list('blocks')) {
        const t = p.get('tasks', b.taskId)
        if (!t || t.projectId !== id) continue
        const i = Math.floor((+startOfDay(new Date(b.start)) - +start) / DAY)
        if (i >= 0 && i < 28) vals[i] += (+new Date(b.end) - +new Date(b.start)) / 3_600_000
      }
      const total = vals.reduce((s, v) => s + v, 0)
      const due = tasks.filter((t) => t.status !== 'done' && t.dueDate && +new Date(t.dueDate) - +start < 28 * DAY).length
      return (
        <div className="tsum tsum--row">
          <Bars values={vals} color={color} labels={vals.map((v, i) => `${addDays(start, i).toDateString()}: ${formatHours(v)}`)} />
          <Stat n={formatHours(Math.round(total * 10) / 10)} label="booked, 4 wk" />
          <Stat n={due} label="due" />
        </div>
      )
    }
    case 'focus': {
      const today = new Date().toISOString().slice(0, 10)
      const open = tasks.filter((t) => t.status !== 'done')
      const week = open.filter((t) => t.thisWeek).length
      const late = open.filter((t) => t.dueDate && t.dueDate < today).length
      const doneWeek = tasks.filter((t) => t.status === 'done' && t.completedAt && +new Date(t.completedAt) >= +startOfWeek(new Date())).length
      return (
        <div className="tsum tsum--row">
          <ProgressRing value={week + doneWeek ? doneWeek / (week + doneWeek) : 0} color={color} size={52} />
          <Stat n={week} label="this week" />
          <Stat n={late} label="overdue" />
          <Stat n={doneWeek} label="done this wk" />
        </div>
      )
    }
    case 'routines':
      if (!p.list('routineItems').some((r) => r.projectId === id))
        return <div className="tsum small dim">No routines yet</div>
      return (
        <div className="tsum">
          <RoutineRings projectId={id} color={color} max={10} readOnly />
        </div>
      )
    case 'sessions': {
      const load = projectWeekLoad(id)
      const next = sessionIntervals(
        p.list('routineSessions').filter((s) => s.projectId === id),
        startOfWeek(new Date()),
        14,
      ).find((x) => x.end > now)
      return (
        <div className="tsum tsum--row">
          <ProgressRing value={load.available ? load.booked / load.available : 0} color={color} size={52} />
          <Stat n={`${formatHours(load.booked)} / ${formatHours(load.available)}`} label="booked this week" />
          {next && (
            <Stat
              n={
                new Date(next.start).toLocaleDateString(undefined, { weekday: 'short' }) +
                ' ' +
                new Date(next.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
              }
              label="next session"
            />
          )}
        </div>
      )
    }
    case 'files': {
      const folders = p.list('fileSources').filter((s) => s.projectId === id)
      const files = p.list('links').filter((l) => l.kind === 'file' && (l.projectId === id || tasks.some((t) => t.id === l.taskId)))
      return (
        <div className="tsum tsum--row">
          <span className="tsum__big">📁</span>
          <Stat n={folders.length} label={folders.length === 1 ? 'folder' : 'folders'} />
          <Stat n={files.length} label="linked files" />
        </div>
      )
    }
    case 'bookmarks': {
      const bms = p.list('bookmarks').filter((b) => b.projectId === id)
      return (
        <div className="tsum tsum--row">
          <span className="tsum__big">🔗</span>
          <Stat n={bms.length} label={bms.length === 1 ? 'bookmark' : 'bookmarks'} />
          <Stat n={bms.filter((b) => b.prompt).length} label="with prompts" />
        </div>
      )
    }
    case 'feed': {
      const f = p.list('feed').filter((x) => x.projectId === id)
      const latest = f.sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt))[0]
      return (
        <div className="tsum tsum--row">
          <span className="tsum__big">📰</span>
          <Stat n={f.filter((x) => !x.readAt).length} label="unread" />
          <Stat n={f.length} label="updates" />
          {latest && <span className="small dim tsum__line">{latest.title}</span>}
        </div>
      )
    }
    case 'emails': {
      const mails = p.list('links').filter((l) => l.kind === 'email' && (l.projectId === id || tasks.some((t) => t.id === l.taskId)))
      return (
        <div className="tsum tsum--row">
          <span className="tsum__big">✉️</span>
          <Stat n={mails.length} label="emails linked to tasks" />
        </div>
      )
    }
    case 'contacts': {
      const ids = new Set<string>()
      for (const t of tasks) t.contactIds.forEach((c) => ids.add(c))
      const people = [...ids].map((c) => p.get('contacts', c)).filter((c): c is NonNullable<typeof c> => !!c)
      if (!people.length) return <div className="tsum small dim">No people yet</div>
      return (
        <div className="tsum tsum--row">
          <span className="tsum__avatars">
            {people.slice(0, 6).map((c) => (
              <span key={c.id} title={c.name} style={{ borderColor: color }}>
                {c.name.slice(0, 1).toUpperCase()}
              </span>
            ))}
          </span>
          <Stat n={people.length} label="people" />
        </div>
      )
    }
    case 'events': {
      const name = project.name.toLowerCase()
      const ev = [0, 1]
        .flatMap((w) => cachedWeekEvents(addDays(startOfWeek(new Date()), w * 7)))
        .filter((e) => +new Date(e.end) > now && e.title.toLowerCase().includes(name))
        .sort((a, b) => a.start.localeCompare(b.start))
      const linked = p.list('links').filter((l) => l.kind === 'event' && (l.projectId === id || tasks.some((t) => t.id === l.taskId))).length
      return (
        <div className="tsum tsum--row">
          <span className="tsum__big">📆</span>
          {ev[0] ? (
            <Stat n={new Date(ev[0].start).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} label={ev[0].title} />
          ) : (
            <Stat n={linked} label="events linked" />
          )}
        </div>
      )
    }
    case 'calendar': {
      const start = startOfDay(new Date())
      const vals = Array.from({ length: 7 }, () => 0)
      const mine = new Set(p.list('tasks').filter((t) => t.projectId === id).map((t) => t.id))
      for (const b of p.list('blocks')) {
        if (!mine.has(b.taskId)) continue
        const i = Math.floor((+startOfDay(new Date(b.start)) - +start) / DAY)
        if (i >= 0 && i < 7) vals[i] += (+new Date(b.end) - +new Date(b.start)) / 3_600_000
      }
      return (
        <div className="tsum tsum--row">
          <Bars values={vals} color={color} labels={vals.map((v, i) => `${addDays(start, i).toDateString()}: ${formatHours(v)}`)} />
          <Stat n={formatHours(vals.reduce((s, v) => s + v, 0))} label="planned, next 7 days" />
        </div>
      )
    }
    case 'subprojects': {
      const kids = p.list('projects').filter((x) => x.parentId === id)
      const openKids = p.list('tasks').filter((t) => kids.some((k) => k.id === t.projectId) && t.status !== 'done').length
      return (
        <div className="tsum tsum--row">
          <span className="tsum__big">⧉</span>
          <Stat n={kids.length} label={kids.length === 1 ? 'sub-project' : 'sub-projects'} />
          <Stat n={openKids} label={openKids === 1 ? 'open task' : 'open tasks'} />
        </div>
      )
    }
    case 'keyinfo': {
      const first = project.keyInfo.split('\n').find((l) => l.trim())
      return <div className="tsum tsum--text">{first ? first.slice(0, 140) : <span className="dim">Empty</span>}</div>
    }
    case 'activity': {
      const start = startOfDay(addDays(new Date(), -13))
      const vals = Array.from({ length: 14 }, () => 0)
      for (const a of p.list('activity')) {
        if (a.projectId !== id) continue
        const i = Math.floor((+startOfDay(new Date(a.at)) - +start) / DAY)
        if (i >= 0 && i < 14) vals[i]++
      }
      return (
        <div className="tsum tsum--row">
          <Bars values={vals} color={color} labels={vals.map((v, i) => `${addDays(start, i).toDateString()}: ${v}`)} />
          <Stat n={vals.reduce((s, v) => s + v, 0)} label="changes, 14 days" />
        </div>
      )
    }
  }
  return null
}
