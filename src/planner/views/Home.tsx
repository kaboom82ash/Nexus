import { openPopout } from '../PlannerApp'
import { isNative } from '../../lib/native'
import { useMailCounts } from '../mailCounts'
import { allInboxes } from '../mailAccounts'
import { ReviewView } from './Review'
import { NewFromTemplate } from '../components/Templates'
import { routineHours } from '../routines'
import { LIGHT_LABEL, agoText, projectFreshness, workstreamFreshness } from '../freshness'
import { RoutineRings } from '../components/RoutineRings'
import { RecentWorkCard, recentWork, timeSpent } from '../components/RecentWork'
import { Fragment, useEffect, useState } from 'react'
import { dueReminders } from '../reminders'
import { store, usePlanner } from '../store'
import { PROJECT_MIME, childProjects, createProject, descendants, projectStats, setProjectParent, sortedProjects, workstreamsOf } from '../actions'
import { CardOpenRoutines } from '../components/OpenRoutines'
import type { Project } from '../types'
import { formatHours, formatTime, todayStr } from '../dates'
import { projectWeekLoad } from '../scheduleOps'
import { sessionIntervals } from '../scheduler'
import { startOfWeek, addDays } from '../dates'
import { Card, Empty, ProgressBar, ProgressRing, useNav } from '../ui'
import { isConnected, isMockMode } from '../../lib/gmail'
import { useSyncStatus } from '../sync'
import { WsRoutineRing } from '../components/RoutineRings'
import { TimeByProject } from '../components/TimeByProject'
import { wsColor } from '../components/WsStyle'
import { WsMailIcon } from '../components/WsMail'
import { WsIcon } from '../components/Emoji'
import { areaGroups, createArea, hoursByArea, setProjectArea } from '../areas'
import { lastReviewAt } from './Review'

/** "due" once a week has passed since the last review. */
function reviewSub(): string {
  const last = lastReviewAt()
  if (!last) return 'not done yet'
  const days = Math.floor((Date.now() - Date.parse(last)) / 86_400_000)
  return days >= 7 ? `due · last ${days}d ago` : days === 0 ? 'done today' : `done ${days}d ago`
}
import { HomeNotices } from '../components/Notifications'
import { DayCard } from '../components/DayFlow'
import { NoticesSummary, ProjectsSummary, ReviewSummary, ShortcutsSummary, TodaySummary } from '../components/HomeSummaries'

function nextSession(projectId: string): Date | null {
  const now = Date.now()
  const sessions = store.list('routineSessions').filter((s) => s.projectId === projectId)
  for (let w = 0; w < 2; w++) {
    const next = sessionIntervals(sessions, addDays(startOfWeek(new Date()), 7 * w)).find((x) => x.end > now)
    if (next) return new Date(next.start)
  }
  return null
}

function Onboarding() {
  const p = usePlanner()
  const nav = useNav()
  const sync = useSyncStatus()
  const steps = [
    {
      done: p.list('tasks').length > 0,
      title: 'Bring in your tasks',
      body: 'Import your Evernote Master Task List, or just start adding tasks.',
      action: () => nav.go({ name: 'settings' }),
      label: 'Import',
    },
    {
      done: !isMockMode() && isConnected(),
      title: 'Connect Google',
      body: 'Gmail, Calendar and Drive, read-only. Uses ⚙ Global settings.',
      action: () => nav.go({ name: 'settings' }),
      label: 'Set up',
    },
    {
      done: sync.state === 'synced' || sync.state === 'syncing',
      title: 'Save to Supabase',
      body: 'Sync between your computer and phone.',
      action: () => nav.go({ name: 'settings' }),
      label: 'Set up',
    },
    {
      done: p.list('fileSources').length > 0,
      title: 'Connect project folders',
      body: 'Open a project and click “+ Connect folder”.',
      action: () => sortedProjects()[0] && nav.go({ name: 'project', id: sortedProjects()[0].id }),
      label: 'Open a project',
    },
    {
      done: p.list('routineSessions').length > 0,
      title: 'Set work sessions',
      body: 'Recurring time for each project, e.g. GD Mon/Wed/Fri 9–11.',
      action: () => nav.go({ name: 'routines' }),
      label: 'Set sessions',
    },
  ]
  if (p.settings.onboardingDismissed || steps.every((s) => s.done)) return null
  const left = steps.filter((s) => !s.done).length
  return (
    <Fold id="setup" title="Get set up" summary={`${left} step${left === 1 ? '' : 's'} left`}>
    <Card
      title="Get set up (every step can be skipped)"
      actions={
        <button className="btn btn--sm btn--ghost" onClick={() => store.setSettings({ onboardingDismissed: true })}>
          Hide
        </button>
      }
      className="onboard"
    >
      <ol className="onboard__steps">
        {steps.map((s) => (
          <li key={s.title} className={s.done ? 'is-done' : ''}>
            <span className="onboard__mark">{s.done ? '✓' : ''}</span>
            <div className="grow">
              <b>{s.title}</b>
              <div className="small dim">{s.body}</div>
            </div>
            {!s.done && (
              <button className="btn btn--sm" onClick={s.action}>
                {s.label}
              </button>
            )}
          </li>
        ))}
      </ol>
    </Card>
    </Fold>
  )
}

export function Home() {
  const p = usePlanner()
  const nav = useNav()
  const [name, setName] = useState('')
  const [showPaused, setShowPaused] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropId, setDropId] = useState<string | null>(null)
  const toast = nav.toast
  const dueNow = dueReminders(new Date()).length
  const visible = sortedProjects().filter((x) => showPaused || x.status === 'active')
  const visibleIds = new Set(visible.map((x) => x.id))
  // Sub-projects live inside their parent's card; only roots get a card of their own.
  const projects = visible.filter((x) => !x.parentId || !visibleIds.has(x.parentId))
  const nest = (id: string, parentId: string | null) => {
    const child = store.get('projects', id)
    if (!child || (child.parentId ?? null) === parentId) return
    if (setProjectParent(id, parentId)) toast(parentId ? `${child.name} is now inside ${store.get('projects', parentId)?.name}` : `${child.name} is now a top-level project`)
    else toast('A project cannot go inside itself or its own sub-project')
  }
  const endDrag = () => {
    setDragId(null)
    setDropId(null)
  }

  const card = (pr: Project, inFamily: boolean, under?: string) => {
        const s = projectStats(pr.id)
        const load = projectWeekLoad(pr.id)
        const next = nextSession(pr.id)
        return (
          <button
            key={pr.id}
            className={`pcard pcard--halo-${projectFreshness(pr.id).light} ${dragId === pr.id ? 'is-dragging' : ''} ${dropId === pr.id ? 'is-drop' : ''}`}
            style={{ borderTopColor: pr.color }}
            onClick={() => nav.go({ name: 'project', id: pr.id })}
            draggable
            title="Drag onto another project to put it inside"
            onDragStart={(e) => {
              e.dataTransfer.setData(PROJECT_MIME, pr.id)
              e.dataTransfer.effectAllowed = 'move'
              setDragId(pr.id)
            }}
            onDragEnd={endDrag}
            onDragOver={(e) => {
              if (!dragId || dragId === pr.id) return
              e.preventDefault()
              if (dropId !== pr.id) setDropId(pr.id)
            }}
            onDragLeave={() => dropId === pr.id && setDropId(null)}
            onDrop={(e) => {
              e.preventDefault()
              const id = e.dataTransfer.getData(PROJECT_MIME) || dragId
              endDrag()
              if (id && id !== pr.id) nest(id, pr.id)
            }}
          >
            <div className="pcard__head">
              <span className="pcard__icon" style={{ background: `${pr.color}26` }}>{pr.icon}</span>
              <span className="pcard__name">
                {pr.name}
                {under && <span className="pcard__under">in {under}</span>}
              </span>
              {pr.status !== 'active' && <span className="chip">{pr.status}</span>}
              <ProgressRing value={s.total ? s.done / s.total : 0} color={pr.color} />
              {!isNative && (
                <span
                  role="button"
                  tabIndex={0}
                  className="pcard__pop"
                  onClick={(e) => {
                    e.stopPropagation()
                    openPopout('project', pr.id)
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return
                    e.preventDefault()
                    e.stopPropagation()
                    openPopout('project', pr.id)
                  }}
                  title={`Open the ${pr.name} dashboard in its own window`}
                  aria-label={`Open ${pr.name} in a new window`}
                >
                  ⧉
                </span>
              )}
            </div>
            {pr.goal && <div className="pcard__goal">{pr.goal}</div>}
            <ProgressBar value={s.total ? s.done / s.total : 0} color={pr.color} />
            <div className="pcard__stats">
              <span>
                <b>{s.open}</b> open
              </span>
              {s.overdue > 0 && (
                <span className="danger-text">
                  <b>{s.overdue}</b> overdue
                </span>
              )}
              <span title="Task hours still open">
                <b>{formatHours(s.hoursOpen)}</b> tasks left
              </span>
              {(() => {
                const rh = routineHours(pr.id)
                return rh.perWeek > 0 ? (
                  <span className="rhours" title="Routine time, counted apart from tasks">
                    ↻ <b>{formatHours(rh.perWeek)}</b>/wk routines
                  </span>
                ) : null
              })()}
              {load.available > 0 && (
                <span>
                  <b>{formatHours(load.booked)}</b>/{formatHours(load.available)} this wk
                </span>
              )}
            </div>
            {(() => {
              const fr = projectFreshness(pr.id)
              const lights = workstreamsOf(pr.id).map((w) => workstreamFreshness(w.id).light)
              const n = (l: string) => lights.filter((x) => x === l).length
              return (
                <div className="pcard__last" title={`${LIGHT_LABEL[fr.light]}. Every workstream should be worked on at least once a month.`}>
                  <span className={`light light--${fr.light}`} aria-label={fr.light} />
                  {fr.task ? (
                    <span
                      className="pcard__lasttask"
                      role="link"
                      onClick={(e) => {
                        e.stopPropagation()
                        nav.openTask(fr.task!.id)
                      }}
                    >
                      Last worked: <b>{fr.task.title}</b> · {agoText(fr.lastAt)}
                    </span>
                  ) : (
                    <span className="dim">Nothing worked on yet</span>
                  )}
                  {lights.length > 1 && (
                    <span className="pcard__lights" title="Workstreams by last work: over 30 days · 15–30 days · within 2 weeks">
                      {n('red') > 0 && <span><i className="light light--red" />{n('red')}</span>}
                      {n('yellow') > 0 && <span><i className="light light--yellow" />{n('yellow')}</span>}
                      {n('green') > 0 && <span><i className="light light--green" />{n('green')}</span>}
                    </span>
                  )}
                </div>
              )
            })()}
            <div className="pcard__streams">
              {workstreamsOf(pr.id)
                .slice(0, 6)
                .map((w) => {
                  const all = p.list('tasks').filter((t) => t.workstreamId === w.id)
                  const done = all.filter((t) => t.status === 'done').length
                  const fw = workstreamFreshness(w.id)
                  return (
                    <span
                      key={w.id}
                      className={`pcard__stream ${w.color ? 'is-colored' : ''}`}
                      style={w.color ? { ['--wsc' as string]: w.color } : undefined}
                      role="link"
                      title={`${w.name}: ${fw.light === 'none' ? 'no open tasks' : `last worked ${agoText(fw.lastAt)}${fw.task ? ` (${fw.task.title})` : ''}`}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        nav.go({ name: 'workstream', id: w.id })
                      }}
                    >
                      <i className={`light light--${fw.light}`} />
                      <WsRoutineRing wsId={w.id} color={wsColor(w, pr.color)} size={20} />
                      <span className="pcard__streambar">
                        <span style={{ width: `${all.length ? (done / all.length) * 100 : 0}%`, background: wsColor(w, pr.color) }} />
                      </span>
                      <WsIcon ws={w} />
                      {w.name}
                      <WsMailIcon wsId={w.id} />
                    </span>
                  )
                })}
            </div>
            <RoutineRings projectId={pr.id} color={pr.color} />
            {!inFamily && <SubProjects parentId={pr.id} visibleIds={visibleIds} onDragStart={setDragId} onDragEnd={endDrag} />}
            <CardOpenRoutines projectId={pr.id} color={pr.color} />
            <div className="pcard__next">
              {next
                ? `Next session ${next.toLocaleDateString(undefined, { weekday: 'short' })} ${formatTime(next)}`
                : p.list('routineSessions').some((x) => x.projectId === pr.id)
                  ? ''
                  : 'No work sessions set'}
            </div>
          </button>
        )
  }
  // A project with sub-projects gets its own section: its tile, then a full tile for every sub-project.
  const families = projects
    .map((root) => ({ root, kids: descendants(root.id).filter((k) => visibleIds.has(k.id)) }))
    .filter((f) => f.kids.length > 0)
  const loners = projects.filter((x) => !families.some((f) => f.root.id === x.id))
  const areaHours = hoursByArea()

  return (
    <div className="view">
      <div className="view__head">
        <h2>Dashboard</h2>
        <div className="row">
          <input
            placeholder="New project name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && name.trim()) {
                const pr = createProject(name.trim())
                setName('')
                nav.go({ name: 'project', id: pr.id })
              }
            }}
          />
          <button
            className="btn btn--primary"
            disabled={!name.trim()}
            onClick={() => {
              const pr = createProject(name.trim())
              setName('')
              nav.go({ name: 'project', id: pr.id })
            }}
          >
            + Project
          </button>
          <button
            className="btn"
            disabled={!name.trim()}
            title="Make an area (Work, Family, Finances…) to group projects"
            onClick={() => {
              const a = createArea(name.trim())
              setName('')
              nav.go({ name: 'area', id: a.id })
            }}
          >
            + Area
          </button>
          <NewFromTemplate name={name} onMade={() => setName('')} />
          <label className="small row">
            <input type="checkbox" checked={showPaused} onChange={(e) => setShowPaused(e.target.checked)} /> Show paused / done
          </label>
        </div>
      </div>
      <SectionLinks
        links={[
          ['review', 'Weekly review', '🗓'],
          ['today', 'Today', '☀️'],
          ['recent', 'Recently worked on', '⏱'],
          ['notes', 'Notifications & Assistant', '🔔'],
          ['launch', 'Shortcuts', '🚀'],
          ['projects', 'Projects', '📁'],
        ]}
      />
      <Fold id="review" title="Weekly review" summary={reviewSub()} graphic={<ReviewSummary />}>
        <section className="home-sec">
          <ReviewView embedded />
        </section>
      </Fold>
      <Fold id="today" title="Today" graphic={<TodaySummary />}>
        <DayCard />
      </Fold>
      <Fold id="recent" title="Recently worked on" summary={recentSum()}>
        <RecentWorkCard />
      </Fold>
      <Fold id="notes" title="Notifications & Assistant" summary={dueNow ? `${dueNow} up now` : 'nothing up'} graphic={<NoticesSummary />}>
        <HomeNotices />
      </Fold>
      <TimeByProject />
      <Fold id="launch" title="Shortcuts" summary="Add tasks, Today, This week, Master list, Triage, Review…" graphic={<ShortcutsSummary />}>
        <Launchpad />
      </Fold>
      <Onboarding />
      <Fold id="projects" title="Projects" summary={`${projects.length} project${projects.length === 1 ? '' : 's'}`} graphic={<ProjectsSummary projectIds={projects.map((x) => x.id)} />}>
      {projects.length === 0 ? (
        <Empty icon="📁" title="No projects yet">
          Type a name above and press Enter, or import your Evernote list in Settings.
        </Empty>
      ) : (
        <>
        {dragId && store.get('projects', dragId)?.parentId && (
          <div
            className={`pdropzone ${dropId === '__top' ? 'is-drop' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              setDropId('__top')
            }}
            onDragLeave={() => setDropId(null)}
            onDrop={(e) => {
              e.preventDefault()
              const id = e.dataTransfer.getData(PROJECT_MIME) || dragId
              endDrag()
              if (id) nest(id, null)
            }}
          >
            Drop here to make it a top-level project
          </div>
        )}
          {areaGroups(projects.map((project) => ({ project }))).map((g) => {
            const roots = new Set(g.entries.map((e) => e.project.id))
            const myLoners = loners.filter((x) => roots.has(x.id))
            const myFamilies = families.filter((f) => roots.has(f.root.id))
            const body = (
              <>
          {myLoners.length > 0 && <div className="pgrid">{myLoners.map((pr) => card(pr, false))}</div>}
          {myFamilies.map(({ root, kids }) => (
            <section key={root.id} className="pfam" style={{ ['--pc' as string]: root.color }}>
              <div className="pfam__head">
                <span className="pfam__dot" style={{ background: root.color }} />
                <h3>
                  {root.icon} {root.name}
                </h3>
                <span className="dim small">
                  {kids.length} sub-project{kids.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="pgrid">
                {card(root, true)}
                {kids.map((k) => card(k, true, k.parentId && k.parentId !== root.id ? store.get('projects', k.parentId)?.name : undefined))}
              </div>
            </section>
          ))}
              </>
            )
            if (g.key === 'all') return <Fragment key="all">{body}</Fragment>
            const spent = g.area ? areaHours.get(g.area.id) ?? 0 : areaHours.get('') ?? 0
            const target = g.area?.targetHours ?? 0
            return (
              <section
                key={g.key}
                className={`parea ${dropId === `area:${g.key}` ? 'is-drop' : ''}`}
                style={g.area ? { ['--ac' as string]: g.area.color } : undefined}
                onDragOver={(e) => {
                  if (e.defaultPrevented || !e.dataTransfer.types.includes(PROJECT_MIME)) return
                  e.preventDefault()
                  setDropId(`area:${g.key}`)
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropId((d) => (d === `area:${g.key}` ? null : d))
                }}
                onDrop={(e) => {
                  // Dropped on the area itself (not on a project card inside it).
                  if (e.defaultPrevented) return
                  e.preventDefault()
                  const id = e.dataTransfer.getData(PROJECT_MIME) || dragId
                  endDrag()
                  if (id) setProjectArea(id, g.area?.id ?? null)
                }}
              >
                <div className="parea__head">
                  {g.area ? (
                    <button className="parea__name linkbtn" onClick={() => nav.go({ name: 'area', id: g.area!.id })}>
                      <span className="parea__icon">{g.area.icon || '🗂'}</span> {g.area.name}
                    </button>
                  ) : (
                    <span className="parea__name is-none">No area</span>
                  )}
                  <span className="small dim">
                    {g.entries.length} project{g.entries.length === 1 ? '' : 's'} · {Math.round(spent * 10) / 10}h this week{target ? ` of ${target}h` : ''}
                  </span>
                  {target > 0 && (
                    <span className="parea__bar" aria-hidden>
                      <span style={{ width: `${Math.min(100, (spent / target) * 100)}%` }} />
                    </span>
                  )}
                </div>
                {g.entries.length ? body : <div className="parea__empty small dim">Drag a project here, or pick this area in a project’s Style panel.</div>}
              </section>
            )
          })}
        </>
      )}
      </Fold>
    </div>
  )
}

/** Chips for a project's sub-projects inside its card; each can be dragged out or onto another card. */
function SubProjects({
  parentId,
  visibleIds,
  onDragStart,
  onDragEnd,
}: {
  parentId: string
  visibleIds: Set<string>
  onDragStart: (id: string) => void
  onDragEnd: () => void
}) {
  const nav = useNav()
  const kids = childProjects(parentId).filter((x) => visibleIds.has(x.id))
  if (!kids.length) return null
  return (
    <div className="pcard__subs" onClick={(e) => e.stopPropagation()}>
      {kids.map((k) => {
        const s = projectStats(k.id)
        const fr = projectFreshness(k.id)
        const grand = childProjects(k.id).filter((x) => visibleIds.has(x.id)).length
        return (
          <span
            key={k.id}
            className="psub"
            role="link"
            tabIndex={0}
            draggable
            style={{ borderColor: k.color }}
            title={`${k.name}: ${s.open} open${grand ? `, ${grand} sub-project${grand > 1 ? 's' : ''}` : ''}. Drag onto another project to move it.`}
            onClick={() => nav.go({ name: 'project', id: k.id })}
            onKeyDown={(e) => e.key === 'Enter' && nav.go({ name: 'project', id: k.id })}
            onDragStart={(e) => {
              e.stopPropagation()
              e.dataTransfer.setData(PROJECT_MIME, k.id)
              e.dataTransfer.effectAllowed = 'move'
              onDragStart(k.id)
            }}
            onDragEnd={onDragEnd}
          >
            <i className={`light light--${fr.light}`} />
            {k.icon} {k.name}
            <b>{s.open}</b>
            {grand > 0 && <span className="dim">+{grand}</span>}
          </span>
        )
      })}
    </div>
  )
}

/* ---------- Foldable sections ---------- */

const FOLD_KEY = 'nexus.planner.homeFolds.v2'
function readFolds(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(FOLD_KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

/** A row of links to each Dashboard section: opens it if folded and scrolls to it. */
function recentSum(): string {
  const s = timeSpent()
  const n = recentWork(30).length
  return `${formatHours(s.dayTotal)} today · ${formatHours(s.weekTotal)} this week${n ? ` · ${n} item${n === 1 ? '' : 's'}` : ''}`
}

function SectionLinks({ links }: { links: [string, string, string][] }) {
  return (
    <nav className="hlinks" aria-label="Dashboard sections">
      {links.map(([id, label, icon]) => (
        <button
          key={id}
          className="hlinks__btn"
          onClick={() => {
            unfoldHomeSection(id)
            requestAnimationFrame(() => document.querySelector(`[data-fold="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
          }}
        >
          <span aria-hidden>{icon}</span> {label}
        </button>
      ))}
    </nav>
  )
}

/** Opens a folded Dashboard section (the launchpad uses it before scrolling there). */
export function unfoldHomeSection(id: string) {
  window.dispatchEvent(new CustomEvent('nexus:home-unfold', { detail: id }))
}

/** A Dashboard section with a fold line above it; folded, only the line and its summary show. Remembered per section. */
function Fold({ id, title, summary, graphic, children }: { id: string; title: string; summary?: React.ReactNode; graphic?: React.ReactNode; children: React.ReactNode }) {
  // Sections start folded, showing their picture summary; each remembers once you open or close it.
  const [folded, setFoldedState] = useState(() => readFolds()[id] ?? true)
  const setFolded = (v: boolean) => {
    setFoldedState(v)
    localStorage.setItem(FOLD_KEY, JSON.stringify({ ...readFolds(), [id]: v }))
  }
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<string>).detail === id) setFolded(false)
    }
    window.addEventListener('nexus:home-unfold', on)
    return () => window.removeEventListener('nexus:home-unfold', on)
  }, [id])
  return (
    <div className={`hfold ${folded ? 'is-folded' : ''}`} data-fold={id}>
      <button className="hfold__bar" onClick={() => setFolded(!folded)} aria-expanded={!folded}>
        <span className="hfold__chev">{folded ? '▸' : '▾'}</span>
        <span className="hfold__title">{title}</span>
        {folded && summary ? <span className="hfold__sum">{summary}</span> : null}
      </button>
      {folded && graphic ? (
        <div className="hfold__graphic" role="button" tabIndex={0} title="Open this section" onClick={() => setFolded(false)} onKeyDown={(e) => e.key === 'Enter' && setFolded(false)}>
          {graphic}
        </div>
      ) : null}
      {!folded && children}
    </div>
  )
}

export { nextSession }

/** Big entry points: the four things you do most. */
const scrollToSec = (id: string, fold?: string) => {
  if (fold) unfoldHomeSection(fold)
  requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}

function Launchpad() {
  const p = usePlanner()
  const nav = useNav()
  const today = todayStr()
  const open = p.list('tasks').filter((t) => t.status !== 'done')
  const dueNow = open.filter((t) => t.dueDate && t.dueDate <= today).length
  const mailNew = useMailCounts().total ?? 0
  const week = open.filter((t) => t.thisWeek).length
  const tiles = [
    { icon: '＋', title: 'Add tasks', sub: 'step by step', color: '#6366f1', on: () => nav.quickAdd() },
    { icon: '☀️', title: 'Today', sub: dueNow ? `${dueNow} due or overdue` : 'nothing due', color: '#f59e0b', on: () => nav.go({ name: 'today' }) },
    { icon: '🗓', title: 'This week', sub: week ? `${week} flagged` : 'what’s planned', color: '#a855f7', on: () => nav.go({ name: 'week' }) },
    { icon: '📋', title: 'Master list', sub: `${open.length} open tasks`, color: '#ec4899', on: () => nav.go({ name: 'master' }) },
    { icon: '📥', title: 'Email triage', sub: mailNew ? `${mailNew} new` : `${allInboxes().length} inbox${allInboxes().length === 1 ? '' : 'es'}`, color: '#0ea5e9', on: () => nav.go({ name: 'inbox' }) },
    { icon: '🧭', title: 'Weekly review', sub: reviewSub(), color: '#14b8a6', on: () => scrollToSec('home-review', 'review') },
    { icon: '⏱', title: 'Next 90 minutes', sub: 'ask the assistant', color: '#f59e0b', on: () => {
      unfoldHomeSection('notes')
      setTimeout(() => window.dispatchEvent(new CustomEvent('nexus:open-assistant')), 50)
    } },
    { icon: '✨', title: 'Plan my week', sub: 'fill your time slots', color: '#22c55e', on: () => nav.go({ name: 'calendar' }) },
    { icon: '▤', title: 'Timeline', sub: 'every workstream', color: '#06b6d4', on: () => nav.go({ name: 'timeline' }) },
  ]
  return (
    <div className="launch">
      {tiles.map((t) => (
        <button key={t.title} className="launch__tile" style={{ ['--c' as string]: t.color }} onClick={t.on}>
          <span className="launch__icon">{t.icon}</span>
          <span className="launch__title">{t.title}</span>
          <span className="launch__sub">{t.sub}</span>
        </button>
      ))}
    </div>
  )
}
