import { useEffect, useMemo, useState } from 'react'
import { InboxTriage } from '../components/InboxTriage'
import { useMailCounts } from '../mailCounts'
import { store, usePlanner } from '../store'
import { compareUrgency, createTask, isOverdue, logActivity, sortedProjects, toggleDone, workstreamsOf } from '../actions'
import { addDays, startOfWeek, ymd } from '../dates'
import { agoText, daysSince, workstreamFreshness } from '../freshness'
import { openOccurrences, setOccurrence, completeOccurrence } from '../routines'
import { projectWeekLoad, replanWeek, unscheduledHours, weekEvents } from '../scheduleOps'
import { WsIcon } from '../components/Emoji'
import { ProjectDot, errorText, useNav } from '../ui'
import { TriageList } from './Triage'
import { useTriage } from '../triage'
import type { Project, RoutineItem, Task, Workstream } from '../types'

/**
 * The guided weekly review: one step at a time through what slipped, then
 * plan next week and write a short status note per project.
 */

export const REVIEW_KEY = 'nexus.planner.review.v1'
interface ReviewState {
  lastAt: string | null
  step: number
  /** Workstreams you said are fine as they are, with when. */
  okWs: Record<string, string>
}
function readReview(): ReviewState {
  try {
    const s = JSON.parse(localStorage.getItem(REVIEW_KEY) ?? '{}') as Partial<ReviewState>
    return { lastAt: s.lastAt ?? null, step: s.step ?? 0, okWs: s.okWs ?? {} }
  } catch {
    return { lastAt: null, step: 0, okWs: {} }
  }
}
function writeReview(s: ReviewState) {
  localStorage.setItem(REVIEW_KEY, JSON.stringify(s))
}
/** Where the weekly review stands: steps done, of how many, and when it was last finished. */
export function reviewProgress(): { step: number; total: number; titles: string[]; icons: string[]; lastAt: string | null } {
  const r = readReview()
  return { step: Math.min(r.step, STEPS.length), total: STEPS.length, titles: STEPS.map((s) => s.title), icons: STEPS.map((s) => s.icon), lastAt: r.lastAt }
}
export function lastReviewAt(): string | null {
  return readReview().lastAt
}

const STEPS = [
  { key: 'planning', icon: '🧭', title: 'Plan on the Timeline' },
  { key: 'triage', icon: '📥', title: 'Triage' },
  { key: 'status', icon: '📝', title: 'Status notes' },
] as const

/** The planning tools on the Timeline page. */
export const PLAN_TABS = [
  { key: 'quiet', icon: '💤', title: 'Quiet workstreams', hint: 'Workstreams nobody has touched in 30 days. Give each one a next step for this week, or say it’s fine as it is.' },
  { key: 'due', icon: '⏰', title: 'Overdue & waiting', hint: 'Finish, move or drop what’s overdue. For things you’re waiting on, set a follow-up date or draft a nudge (Gmail opens a draft; nothing is sent).' },
  { key: 'routines', icon: '🔁', title: 'Missed routines', hint: 'Routine periods that went by without being done. Mark them done if they happened late, or skip them.' },
  { key: 'plan', icon: '🗓', title: 'Book next week', hint: '' },
] as const
export type PlanTab = (typeof PLAN_TABS)[number]['key']
export const PLAN_TAB_KEY = 'nexus.planner.planTab'

function planCounts(okWs: Record<string, string>): Record<PlanTab, number | null> {
  const d = dueTasks()
  return {
    quiet: quietWorkstreams(okWs).length,
    due: d.overdue.length + d.waiting.length,
    routines: missedRoutines().reduce((s, r) => s + r.missed.length, 0),
    plan: null,
  }
}

/** Open the Timeline page at one of its planning tools. */
export function openPlanTab(go: (v: { name: 'timeline' }) => void, tab: PlanTab) {
  localStorage.setItem(PLAN_TAB_KEY, tab)
  window.dispatchEvent(new Event('nexus:plan-tab'))
  go({ name: 'timeline' })
}

/** The planning suite at the top of the Timeline: quiet workstreams, overdue and waiting, missed routines, booking next week. */
export function PlanningSuite() {
  usePlanner()
  const [st, setSt] = useState(readReview)
  const [tab, setTabState] = useState<PlanTab | null>(() => (localStorage.getItem(PLAN_TAB_KEY) as PlanTab) || null)
  useEffect(() => {
    const on = () => setTabState((localStorage.getItem(PLAN_TAB_KEY) as PlanTab) || null)
    window.addEventListener('nexus:plan-tab', on)
    return () => window.removeEventListener('nexus:plan-tab', on)
  }, [])
  const setTab = (t: PlanTab | null) => {
    if (t) localStorage.setItem(PLAN_TAB_KEY, t)
    else localStorage.removeItem(PLAN_TAB_KEY)
    setTabState(t)
  }
  const setOk = (id: string) => {
    const next = { ...st, okWs: { ...st.okWs, [id]: new Date().toISOString() } }
    writeReview(next)
    setSt(next)
  }
  const counts = planCounts(st.okWs)
  const cur = PLAN_TABS.find((t) => t.key === tab)
  return (
    <section className="plansuite" aria-label="Planning">
      <div className="plansuite__tiles" role="tablist">
        {PLAN_TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} className={`plansuite__tile ${tab === t.key ? 'is-on' : ''}`} onClick={() => setTab(tab === t.key ? null : t.key)}>
            <span className="plansuite__icon">{t.icon}</span>
            <span className="plansuite__title">{t.title}</span>
            {counts[t.key] !== null && <span className={`rev__count ${counts[t.key] ? '' : 'is-zero'}`}>{counts[t.key] || '✓'}</span>}
          </button>
        ))}
      </div>
      {cur && (
        <div className="card plansuite__panel">
          <div className="plansuite__head">
            <h3>
              {cur.icon} {cur.title}
            </h3>
            <button className="btn btn--sm btn--ghost" onClick={() => setTab(null)} aria-label="Close">
              ✕
            </button>
          </div>
          {cur.hint && <p className="settings__hint">{cur.hint}</p>}
          {cur.key === 'quiet' && <QuietStep okWs={st.okWs} setOk={setOk} />}
          {cur.key === 'due' && <DueStep />}
          {cur.key === 'routines' && <RoutinesStep />}
          {cur.key === 'plan' && <PlanStep />}
        </div>
      )}
    </section>
  )
}

/** The review's first step: the planning tools' counts, opened on the Timeline. */
function PlanningStep({ okWs }: { okWs: Record<string, string> }) {
  const nav = useNav()
  const counts = planCounts(okWs)
  return (
    <div>
      <p className="settings__hint">Quiet workstreams, overdue and waiting tasks, missed routines and booking next week now live on the Timeline page, beside the plan. Open each one there.</p>
      <div className="plansuite__tiles">
        {PLAN_TABS.map((t) => (
          <button key={t.key} className="plansuite__tile" onClick={() => openPlanTab(nav.go, t.key)}>
            <span className="plansuite__icon">{t.icon}</span>
            <span className="plansuite__title">{t.title}</span>
            {counts[t.key] !== null && <span className={`rev__count ${counts[t.key] ? '' : 'is-zero'}`}>{counts[t.key] || '✓'}</span>}
          </button>
        ))}
      </div>
    </div>
  )
}

const WEEK = 7 * 86_400_000

// ---- what each step looks at ------------------------------------------------

/** Workstreams not touched in 30 days: open work going stale, or nothing next after a quiet month. */
export function quietWorkstreams(okWs: Record<string, string>): { ws: Workstream; project: Project; lastAt: string | null; open: number }[] {
  const out: { ws: Workstream; project: Project; lastAt: string | null; open: number }[] = []
  for (const pr of sortedProjects()) {
    for (const w of workstreamsOf(pr.id)) {
      const ok = okWs[w.id]
      if (ok && Date.now() - Date.parse(ok) < WEEK) continue
      const f = workstreamFreshness(w.id)
      const days = daysSince(f.lastAt)
      const quiet = days === null || days > 30
      if (!quiet) continue
      if (f.open > 0) out.push({ ws: w, project: pr, lastAt: f.lastAt, open: f.open })
      else if (f.task) out.push({ ws: w, project: pr, lastAt: f.lastAt, open: 0 }) // had work once, nothing next now
    }
  }
  return out
}

function dueTasks() {
  const open = store.list('tasks').filter((t) => t.status !== 'done')
  return {
    overdue: open.filter((t) => isOverdue(t) && t.status !== 'waiting').sort(compareUrgency),
    waiting: open.filter((t) => t.status === 'waiting').sort((a, b) => String(a.followUpDate ?? '9').localeCompare(String(b.followUpDate ?? '9'))),
  }
}

function missedRoutines(): { item: RoutineItem; missed: ReturnType<typeof openOccurrences> }[] {
  return store
    .list('routineItems')
    .map((item) => ({ item, missed: openOccurrences(item).filter((o) => !o.current) }))
    .filter((r) => r.missed.length > 0)
}

/** A status note drafted from the last 7 days of a project's timeline. */
export function draftStatus(pr: Project, now = Date.now()): string | null {
  const since = now - WEEK
  const tasks = store.list('tasks').filter((t) => t.projectId === pr.id)
  const done = tasks.filter((t) => t.status === 'done' && t.completedAt && Date.parse(t.completedAt) >= since)
  const hours = store
    .list('activity')
    .filter((a) => a.projectId === pr.id && a.hours && Date.parse(a.at) >= since)
    .reduce((s, a) => s + (a.hours ?? 0), 0)
  const open = tasks.filter((t) => t.status !== 'done')
  const next = open.filter((t) => t.status !== 'waiting').sort(compareUrgency).slice(0, 3)
  const waiting = open.filter((t) => t.status === 'waiting').slice(0, 3)
  const routinesDone = store
    .list('routineChecks')
    .filter((c) => c.completedAt && Date.parse(c.completedAt) >= since && store.get('routineItems', c.itemId)?.projectId === pr.id).length
  if (!done.length && !hours && !open.length && !routinesDone) return null
  const parts: string[] = []
  parts.push(done.length ? `Done: ${done.map((t) => t.title).join('; ')}.` : 'Nothing finished this week.')
  if (routinesDone) parts.push(`${routinesDone} routine${routinesDone > 1 ? 's' : ''} done.`)
  if (hours) parts.push(`${Math.round(hours * 10) / 10}h logged.`)
  if (next.length) parts.push(`Next: ${next.map((t) => t.title).join('; ')}.`)
  if (waiting.length) parts.push(`Waiting on: ${waiting.map((t) => t.title).join('; ')}.`)
  return parts.join(' ')
}

// ---- steps -------------------------------------------------------------------

function QuietStep({ okWs, setOk }: { okWs: Record<string, string>; setOk: (id: string) => void }) {
  usePlanner()
  const nav = useNav()
  const list = quietWorkstreams(okWs)
  const [adding, setAdding] = useState<Record<string, string>>({})
  if (!list.length) return <p className="rev__clear">✅ Every workstream has been worked on in the last 30 days.</p>
  return (
    <ul className="rev__list">
      {list.map(({ ws, project, lastAt, open }) => {
        const text = adding[ws.id] ?? ''
        const add = () => {
          if (!text.trim()) return
          createTask({ title: text.trim(), projectId: project.id, workstreamId: ws.id, thisWeek: true })
          setAdding({ ...adding, [ws.id]: '' })
          setOk(ws.id)
          nav.toast(`Added a next step to ${ws.name}`)
        }
        return (
          <li key={ws.id} className="rev__row">
            <div className="rev__rowhead">
              <ProjectDot project={project} size={9} />
              <button className="linkbtn rev__name" onClick={() => nav.go({ name: 'workstream', id: ws.id })}>
                <WsIcon ws={ws} />
                {project.name} / {ws.name}
              </button>
              <span className="small dim">
                {lastAt ? `last worked ${agoText(lastAt)}` : 'never worked on'} · {open ? `${open} open` : 'nothing next'}
              </span>
            </div>
            <div className="row wrap rev__acts">
              <input
                className="rev__in"
                placeholder="Next step to move it on…"
                value={text}
                aria-label={`Next step for ${ws.name}`}
                onChange={(e) => setAdding({ ...adding, [ws.id]: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && add()}
              />
              <button className="btn btn--sm btn--primary" disabled={!text.trim()} onClick={add}>
                ＋ Add this week
              </button>
              <button className="btn btn--sm" onClick={() => setOk(ws.id)} title="Leave it as it is; it won’t come up again for a week">
                👍 Fine as is
              </button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function DateMove({ task }: { task: Task }) {
  const nextMon = ymd(addDays(startOfWeek(new Date()), 7))
  const set = (d: string | null, label: string) => store.patch('tasks', task.id, { dueDate: d }, `${label}: ${task.title}`)
  return (
    <>
      <button className="btn btn--sm" onClick={() => set(ymd(addDays(new Date(), 1)), 'Due tomorrow')}>
        → Tomorrow
      </button>
      <button className="btn btn--sm" onClick={() => set(nextMon, 'Due next week')}>
        → Next week
      </button>
      <input type="date" className="rev__date" aria-label={`New due date for ${task.title}`} onChange={(e) => e.target.value && set(e.target.value, 'Moved due date')} />
      <button className="btn btn--sm btn--ghost" onClick={() => set(null, 'Cleared due date')}>
        No date
      </button>
    </>
  )
}

function DueStep() {
  const p = usePlanner()
  const nav = useNav()
  const { overdue, waiting } = dueTasks()
  const projectOf = (t: Task) => p.get('projects', t.projectId)
  const row = (t: Task, kind: 'overdue' | 'waiting') => {
    const emails = t.contactIds.flatMap((c) => p.get('contacts', c)?.emails ?? []).slice(0, 3)
    return (
      <li key={t.id} className="rev__row">
        <div className="rev__rowhead">
          <ProjectDot project={projectOf(t)} size={9} />
          <button className="linkbtn rev__name" onClick={() => nav.openTask(t.id)}>
            {t.title}
          </button>
          <span className={`small ${kind === 'overdue' ? 'danger-text' : 'dim'}`}>
            {kind === 'overdue' ? `due ${t.dueDate}` : t.followUpDate ? `follow up ${t.followUpDate}` : 'no follow-up date'}
          </span>
        </div>
        <div className="row wrap rev__acts">
          <button className="btn btn--sm btn--primary" onClick={() => toggleDone(t)}>
            ✓ Done
          </button>
          {kind === 'overdue' ? (
            <DateMove task={t} />
          ) : (
            <>
              <label className="small row">
                Follow up{' '}
                <input
                  type="date"
                  className="rev__date"
                  value={t.followUpDate ?? ''}
                  aria-label={`Follow-up date for ${t.title}`}
                  onChange={(e) => store.patch('tasks', t.id, { followUpDate: e.target.value || null }, 'Set follow-up date')}
                />
              </label>
              {emails.length > 0 && (
                <a
                  className="btn btn--sm"
                  href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(emails.join(','))}&su=${encodeURIComponent(`Following up: ${t.title}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Opens a draft in Gmail. Nothing is sent until you press Send there."
                >
                  ✍️ Draft nudge
                </a>
              )}
              <button className="btn btn--sm btn--ghost" onClick={() => store.patch('tasks', t.id, { status: 'todo' }, `Back to to-do: ${t.title}`)}>
                No longer waiting
              </button>
            </>
          )}
        </div>
      </li>
    )
  }
  if (!overdue.length && !waiting.length) return <p className="rev__clear">✅ Nothing overdue and nothing you’re waiting on.</p>
  return (
    <>
      {overdue.length > 0 && (
        <>
          <div className="panel-sub">Overdue {overdue.length}</div>
          <ul className="rev__list">{overdue.map((t) => row(t, 'overdue'))}</ul>
        </>
      )}
      {waiting.length > 0 && (
        <>
          <div className="panel-sub">Waiting on someone {waiting.length}</div>
          <ul className="rev__list">{waiting.map((t) => row(t, 'waiting'))}</ul>
        </>
      )}
    </>
  )
}

function RoutinesStep() {
  const p = usePlanner()
  const list = missedRoutines()
  if (!list.length) return <p className="rev__clear">✅ No missed routines.</p>
  return (
    <ul className="rev__list">
      {list.map(({ item, missed }) => {
        const pr = item.projectId ? p.get('projects', item.projectId) : undefined
        return (
          <li key={item.id} className="rev__row">
            <div className="rev__rowhead">
              {pr ? <ProjectDot project={pr} size={9} /> : <span>👤</span>}
              <span className="rev__name">{item.title}</span>
              <span className="small dim">
                {item.cadence} · {missed.length} missed
              </span>
              {missed.length > 1 && (
                <button
                  className="linkbtn small"
                  onClick={() => store.transact(`Skipped missed: ${item.title}`, () => missed.forEach((o) => setOccurrence(item, o.period, { status: 'skipped' })))}
                >
                  Skip all
                </button>
              )}
            </div>
            <div className="rev__occs">
              {missed.slice(0, 6).map((o) => (
                <span key={o.period} className="rev__occ">
                  <span className="small">{o.label}</span>
                  <button className="btn btn--sm" onClick={() => completeOccurrence(item, o.period)} title="It was done (late)">
                    ✓
                  </button>
                  <button className="btn btn--sm btn--ghost" onClick={() => setOccurrence(item, o.period, { status: 'skipped' }, `Skipped ${o.label}: ${item.title}`)} title="Skip it">
                    Skip
                  </button>
                </span>
              ))}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function PlanStep() {
  const p = usePlanner()
  const nav = useNav()
  const next = useMemo(() => addDays(startOfWeek(new Date()), 7), [])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const loads = sortedProjects()
    .map((pr) => ({ pr, ...projectWeekLoad(pr.id, next) }))
    .filter((l) => l.available > 0 || l.booked > 0)
  const unplanned = p.list('tasks').filter((t) => t.status !== 'done' && t.estimateHours > 0 && unscheduledHours(t.id) > 0)
  const plan = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const events = await weekEvents(next, false).catch(() => [])
      const r = replanWeek(next, events)
      setMsg(`Booked ${r.blocks.length} work block${r.blocks.length === 1 ? '' : 's'} for next week${r.overbooked.length ? ` · ${r.overbooked.length} task${r.overbooked.length === 1 ? '' : 's'} didn’t fit` : ''}.`)
    } catch (e) {
      setMsg(errorText(e))
    }
    setBusy(false)
  }
  return (
    <div>
      <p className="settings__hint">
        Next week starts {next.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}. Planning fills your project work sessions and workstream slots with open
        tasks, around your Google Calendar. Blocks show in neon yellow until you copy them to Google.
      </p>
      {loads.length > 0 ? (
        <ul className="rev__loads">
          {loads.map(({ pr, available, booked }) => (
            <li key={pr.id} className="rev__load">
              <ProjectDot project={pr} size={9} />
              <span className="rev__loadname">{pr.name}</span>
              <span className="rev__bar" aria-hidden>
                <span style={{ width: `${available ? Math.min(100, (booked / available) * 100) : 100}%`, background: pr.color }} />
              </span>
              <span className="small dim">
                {available ? `${Math.round(booked * 10) / 10}h of ${Math.round(available * 10) / 10}h booked` : `${Math.round(booked * 10) / 10}h booked · no work sessions set`}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="settings__hint">No project work sessions yet. Add them at the top of a project page so the planner knows when to book work.</p>
      )}
      <p className="small dim">{unplanned.length} open task{unplanned.length === 1 ? '' : 's'} with hours not booked yet.</p>
      <div className="row wrap">
        <button className="btn btn--primary" disabled={busy} onClick={plan}>
          ✨ {busy ? 'Planning…' : 'Plan next week'}
        </button>
        <button className="btn" onClick={() => nav.go({ name: 'calendar' })}>
          📆 Open the calendar
        </button>
      </div>
      {msg && <p className="rev__msg">{msg}</p>}
    </div>
  )
}

function StatusStep({ onSaved }: { onSaved: () => void }) {
  usePlanner()
  const nav = useNav()
  const drafts = useMemo(
    () =>
      sortedProjects()
        .map((pr) => ({ pr, text: draftStatus(pr) }))
        .filter((d): d is { pr: Project; text: string } => !!d.text),
    [],
  )
  const [texts, setTexts] = useState<Record<string, string>>(() => Object.fromEntries(drafts.map((d) => [d.pr.id, d.text])))
  const [skip, setSkip] = useState<Record<string, boolean>>({})
  const [saved, setSaved] = useState(false)
  if (!drafts.length) return <p className="rev__clear">No project activity or open work to report on this week.</p>
  const save = () => {
    store.transact('Saved weekly status notes', () => {
      for (const d of drafts) if (!skip[d.pr.id] && texts[d.pr.id]?.trim()) logActivity(d.pr.id, null, `Weekly status: ${texts[d.pr.id].trim()}`)
    })
    setSaved(true)
    onSaved()
    nav.toast('Status notes saved to each project’s timeline')
  }
  const copy = () => {
    const all = drafts
      .filter((d) => !skip[d.pr.id])
      .map((d) => `${d.pr.name}\n${texts[d.pr.id]}`)
      .join('\n\n')
    void navigator.clipboard?.writeText(all)
    nav.toast('Copied')
  }
  return (
    <div>
      <p className="settings__hint">Drafted from each project’s last 7 days. Edit them, then save: each note goes onto the project’s timeline.</p>
      {drafts.map(({ pr }) => (
        <div key={pr.id} className={`rev__note ${skip[pr.id] ? 'is-off' : ''}`}>
          <label className="rev__notehead">
            <input type="checkbox" checked={!skip[pr.id]} onChange={(e) => setSkip({ ...skip, [pr.id]: !e.target.checked })} />
            <ProjectDot project={pr} size={9} /> <b>{pr.name}</b>
          </label>
          <textarea value={texts[pr.id] ?? ''} rows={3} aria-label={`Status note for ${pr.name}`} onChange={(e) => setTexts({ ...texts, [pr.id]: e.target.value })} disabled={skip[pr.id]} />
        </div>
      ))}
      <div className="row wrap">
        <button className="btn btn--primary" onClick={save} disabled={saved}>
          {saved ? '✓ Saved' : '💾 Save notes & finish'}
        </button>
        <button className="btn" onClick={copy}>
          📋 Copy all
        </button>
      </div>
    </div>
  )
}

// ---- the page ----------------------------------------------------------------

export function ReviewView({ embedded = false }: { embedded?: boolean } = {}) {
  usePlanner()
  const nav = useNav()
  const triage = useTriage()
  const mailNew = useMailCounts().total
  const [st, setSt] = useState(readReview)
  const update = (s: Partial<ReviewState>) => {
    const next = { ...st, ...s }
    writeReview(next)
    setSt(next)
  }
  const step = Math.min(st.step, STEPS.length)
  const pc = planCounts(st.okWs)
  const counts = [(pc.quiet ?? 0) + (pc.due ?? 0) + (pc.routines ?? 0), triage.items.filter((i) => i.kind !== 'email').length + (mailNew ?? 0), null]
  const finish = () => update({ lastAt: new Date().toISOString(), step: STEPS.length })
  const go = (n: number) => update({ step: n })

  return (
    <div className={embedded ? 'rev rev--embed' : 'view rev'} id={embedded ? 'home-review' : undefined}>
      <div className={embedded ? 'home-sec__head' : 'view__head'}>
        {embedded ? <h3>🧭 Weekly review</h3> : <h2>🧭 <span className="htext">Weekly review</span></h2>}
        <span className="small dim">{st.lastAt ? `Last done ${agoText(st.lastAt)}` : 'Not done yet'}</span>
      </div>
      <ol className="rev__steps" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s.key}>
            <button className={`rev__step ${i === step ? 'is-on' : ''} ${i < step ? 'is-past' : ''}`} onClick={() => go(i)} aria-current={i === step ? 'step' : undefined}>
              <span className="rev__stepicon">{s.icon}</span>
              <span className="rev__steptitle">{s.title}</span>
              {counts[i] !== null && <span className={`rev__count ${counts[i] ? '' : 'is-zero'}`}>{counts[i] || '✓'}</span>}
            </button>
          </li>
        ))}
      </ol>

      {step >= STEPS.length ? (
        <section className="card rev__card rev__done">
          <div className="rev__doneicon">🎉</div>
          <h3>Review done</h3>
          <p className="dim">Next one is due {new Date(Date.parse(st.lastAt ?? new Date().toISOString()) + WEEK).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}.</p>
          <div className="row wrap">
            {!embedded && (
              <button className="btn btn--primary" onClick={() => nav.go({ name: 'home' })}>
                🏠 Dashboard
              </button>
            )}
            <button className="btn" onClick={() => go(0)}>
              Start again
            </button>
          </div>
        </section>
      ) : (
        <section className="card rev__card">
          <div className="rev__cardhead">
            <span className="rev__big">{STEPS[step].icon}</span>
            <div>
              <div className="small dim">
                Step {step + 1} of {STEPS.length}
              </div>
              <h3>{STEPS[step].title}</h3>
            </div>
          </div>
          {step === 0 && <PlanningStep okWs={st.okWs} />}
          {step === 1 && (
            <>
              <InboxTriage />
              <div className="rev__othersub">📌 Digest updates, notifications and follow-ups</div>
              <TriageList noEmail compact />
            </>
          )}
          {step === 2 && <StatusStep onSaved={finish} />}
          <div className="rev__nav">
            <button className="btn btn--ghost" disabled={step === 0} onClick={() => go(step - 1)}>
              ‹ Back
            </button>
            {step < STEPS.length - 1 ? (
              <button className="btn btn--primary" onClick={() => go(step + 1)}>
                Next: {STEPS[step + 1].title} ›
              </button>
            ) : (
              <button className="btn" onClick={finish}>
                Finish without notes
              </button>
            )}
          </div>
        </section>
      )}
      <p className="small dim rev__foot">Your place in the review is kept, so you can stop and come back.</p>
    </div>
  )
}

