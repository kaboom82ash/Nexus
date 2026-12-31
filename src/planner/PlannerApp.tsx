import { Breadcrumbs } from './components/Breadcrumbs'
import { installVisitTracking } from './siteMap'
import { BottomBar } from './components/BottomBar'
import { NotificationAlert } from './components/NotificationAlert'
import { LineIcon, type LineIconName } from './components/LineIcon'
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { usePlanner } from './store'
import { PROJECT_MIME, compareTasks, projectTree, setProjectParent, workstreamsOf } from './actions'
import { isNative } from '../lib/native'
import { startSync, useSyncStatus } from './sync'
import './googleServer'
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
import { Timeline } from './views/Timeline'
import { Exchange } from './views/Exchange'
import { WorkstreamView } from './views/Workstream'
import { WsRoutineRing } from './components/RoutineRings'
import { wsColor } from './components/WsStyle'
import { WsMailIcon } from './components/WsMail'
import { NotificationsView, useNow } from './components/Notifications'
import { BookmarksView, FilesView } from './views/Hubs'
import { EmailView } from './views/EmailView'
import { setNeon } from './neon'
import { dueReminders } from './reminders'
import { RunningTimerBar } from './components/Timer'
import { DigestView } from './views/Digest'
import { finishSpotifyConnect, refreshAll as refreshFeeds, syncSpotify, unreadCount } from './mediaFeeds'
import { Grip, WsSidePanel, usePane } from './components/Panes'
import { EmojiAssist, WsIcon } from './components/Emoji'
import { AreaView } from './views/AreaView'
import { areaGroups, setProjectArea } from './areas'
import { ReviewView } from './views/Review'
import { useMailCounts, windowText } from './mailCounts'
import { useScheduledSender } from './scheduledMail'
import { MeetingsView, RecorderPill } from './views/Meetings'
import { resumePending } from './meetings'
import { UtilitiesView } from './views/Utilities'
import { AiSpendView } from './views/AiSpend'
import { NowView } from './views/NowView'
import './cadence' // keeps routines' booked sessions topped up as occurrences are done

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

/** Menu items that sit (and fold away) under Home. */
// The Assistant lives on the Dashboard, with the notifications.
const NAV_ITEMS: { view: View; icon: LineIconName; label: string }[] = [
  { view: { name: 'now' }, icon: 'now', label: 'Now' },
  { view: { name: 'today' }, icon: 'today', label: 'Today' },
  { view: { name: 'digest' }, icon: 'news', label: 'Digest' },
  { view: { name: 'calendar' }, icon: 'calendar', label: 'Calendar' },
  { view: { name: 'timeline' }, icon: 'timeline', label: 'Timeline' },
  { view: { name: 'routines' }, icon: 'routines', label: 'Routines' },
  { view: { name: 'notifications' }, icon: 'bell', label: 'Notifications' },
  { view: { name: 'inbox' }, icon: 'mail', label: 'Email' },
  { view: { name: 'meetings' }, icon: 'mic', label: 'Meetings' },
  { view: { name: 'utilities' }, icon: 'media', label: 'Media & feeds' },
  { view: { name: 'bookmarks' }, icon: 'bookmark', label: 'Bookmarks' },
  { view: { name: 'files' }, icon: 'folder', label: 'Files' },
  { view: { name: 'contacts' }, icon: 'contacts', label: 'Contacts' },
  { view: { name: 'settings' }, icon: 'settings', label: 'Settings' },
]

/** The order you dragged the menu items into (by view name); new items go last. */
const NAV_ORDER_KEY = 'nexus.planner.navOrder.v1'
const NAV_MIME = 'application/x-nexus-nav'
function readNavOrder(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(NAV_ORDER_KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}
function orderedNav(order: string[]) {
  const rank = (n: string) => {
    const i = order.indexOf(n)
    // Today was added later: it goes first unless you've already placed it.
    if (i < 0 && n === 'now') return -2
    if (i < 0 && n === 'today') return -1
    // The digest was added later still: it sits right after Today.
    if (i < 0 && n === 'digest') return order.includes('today') ? order.indexOf('today') + 0.5 : -0.5
    return i < 0 ? 1000 + NAV_ITEMS.findIndex((x) => x.view.name === n) : i
  }
  return [...NAV_ITEMS].sort((a, b) => rank(a.view.name) - rank(b.view.name))
}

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

/** Views that need an id (one project, workstream or area). */
const ID_VIEWS = ['project', 'workstream', 'area'] as const

/** Open any view in its own browser window, to sit beside the main one. */
export type PopoutName = View['name']
export function openPopout(name: PopoutName, id?: string) {
  const url = `${location.pathname}?popout=${name}${id ? `&id=${encodeURIComponent(id)}` : ''}`
  const w = window.open(url, `nexus-${name}${id ? `-${id}` : ''}`, 'popup,width=1100,height=800')
  w?.focus()
}

export function PlannerApp({ popout, popoutId }: { popout?: PopoutName; popoutId?: string } = {}) {
  const p = usePlanner()
  useScheduledSender(!popout)
  const [view, setView] = useState<View>(() => {
    if (!popout) return loadView()
    if ((ID_VIEWS as readonly string[]).includes(popout)) return popoutId ? ({ name: popout, id: popoutId } as View) : { name: 'home' }
    return { name: popout } as View
  })
  const [taskId, setTaskId] = useState<string | null>(() => {
    const id = sessionStorage.getItem('nexus.planner.openTask')
    sessionStorage.removeItem('nexus.planner.openTask')
    return id
  })
  const [qa, setQa] = useState<null | { projectId?: string; workstreamId?: string; text?: string }>(null)
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const [navOpen, setNavOpen] = useState(false)
  // The menu under Home folds away; remembered.
  const [menuOpen, setMenuOpen] = useState(() => localStorage.getItem('nexus.planner.navMenu') !== '0')
  const toggleMenu = () => {
    localStorage.setItem('nexus.planner.navMenu', menuOpen ? '0' : '1')
    setMenuOpen(!menuOpen)
  }
  const now = useNow(60_000)
  // Resizable, foldable side panes (remembered on this device).
  const navPane = usePane('nav', 252, 180, 420)
  const wsPane = usePane('ws', 260, 200, 440)
  const taskPane = usePane('task', 460, 340, 900)
  const [dragProject, setDragProject] = useState<string | null>(null)
  const [dropOn, setDropOn] = useState<string | null>(null)
  // Projects expanded in the left panel to show their workstreams.
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem('nexus.planner.navExpanded') ?? '[]') as string[])
    } catch {
      return new Set()
    }
  })
  const toggleExpanded = (id: string) => {
    const next = new Set(expanded)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setExpanded(next)
    localStorage.setItem('nexus.planner.navExpanded', JSON.stringify([...next]))
  }
  // Parent projects whose sub-projects are folded into them in the left panel.
  const [foldedParents, setFoldedParents] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem('nexus.planner.navFoldedParents') ?? '[]') as string[])
    } catch {
      return new Set()
    }
  })
  const toggleParentFold = (id: string) => {
    const next = new Set(foldedParents)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setFoldedParents(next)
    localStorage.setItem('nexus.planner.navFoldedParents', JSON.stringify([...next]))
  }

  useEffect(() => {
    void startSync()
  }, [])
  // Back from signing in to Spotify: follow its shows, open Media & feeds. Otherwise check followed feeds now and then.
  useEffect(() => {
    if (popout) return
    void finishSpotifyConnect().then((ok) => {
      if (ok) {
        go({ name: 'utilities' })
        void syncSpotify().then(() => refreshFeeds())
      }
    })
    const check = () => void refreshFeeds().catch(() => {})
    const first = setTimeout(check, 15_000)
    const every = setInterval(check, 60 * 60_000)
    return () => {
      clearTimeout(first)
      clearInterval(every)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // The app's Actions menu (outside the planner) can open a planner view.
  useEffect(() => {
    const onGo = (e: Event) => {
      const v = (e as CustomEvent<View>).detail
      if (v && typeof v.name === 'string') go(v)
    }
    // On phones the menu button sits in the app header.
    const onMenu = () => setNavOpen((o) => !o)
    const onTask = (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      if (typeof id === 'string') setTaskId(id)
    }
    window.addEventListener('nexus:planner-task', onTask)
    window.addEventListener('nexus:planner-go', onGo)
    window.addEventListener('nexus:planner-menu', onMenu)
    return () => {
      window.removeEventListener('nexus:planner-task', onTask)
      window.removeEventListener('nexus:planner-go', onGo)
      window.removeEventListener('nexus:planner-menu', onMenu)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    document.documentElement.dataset.theme = p.settings.theme
  }, [p.settings.theme])
  useEffect(() => setNeon(p.settings.neonIcons !== false), [p.settings.neonIcons])

  const go = useCallback(
    (v: View) => {
      setView(v)
      setNavOpen(false)
      // A pop-out window keeps its own view and leaves the main window's alone.
      if (!popout) localStorage.setItem(VIEW_KEY, JSON.stringify(v))
    },
    [popout],
  )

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
  const viewOk =
    (view.name !== 'project' || !!p.get('projects', view.id)) &&
    (view.name !== 'workstream' || !!p.get('workstreams', view.id))
  const currentWs = view.name === 'workstream' ? p.get('workstreams', view.id) : undefined
  // The workstream panel follows the project in view.
  const wsProjectId = !viewOk ? null : view.name === 'project' ? view.id : currentWs?.projectId ?? null
  const NAV_RAIL = 56
  const RAIL = 44
  const navW = navPane.collapsed ? NAV_RAIL : navPane.width
  const wsW = wsProjectId ? (wsPane.collapsed ? RAIL : wsPane.width) : 0
  const panelW = taskPane.collapsed ? `${RAIL}px` : `min(${taskPane.width}px, 70vw)`
  const lead = `${navW}px ${wsProjectId ? `${wsW}px ` : ''}minmax(0, 1fr)`
  const paneVars = {
    ['--cols' as string]: taskId ? `${lead} ${panelW}` : lead,
    ['--cols-md' as string]: lead,
  } as React.CSSProperties

  let body
  switch (viewOk ? view.name : 'home') {
    case 'now':
      body = <NowView />
      break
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
    case 'timeline':
      body = <Timeline />
      break
    case 'exchange':
      body = <Exchange />
      break
    case 'workstream':
      body = <WorkstreamView key={(view as { id: string }).id} id={(view as { id: string }).id} />
      break
    case 'notifications':
      body = <NotificationsView />
      break
    case 'area':
      body = <AreaView key={(view as { id: string }).id} id={(view as { id: string }).id} />
      break
    case 'triage':
      body = <EmailView key="triage" initialTab="triage" />
      break
    case 'review':
      body = <ReviewView />
      break
    case 'inbox':
      body = <EmailView />
      break
    case 'bookmarks':
      body = <BookmarksView />
      break
    case 'files':
      body = <FilesView />
      break
    case 'meetings':
      body = <MeetingsView />
      break
    case 'utilities':
      body = <UtilitiesView />
      break
    case 'digest':
      body = <DigestView />
      break
    case 'aispend':
      body = <AiSpendView />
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

  const isActive = (v: View) =>
    v.name === view.name && (!('id' in v) || ('id' in view && v.id === view.id))
  const openTasks = p.list('tasks').filter((t) => t.status !== 'done')
  const dueCount = dueReminders(now).length
  const mailCounts = useMailCounts()
  const mailNew = mailCounts.total ?? 0
  useEffect(() => installVisitTracking(), [])
  const [navOrder, setNavOrder] = useState<string[]>(readNavOrder)
  const [navDrag, setNavDrag] = useState<string | null>(null)
  const [navOver, setNavOver] = useState<string | null>(null)
  const newEps = unreadCount()
  const navItems = orderedNav(navOrder).filter((it) => it.view.name !== 'meetings' || p.settings.meetingsOn !== false)
  useEffect(() => {
    const t = setTimeout(resumePending, 4000)
    return () => clearTimeout(t)
  }, [])
  const moveNav = (from: View["name"], to: View["name"]) => {
    const names: string[] = navItems.map((x) => x.view.name).filter((n) => n !== from)
    names.splice(names.indexOf(to), 0, from)
    localStorage.setItem(NAV_ORDER_KEY, JSON.stringify(names))
    setNavOrder(names)
  }

  return (
    <NavContext.Provider value={nav}>
      <div
        className={`planner ${taskId ? 'has-panel' : ''} ${popout ? 'planner--popout' : 'planner--panes'} ${taskPane.collapsed ? 'is-task-rail' : ''}`}
        style={popout ? undefined : paneVars}
      >
        {navPane.collapsed && !navOpen ? (
          <nav className="pnav pnav--rail" aria-label="Menu">
            <button className="pnav__railbtn" onClick={navPane.toggle} aria-label="Show the menu" title="Show the menu">
              »
            </button>
            <button className="pnav__railbtn pnav__railbtn--qa" onClick={() => nav.quickAdd()} aria-label="Quick add" title="Quick add (n)">
              +
            </button>
            {[{ view: { name: 'home' } as View, icon: 'dashboard' as LineIconName, label: 'Dashboard' }, ...navItems].map((it) => (
              <button
                key={it.label}
                className={`pnav__railbtn ${isActive(it.view) ? 'is-on' : ''}`}
                onClick={() => go(it.view)}
                aria-label={it.label}
                title={it.label}
              >
                <LineIcon name={it.icon} className="pnav__svg" />
                {it.view.name === 'notifications' && dueCount > 0 && <span className="pnav__raildot" />}
                {it.view.name === 'inbox' && mailNew > 0 && <span className="pnav__railcount" aria-label={`${mailNew} unread emails from the last ${windowText(mailCounts.hours)}`}>{mailNew > 99 ? '99+' : mailNew}</span>}
              </button>
            ))}
            <span className="pnav__railsep" />
            {projectTree((x) => x.status === 'active').map(({ project: pr }) => (
              <button
                key={pr.id}
                className={`pnav__railbtn ${isActive({ name: 'project', id: pr.id }) || currentWs?.projectId === pr.id ? 'is-on' : ''}`}
                onClick={() => go({ name: 'project', id: pr.id })}
                aria-label={pr.name}
                title={pr.name}
              >
                <ProjectDot project={pr} size={14} />
              </button>
            ))}
          </nav>
        ) : (
        <nav className={`pnav ${navOpen ? 'is-open' : ''}`}>
          <button className="pnav__fold" onClick={navPane.toggle} aria-label="Fold the menu to icons" title="Fold the menu">
            «
          </button>
          <button className="btn btn--primary pnav__qa" onClick={() => nav.quickAdd()} title="Quick add (n or Ctrl+K)">
            + Quick add <kbd>n</kbd>
          </button>
          <div className="pnav__line pnav__line--home">
            <button
              className="pnav__chev pnav__chev--menu"
              onClick={toggleMenu}
              aria-expanded={menuOpen}
              aria-label={menuOpen ? 'Fold the menu under Home' : 'Show the menu under Home'}
              title={menuOpen ? 'Fold the menu' : 'Show the menu'}
            >
              {menuOpen ? '▾' : '▸'}
            </button>
            <button className={`pnav__item ${isActive({ name: 'home' }) ? 'is-on' : ''}`} onClick={() => go({ name: 'home' })}>
              <span className="pnav__icon"><LineIcon name="dashboard" className="pnav__svg" /></span> Dashboard
              {!menuOpen && dueCount > 0 && <span className="pnav__badge" title={`${dueCount} notification${dueCount > 1 ? 's' : ''} up`}>🔔 {dueCount}</span>}
              {!menuOpen && mailNew > 0 && <span className="pnav__badge pnav__badge--mail" title={`${mailNew} unread in your inboxes from the last ${windowText(mailCounts.hours)}`}>✉ {mailNew > 99 ? '99+' : mailNew}</span>}
            </button>
            {!isNative && (
              <button className="pnav__pop" onClick={() => openPopout('home')} title="Open Dashboard in its own window, to keep it beside other screens" aria-label="Open Dashboard in a new window">
                ⧉
              </button>
            )}
          </div>
          {menuOpen && navItems.map((it) => {
            const pop = it.view.name
            const nm = it.view.name
            return (
              <div
                key={it.label}
                className={`pnav__line pnav__line--sub ${navDrag === nm ? 'is-dragging' : ''} ${navOver === nm && navDrag && navDrag !== nm ? 'is-navdrop' : ''}`}
                draggable
                title="Drag to change the menu order"
                onDragStart={(e) => {
                  e.dataTransfer.setData(NAV_MIME, nm)
                  e.dataTransfer.effectAllowed = 'move'
                  setNavDrag(nm)
                }}
                onDragEnd={() => {
                  setNavDrag(null)
                  setNavOver(null)
                }}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes(NAV_MIME)) return
                  e.preventDefault()
                  setNavOver(nm)
                }}
                onDrop={(e) => {
                  const from = e.dataTransfer.getData(NAV_MIME) as View["name"]
                  if (!from) return
                  e.preventDefault()
                  if (from !== nm) moveNav(from, nm)
                  setNavDrag(null)
                  setNavOver(null)
                }}
              >
                <button className={`pnav__item ${isActive(it.view) ? 'is-on' : ''}`} onClick={() => go(it.view)}>
                  <span className="pnav__icon"><LineIcon name={it.icon} className="pnav__svg" /></span> {it.label}
                  {it.view.name === 'notifications' && dueCount > 0 && <span className="pnav__badge">{dueCount}</span>}
                  {it.view.name === 'utilities' && newEps > 0 && <span className="pnav__badge" title={`${newEps} new in the channels and feeds you follow`}>{newEps > 99 ? '99+' : newEps}</span>}
                  {it.view.name === 'inbox' && mailNew > 0 && (
                    <span className="pnav__badge pnav__badge--mail" title={`${mailNew} unread in your inboxes from the last ${windowText(mailCounts.hours)}`}>
                      ✉ {mailNew > 99 ? '99+' : mailNew}
                    </span>
                  )}
                </button>
                {pop && !isNative && (
                  <button
                    className="pnav__pop"
                    onClick={() => openPopout(pop)}
                    title={`Open ${it.label} in its own window, to keep it beside other screens`}
                    aria-label={`Open ${it.label} in a new window`}
                  >
                    ⧉
                  </button>
                )}
              </div>
            )
          })}
          <div
            className={`pnav__sep ${dragProject ? 'is-droppable' : ''} ${dropOn === 'top' ? 'is-drop' : ''}`}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(PROJECT_MIME)) return
              e.preventDefault()
              setDropOn('top')
            }}
            onDragLeave={() => setDropOn(null)}
            onDrop={(e) => {
              const id = e.dataTransfer.getData(PROJECT_MIME)
              setDropOn(null)
              if (id) setProjectParent(id, null)
            }}
          >
            Projects{dragProject && <span className="pnav__drophint"> · drop here for top level</span>}
          </div>
          {(() => {
            const tree = projectTree((x) => x.status === 'active')
            const kidCount = new Map<string, number>()
            for (const { project: x } of tree) if (x.parentId) kidCount.set(x.parentId, (kidCount.get(x.parentId) ?? 0) + 1)
            // A project is hidden when any project above it is folded.
            const hiddenUnderFold = (x: { parentId?: string | null }) => {
              let pid = x.parentId
              for (let i = 0; pid && i < 20; i++) {
                if (foldedParents.has(pid)) return true
                pid = p.get('projects', pid)?.parentId
              }
              return false
            }
            return areaGroups(tree.filter((e) => !hiddenUnderFold(e.project))).map((g) => (
            <Fragment key={g.key}>
            {g.key !== 'all' && (
              <div
                className={`pnav__area ${dropOn === `area:${g.key}` ? 'is-drop' : ''} ${g.area && isActive({ name: 'area', id: g.area.id }) ? 'is-on' : ''}`}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes(PROJECT_MIME)) return
                  e.preventDefault()
                  setDropOn(`area:${g.key}`)
                }}
                onDragLeave={() => setDropOn((d) => (d === `area:${g.key}` ? null : d))}
                onDrop={(e) => {
                  e.preventDefault()
                  const id = e.dataTransfer.getData(PROJECT_MIME)
                  setDropOn(null)
                  if (id) setProjectArea(id, g.area?.id ?? null)
                }}
              >
                {g.area ? (
                  <button className="pnav__arealink" onClick={() => go({ name: 'area', id: g.area!.id })} title={`Open the ${g.area.name} area`}>
                    <span className="pnav__areadot" style={{ background: g.area.color }}>{g.area.icon}</span>
                    {g.area.name}
                  </button>
                ) : (
                  <span className="pnav__arealink is-none">No area</span>
                )}
              </div>
            )}
            {g.entries.map(({ project: pr, depth }) => {
            const isOpen = expanded.has(pr.id) || currentWs?.projectId === pr.id
            const kids = kidCount.get(pr.id) ?? 0
            // A parent's arrow folds its sub-projects too, so it reads open while they show.
            const chevOpen = isOpen || (kids > 0 && !foldedParents.has(pr.id))
            return (
              <div key={pr.id} className="pnav__group" style={depth ? { marginLeft: depth * 14 } : undefined}>
                <div
                  className={`pnav__item pnav__item--project ${isActive({ name: 'project', id: pr.id }) ? 'is-on' : ''} ${depth ? 'is-child' : ''} ${dropOn === pr.id ? 'is-drop' : ''} ${dragProject === pr.id ? 'is-dragging' : ''}`}
                  draggable
                  title="Drag onto another project to nest it inside"
                  onDragStart={(e) => {
                    e.dataTransfer.setData(PROJECT_MIME, pr.id)
                    e.dataTransfer.effectAllowed = 'move'
                    setDragProject(pr.id)
                  }}
                  onDragEnd={() => {
                    setDragProject(null)
                    setDropOn(null)
                  }}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes(PROJECT_MIME) || dragProject === pr.id) return
                    e.preventDefault()
                    setDropOn(pr.id)
                  }}
                  onDragLeave={() => setDropOn((d) => (d === pr.id ? null : d))}
                  onDrop={(e) => {
                    e.preventDefault()
                    const id = e.dataTransfer.getData(PROJECT_MIME)
                    setDropOn(null)
                    if (id && !setProjectParent(id, pr.id)) nav.toast('A project can’t go inside itself or one of its own sub-projects')
                  }}
                >
                  <button
                    className="pnav__chev"
                    onClick={() => {
                      if (!kids) return toggleExpanded(pr.id)
                      // Collapse: hide its workstreams and fold its sub-projects under it. Expand: show both.
                      if (chevOpen) {
                        if (expanded.has(pr.id)) toggleExpanded(pr.id)
                        if (!foldedParents.has(pr.id)) toggleParentFold(pr.id)
                      } else {
                        if (!expanded.has(pr.id)) toggleExpanded(pr.id)
                        if (foldedParents.has(pr.id)) toggleParentFold(pr.id)
                      }
                    }}
                    aria-label={kids ? (chevOpen ? 'Collapse, with its sub-projects' : 'Expand, with its sub-projects') : isOpen ? 'Hide workstreams' : 'Show workstreams'}
                    aria-expanded={chevOpen}
                  >
                    {chevOpen ? '▾' : '▸'}
                  </button>
                  <button
                    className="pnav__plink"
                    onClick={() => {
                      // Clicking a parent whose page is already open folds its sub-projects into it (or lets them out).
                      if (kidCount.get(pr.id) && isActive({ name: 'project', id: pr.id })) toggleParentFold(pr.id)
                      go({ name: 'project', id: pr.id })
                    }}
                    title={kidCount.get(pr.id) ? (foldedParents.has(pr.id) ? 'Click again while open to show its sub-projects' : 'Click again while open to fold its sub-projects into it') : undefined}
                  >
                    <ProjectDot project={pr} /> <span className="pnav__pname">{pr.name}</span>
                    {kidCount.get(pr.id) && foldedParents.has(pr.id) ? (
                      <span className="pnav__kids" title={`${kidCount.get(pr.id)} sub-project${kidCount.get(pr.id) === 1 ? '' : 's'} folded in`}>
                        +{kidCount.get(pr.id)}
                      </span>
                    ) : null}
                    <span className="pnav__count">{openTasks.filter((t) => t.projectId === pr.id).length || ''}</span>
                  </button>
                </div>
                {isOpen && (
                  <div className="pnav__ws">
                    {workstreamsOf(pr.id).map((w) => {
                      const all = p.list('tasks').filter((t) => t.workstreamId === w.id)
                      const done = all.filter((t) => t.status === 'done').length
                      const complete = all.length > 0 && done === all.length
                      return (
                        <button
                          key={w.id}
                          className={`pnav__wsitem ${isActive({ name: 'workstream', id: w.id }) ? 'is-on' : ''} ${complete ? 'is-complete' : ''}`}
                          onClick={() => go({ name: 'workstream', id: w.id })}
                          title={`${w.name}: ${done} of ${all.length} done — next: ${all.filter((t) => t.status !== 'done').sort(compareTasks)[0]?.title ?? 'nothing'}`}
                        >
                          <span className={`pnav__wscheck ${complete ? 'is-on' : ''}`} style={{ borderColor: wsColor(w, pr.color), background: complete ? wsColor(w, pr.color) : undefined }}>
                            {complete ? '✓' : ''}
                          </span>
                          <span className="pnav__pname">
                            <WsIcon ws={w} />
                            {w.name}
                          </span>
                          <WsRoutineRing wsId={w.id} color={wsColor(w, pr.color)} size={18} />
                          <WsMailIcon wsId={w.id} />
                          <span className="pnav__count">{all.length ? `${done}/${all.length}` : ''}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
            </Fragment>
          ))
          })()}
          <div className="pnav__foot">
            <SyncPill />
          </div>
        </nav>
        )}
        {!popout && !navPane.collapsed && <Grip pane={navPane} dir={1} label="Menu width" style={{ left: navW - 3 }} />}
        {!popout && wsProjectId && <WsSidePanel projectId={wsProjectId} pane={wsPane} />}
        {!popout && wsProjectId && !wsPane.collapsed && (
          <Grip pane={wsPane} dir={1} label="Workstream panel width" style={{ left: navW + wsW - 3 }} />
        )}
        {navOpen && <button className="pnav__scrim" onClick={() => setNavOpen(false)} aria-label="Close the menu" />}
        <main className="pmain">
          {!popout && <Breadcrumbs />}
          {popout && <PopoutBar view={view} />}
          {popout && <RunningTimerBar />}
          <RecorderPill />
          <EmojiAssist />
          {body}
        </main>
        {taskId && taskPane.collapsed && (
          <aside className="tpanel tpanel--rail" aria-label="Task pane (folded)">
            <button className="pnav__railbtn" onClick={taskPane.toggle} aria-label="Show the task pane" title="Show the task pane">
              «
            </button>
            <button className="pnav__railbtn" onClick={() => setTaskId(null)} aria-label="Close the task" title="Close (Esc)">
              ✕
            </button>
            <span className="tpanel__railtitle">{p.get('tasks', taskId)?.title ?? ''}</span>
          </aside>
        )}
        {taskId && !taskPane.collapsed && <TaskPanel key={taskId} taskId={taskId} onCollapse={taskPane.toggle} />}
        {!popout && taskId && !taskPane.collapsed && (
          <Grip pane={taskPane} dir={-1} label="Task pane width" style={{ right: `calc(min(${taskPane.width}px, 70vw) - 3px)` }} />
        )}

        {/* phone bottom bar */}
        <BottomBar view={view.name} go={go} onAdd={() => nav.quickAdd()} />

        {!popout && <NotificationAlert />}
        {qa && <QuickAddModal defaults={qa} onClose={() => setQa(null)} />}
        <UndoToast message={toastMsg} onClose={() => setToastMsg(null)} />
      </div>
    </NavContext.Provider>
  )
}

/** What a pop-out window shows in place of the Nexus bar: its name, and a way back to the main window. */
function PopoutBar({ view }: { view: View }) {
  const p = usePlanner()
  const label =
    view.name === 'project' || view.name === 'area'
      ? (p.get(view.name === 'project' ? 'projects' : 'areas', view.id) as { name?: string } | undefined)?.name ?? 'Project'
      : view.name === 'workstream'
        ? p.get('workstreams', view.id)?.name ?? 'Workstream'
        : view.name === 'home'
          ? 'Dashboard'
          : (orderedNav([]).find((it) => it.view.name === view.name)?.label ?? view.name)
  useEffect(() => {
    document.title = `${label} · Nexus`
  }, [label])
  const openInApp = () => {
    // The main window opens this screen: the one that opened this pop-out if it is
    // still there, or a new main window otherwise.
    localStorage.setItem(VIEW_KEY, JSON.stringify(view))
    const main = window.opener as Window | null
    try {
      if (main && !main.closed && main.location.origin === location.origin) {
        main.dispatchEvent(new CustomEvent('nexus:planner-go', { detail: view }))
        main.focus()
        return
      }
    } catch {
      /* a different page now: open a new main window */
    }
    window.open(location.pathname, 'nexus-main')?.focus()
  }
  return (
    <div className="popbar">
      <button className="btn btn--sm" onClick={openInApp} title={`Show ${label} in the main Nexus window`} aria-label="Open in app">
        ↗ Open in app
      </button>
    </div>
  )
}
