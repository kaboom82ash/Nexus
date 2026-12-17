import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePlanner } from './store'
import { sortedProjects } from './actions'
import { startSync, useSyncStatus } from './sync'
import { NavContext, ProjectDot, UndoToast, type Nav, type View } from './ui'
import { QuickAddModal } from './components/QuickAdd'
import { TaskPanel } from './components/TaskPanel'
import { Home } from './views/Home'
import { ProjectDashboard } from './views/ProjectDashboard'
import { MasterList, ThisWeek, Today } from './views/Lists'
import { CalendarView } from './views/CalendarView'
import { Routines } from './views/Routines'
import { Contacts } from './views/Contacts'
import { Settings } from './views/Settings'

const VIEW_KEY = 'nexus.planner.view'

function loadView(): View {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null')
    if (v && typeof v.name === 'string') return v
  } catch {
    /* ignore */
  }
  return { name: 'home' }
}

const NAV_ITEMS: { view: View; icon: string; label: string }[] = [
  { view: { name: 'home' }, icon: '🏠', label: 'Home' },
  { view: { name: 'today' }, icon: '☀️', label: 'Today' },
  { view: { name: 'week' }, icon: '🗓', label: 'This week' },
  { view: { name: 'master' }, icon: '📋', label: 'Master list' },
  { view: { name: 'calendar' }, icon: '📆', label: 'Calendar' },
  { view: { name: 'routines' }, icon: '🔁', label: 'Routines' },
  { view: { name: 'contacts' }, icon: '👤', label: 'Contacts' },
  { view: { name: 'settings' }, icon: '⚙', label: 'Settings' },
]

function SyncPill() {
  const s = useSyncStatus()
  const map: Record<string, [string, string]> = {
    off: ['💾', 'On this device only'],
    'signed-out': ['💾', 'On this device only — sign in to sync'],
    syncing: ['⟳', 'Syncing…'],
    synced: ['☁', 'Saved to Supabase'],
    offline: ['⚡', 'Offline — will sync later'],
    error: ['⚠', s.message || 'Sync problem'],
  }
  const [icon, text] = map[s.state]
  return (
    <span className={`syncpill syncpill--${s.state}`} title={text}>
      {icon} {s.state === 'synced' ? 'Synced' : s.state === 'error' ? 'Sync issue' : s.state === 'syncing' ? 'Syncing' : s.state === 'offline' ? 'Offline' : 'Local'}
      {s.pending > 0 && s.state !== 'synced' && ` · ${s.pending}`}
    </span>
  )
}

export function PlannerApp() {
  const p = usePlanner()
  const [view, setView] = useState<View>(loadView)
  const [taskId, setTaskId] = useState<string | null>(() => {
    const id = sessionStorage.getItem('nexus.planner.openTask')
    sessionStorage.removeItem('nexus.planner.openTask')
    return id
  })
  const [qa, setQa] = useState<null | { projectId?: string; workstreamId?: string; text?: string }>(null)
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const [navOpen, setNavOpen] = useState(false)

  useEffect(() => {
    void startSync()
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = p.settings.theme
  }, [p.settings.theme])

  const go = useCallback((v: View) => {
    setView(v)
    setNavOpen(false)
    localStorage.setItem(VIEW_KEY, JSON.stringify(v))
  }, [])

  const nav: Nav = useMemo(
    () => ({
      view,
      go,
      taskId,
      openTask: setTaskId,
      quickAdd: (opts) =>
        setQa({ projectId: opts?.projectId ?? (view.name === 'project' ? view.id : undefined), ...opts }),
      toast: setToastMsg,
    }),
    [view, go, taskId],
  )

  // Global keys: n / Ctrl+K quick add, Esc closes the task panel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      const typing = !!t.closest('input, textarea, select, [contenteditable]')
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (!typing && e.key === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey)) {
        e.preventDefault()
        nav.quickAdd()
      } else if (e.key === 'Escape' && !typing && taskId) {
        setTaskId(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [nav, taskId])

  // If the open project or task disappears (deleted elsewhere), fall back.
  const viewOk = view.name !== 'project' || !!p.get('projects', view.id)
  const projects = sortedProjects().filter((x) => x.status === 'active')

  let body
  switch (viewOk ? view.name : 'home') {
    case 'today':
      body = <Today />
      break
    case 'week':
      body = <ThisWeek />
      break
    case 'master':
      body = <MasterList />
      break
    case 'calendar':
      body = <CalendarView />
      break
    case 'routines':
      body = <Routines />
      break
    case 'contacts':
      body = <Contacts />
      break
    case 'settings':
      body = <Settings />
      break
    case 'project':
      body = <ProjectDashboard key={(view as { id: string }).id} id={(view as { id: string }).id} />
      break
    default:
      body = <Home />
  }

  const isActive = (v: View) => v.name === view.name && (v.name !== 'project' || (view.name === 'project' && v.id === view.id))

  return (
    <NavContext.Provider value={nav}>
      <div className={`planner ${taskId ? 'has-panel' : ''}`}>
        <nav className={`pnav ${navOpen ? 'is-open' : ''}`}>
          <button className="btn btn--primary pnav__qa" onClick={() => nav.quickAdd()} title="Quick add (n or Ctrl+K)">
            + Quick add <kbd>n</kbd>
          </button>
          {NAV_ITEMS.map((it) => (
            <button key={it.label} className={`pnav__item ${isActive(it.view) ? 'is-on' : ''}`} onClick={() => go(it.view)}>
              <span className="pnav__icon">{it.icon}</span> {it.label}
            </button>
          ))}
          <div className="pnav__sep">Projects</div>
          {projects.map((pr) => (
            <button
              key={pr.id}
              className={`pnav__item pnav__item--project ${isActive({ name: 'project', id: pr.id }) ? 'is-on' : ''}`}
              onClick={() => go({ name: 'project', id: pr.id })}
            >
              <ProjectDot project={pr} /> <span className="pnav__pname">{pr.name}</span>
              <span className="pnav__count">
                {p.list('tasks').filter((t) => t.projectId === pr.id && t.status !== 'done').length || ''}
              </span>
            </button>
          ))}
          <div className="pnav__foot">
            <SyncPill />
          </div>
        </nav>
        <button className="pnav__toggle" onClick={() => setNavOpen((o) => !o)} aria-label="Menu">
          ☰
        </button>
        <main className="pmain">{body}</main>
        {taskId && <TaskPanel key={taskId} taskId={taskId} />}

        {/* phone bottom bar */}
        <div className="pbottom">
          <button onClick={() => go({ name: 'today' })} className={view.name === 'today' ? 'is-on' : ''}>
            ☀️<span>Today</span>
          </button>
          <button onClick={() => go({ name: 'master' })} className={view.name === 'master' ? 'is-on' : ''}>
            📋<span>List</span>
          </button>
          <button className="pbottom__add" onClick={() => nav.quickAdd()} aria-label="Quick add">
            +
          </button>
          <button onClick={() => go({ name: 'calendar' })} className={view.name === 'calendar' ? 'is-on' : ''}>
            📆<span>Calendar</span>
          </button>
          <button onClick={() => go({ name: 'home' })} className={view.name === 'home' || view.name === 'project' ? 'is-on' : ''}>
            🏠<span>Projects</span>
          </button>
        </div>

        {qa && <QuickAddModal defaults={qa} onClose={() => setQa(null)} />}
        <UndoToast message={toastMsg} onClose={() => setToastMsg(null)} />
      </div>
    </NavContext.Provider>
  )
}
