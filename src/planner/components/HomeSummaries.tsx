import { usePlanner, store } from '../store'
import { projectStats } from '../actions'
import { projectFreshness } from '../freshness'
import { dueReminders, upcomingReminders } from '../reminders'
import { formatHours, todayStr } from '../dates'
import { useTriage } from '../triage'
import { reviewProgress } from '../views/Review'
import { openRoutines } from './OpenRoutines'
import { ProgressRing } from '../ui'

/*
 * Small picture summaries shown on a folded Dashboard section, so the
 * Dashboard reads at a glance; unfold a section for the full view.
 */

function Stat({ n, label, tone }: { n: number | string; label: string; tone?: 'warn' | 'good' | 'dim' }) {
  return (
    <span className={`hsum__stat ${tone ? `is-${tone}` : ''}`}>
      <b>{n}</b>
      <span>{label}</span>
    </span>
  )
}

/** A bar split into coloured parts, each with a tooltip. */
function Stack({ parts, height = 10 }: { parts: { value: number; color: string; label: string }[]; height?: number }) {
  const total = parts.reduce((s, p) => s + p.value, 0)
  if (!total) return <div className="hsum__stack is-empty" style={{ height }} />
  return (
    <div className="hsum__stack" style={{ height }}>
      {parts.filter((p) => p.value > 0).map((p, i) => (
        <span key={i} title={`${p.label}: ${p.value}`} style={{ flexGrow: p.value, background: p.color }} />
      ))}
    </div>
  )
}

export function ReviewSummary() {
  const r = reviewProgress()
  const days = r.lastAt ? Math.floor((Date.now() - Date.parse(r.lastAt)) / 86_400_000) : null
  const finished = r.step >= r.total
  return (
    <div className="hsum">
      <div className="hsum__steps">
        {r.icons.map((ic, i) => (
          <span key={i} className={`hsum__step ${i < r.step ? 'is-done' : i === r.step && !finished ? 'is-now' : ''}`} title={r.titles[i]}>
            {i < r.step ? '✓' : ic}
          </span>
        ))}
      </div>
      <div className="hsum__stats">
        <Stat n={`${Math.min(r.step, r.total)}/${r.total}`} label="steps" />
        <Stat n={days === null ? '—' : `${days}d`} label="since last" tone={days === null || days >= 7 ? 'warn' : 'good'} />
      </div>
    </div>
  )
}

export function TodaySummary() {
  const p = usePlanner()
  const today = todayStr()
  const tasks = p.list('tasks')
  const dueToday = tasks.filter((t) => t.dueDate === today)
  const doneToday = dueToday.filter((t) => t.status === 'done').length
  const overdue = tasks.filter((t) => t.status !== 'done' && t.dueDate && t.dueDate < today).length
  const start = new Date(today + 'T00:00:00').getTime()
  const end = start + 86_400_000
  const booked = p.list('blocks').reduce((h, b) => {
    const s = Math.max(start, +new Date(b.start))
    const e = Math.min(end, +new Date(b.end))
    return e > s ? h + (e - s) / 3_600_000 : h
  }, 0)
  return (
    <div className="hsum">
      <ProgressRing value={dueToday.length ? doneToday / dueToday.length : 0} size={52} color="#22c55e" />
      <div className="hsum__stats">
        <Stat n={`${doneToday}/${dueToday.length}`} label="due today done" />
        <Stat n={overdue} label="overdue" tone={overdue ? 'warn' : 'good'} />
      </div>
      <div className="hsum__meter" title={`${formatHours(booked)} of 8h booked`}>
        <span style={{ width: `${Math.min(100, (booked / 8) * 100)}%` }} />
        <small>{formatHours(Math.round(booked * 4) / 4)} / 8h booked</small>
      </div>
    </div>
  )
}

export function NoticesSummary() {
  usePlanner()
  const now = new Date()
  const up = dueReminders(now).length
  const soon = upcomingReminders(now, 1).length
  const week = upcomingReminders(now, 7).length
  const days = Array.from({ length: 7 }, (_, i) => {
    const from = new Date(now)
    from.setHours(0, 0, 0, 0)
    from.setDate(from.getDate() + i)
    const to = +from + 86_400_000
    return upcomingReminders(now, 8).filter((r) => {
      const t = +new Date(r.snoozedUntil ?? r.at)
      return t >= +from && t < to
    }).length
  })
  const max = Math.max(1, ...days)
  return (
    <div className="hsum">
      <div className="hsum__stats">
        <Stat n={up} label="up now" tone={up ? 'warn' : 'good'} />
        <Stat n={soon} label="next 24h" />
        <Stat n={week} label="this week" tone="dim" />
      </div>
      <div className="hsum__spark" title="Notifications by day, the next 7 days">
        {days.map((n, i) => (
          <span key={i} style={{ height: `${Math.max(8, (n / max) * 100)}%`, opacity: n ? 1 : 0.25 }} title={`${n}`} />
        ))}
      </div>
    </div>
  )
}

export function ShortcutsSummary() {
  const p = usePlanner()
  const today = todayStr()
  const open = p.list('tasks').filter((t) => t.status !== 'done')
  const triage = useTriage().items.length
  const bubbles = [
    { icon: '＋', n: null as number | null, label: 'Add' },
    { icon: '☀️', n: open.filter((t) => t.dueDate && t.dueDate <= today).length, label: 'Today' },
    { icon: '🗓', n: open.filter((t) => t.thisWeek).length, label: 'Week' },
    { icon: '📋', n: open.length, label: 'Master' },
    { icon: '📥', n: triage, label: 'Triage' },
  ]
  return (
    <div className="hsum">
      <div className="hsum__bubbles">
        {bubbles.map((b) => (
          <span key={b.label} className="hsum__bubble" title={b.label}>
            <span aria-hidden>{b.icon}</span>
            {b.n !== null && <b>{b.n}</b>}
            <small>{b.label}</small>
          </span>
        ))}
      </div>
    </div>
  )
}

export function ProjectsSummary({ projectIds }: { projectIds: string[] }) {
  usePlanner()
  const rows = projectIds
    .map((id) => store.get('projects', id))
    .filter((x): x is NonNullable<typeof x> => !!x)
    .map((pr) => ({ pr, s: projectStats(pr.id), light: projectFreshness(pr.id).light }))
  const lights: Record<string, number> = { green: 0, yellow: 0, red: 0, none: 0 }
  for (const r of rows) lights[r.light] = (lights[r.light] ?? 0) + 1
  const open = rows.reduce((n, r) => n + r.s.open, 0)
  const overdue = rows.reduce((n, r) => n + r.s.overdue, 0)
  const top = [...rows].sort((a, b) => b.s.open - a.s.open).slice(0, 10)
  return (
    <div className="hsum hsum--wide">
      <div className="hsum__stats">
        <Stat n={rows.length} label="projects" />
        <Stat n={open} label="open tasks" />
        <Stat n={overdue} label="overdue" tone={overdue ? 'warn' : 'good'} />
      </div>
      <div className="hsum__col">
        <Stack parts={top.map((r) => ({ value: r.s.open, color: r.pr.color, label: r.pr.name }))} height={12} />
        <div className="hsum__lights" title="Projects by how recently they were worked on">
          <span><i className="light light--green" /> {lights.green} active</span>
          <span><i className="light light--yellow" /> {lights.yellow} slowing</span>
          <span><i className="light light--red" /> {lights.red} stale</span>
        </div>
      </div>
    </div>
  )
}

export function RoutinesSummary() {
  usePlanner()
  const rows = openRoutines().filter((r) => !r.item.projectId)
  const current = rows.filter((r) => r.current).length
  const missed = rows.reduce((n, r) => n + Math.max(0, r.open - (r.current ? 1 : 0)), 0)
  return (
    <div className="hsum">
      <div className="hsum__stats">
        <Stat n={rows.length} label="open" tone={rows.length ? undefined : 'good'} />
        <Stat n={current} label="this period" />
        <Stat n={missed} label="missed" tone={missed ? 'warn' : 'good'} />
      </div>
      <div className="hsum__col">
        <Stack parts={[{ value: current, color: '#38bdf8', label: 'Due this period' }, { value: missed, color: '#f97316', label: 'Missed' }]} />
      </div>
    </div>
  )
}

export function TriageSummary() {
  const items = useTriage().items
  const by = (k: string) => items.filter((i) => i.kind === k).length
  const parts = [
    { value: by('email'), color: '#6366f1', label: 'Email' },
    { value: by('digest'), color: '#14b8a6', label: 'Digest' },
    { value: by('notice'), color: '#f59e0b', label: 'Notifications' },
    { value: by('followup'), color: '#ec4899', label: 'Follow-ups' },
  ]
  return (
    <div className="hsum">
      <div className="hsum__stats">
        <Stat n={items.length} label="waiting" tone={items.length ? 'warn' : 'good'} />
      </div>
      <div className="hsum__col">
        <Stack parts={parts} height={12} />
        <div className="hsum__legend">
          {parts.map((x) => (
            <span key={x.label}>
              <i style={{ background: x.color }} /> {x.label} {x.value}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
