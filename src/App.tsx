import logo from './logo.svg'
import { openNotifications, releasePush } from './lib/push'
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import type { DashboardState, TileCustom, WidgetInstance } from './lib/types'
import { HOME_TAB_ID } from './lib/types'
import {
  loadState,
  saveState,
  makeTab,
  exportDashboard,
  importDashboard,
} from './lib/storage'
import { makeId } from './lib/id'
import { getWidget } from './widgets/registry'
import { TabBar } from './components/TabBar'
import { DashboardGrid } from './components/DashboardGrid'
import { WidgetPicker } from './components/WidgetPicker'
import { GoogleAuthBar } from './components/GoogleAuthBar'
import { CategoryBar } from './components/CategoryBar'
import { TabStrip } from './components/TabStrip'
import { ActionsMenu } from './components/ActionsMenu'
import { leaveLocalOnly } from './components/AuthGate'
import { getSupabase } from './lib/supabase'
import { GlobalSettings } from './components/GlobalSettings'
import { AuthDiagnostics } from './components/AuthDiagnostics'
import { WeeklyBriefing } from './components/WeeklyBriefing'
// The planner (and its Supabase / Microsoft sign-in code) loads on first use.
const PlannerApp = lazy(() => import('./planner/PlannerApp').then((m) => ({ default: m.PlannerApp })))

export default function App() {
  const [state, setState] = useState<DashboardState>(() => loadState())
  const [pickerIndex, setPickerIndex] = useState<number | null>(null)
  const [showGlobalSettings, setShowGlobalSettings] = useState(false)
  const [account, setAccount] = useState<string | null>(null)
  useEffect(() => {
    const c = getSupabase()
    if (!c) return
    void c.auth.getSession().then(({ data }) => setAccount(data.session?.user.email ?? null))
    const { data: sub } = c.auth.onAuthStateChange((_e, s) => setAccount(s?.user.email ?? null))
    return () => sub.subscription.unsubscribe()
  }, [])
  const [showDiagnostics, setShowDiagnostics] = useState(false)
  // Why Google sign-in last failed — a sentence, so it gets its own row.
  const [authProblem, setAuthProblem] = useState('')
  // Bumped by the Actions menu to remount the digest iframe.
  const [digestReload, setDigestReload] = useState(0)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<'dashboards' | 'planner'>(() =>
    localStorage.getItem('nexus.mode') === 'planner' ? 'planner' : 'dashboards',
  )
  const switchMode = (m: 'dashboards' | 'planner') => {
    setMode(m)
    localStorage.setItem('nexus.mode', m)
  }

  // Planner widgets on the dashboard ask to open the planner at a view/task.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<{ view?: string; projectId?: string; taskId?: string }>).detail ?? {}
      if (d.projectId) localStorage.setItem('nexus.planner.view', JSON.stringify({ name: 'project', id: d.projectId }))
      else if (d.view) localStorage.setItem('nexus.planner.view', JSON.stringify({ name: d.view }))
      if (d.taskId) sessionStorage.setItem('nexus.planner.openTask', d.taskId)
      switchMode('planner')
    }
    // A tapped reminder, while the app is open behind it (see sw.js).
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'nexus:open-notifications') openNotifications()
    }
    window.addEventListener('nexus:open-planner', onOpen)
    navigator.serviceWorker?.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('nexus:open-planner', onOpen)
      navigator.serviceWorker?.removeEventListener('message', onMessage)
    }
  }, [])

  useEffect(() => {
    saveState(state)
  }, [state])

  const onHome = state.activeTabId === HOME_TAB_ID

  // Only meaningful when a tile tab is active; the homepage has no tiles.
  const activeTab = useMemo(
    () => state.tabs.find((t) => t.id === state.activeTabId) ?? null,
    [state],
  )

  // --- tab operations -----------------------------------------------------
  const selectTab = (id: string) => setState((s) => ({ ...s, activeTabId: id }))

  const addTab = () =>
    setState((s) => {
      const tab = makeTab(`Dashboard ${s.tabs.length + 1}`)
      return { ...s, tabs: [...s.tabs, tab], activeTabId: tab.id }
    })

  const removeTab = (id: string) =>
    setState((s) => {
      const tabs = s.tabs.filter((t) => t.id !== id)
      const activeTabId = s.activeTabId === id ? HOME_TAB_ID : s.activeTabId
      return { ...s, tabs, activeTabId }
    })

  const renameTab = (id: string, name: string) =>
    setState((s) => ({
      ...s,
      tabs: s.tabs.map((t) => (t.id === id ? { ...t, name } : t)),
    }))

  // --- tile operations ----------------------------------------------------
  const updateActiveTiles = (
    fn: (tiles: (WidgetInstance | null)[]) => (WidgetInstance | null)[],
  ) =>
    setState((s) => ({
      ...s,
      tabs: s.tabs.map((t) =>
        t.id === s.activeTabId ? { ...t, tiles: fn(t.tiles) } : t,
      ),
    }))

  const placeInstance = (index: number, instance: WidgetInstance) => {
    updateActiveTiles((tiles) => {
      const next = tiles.slice()
      next[index] = instance
      return next
    })
    setPickerIndex(null)
  }

  const addWidget = (index: number, type: string) => {
    const def = getWidget(type)
    if (!def) return
    placeInstance(index, {
      id: makeId('w'),
      type,
      config: { ...def.defaultConfig },
    })
  }

  const removeWidget = (index: number) =>
    updateActiveTiles((tiles) => {
      const next = tiles.slice()
      next[index] = null
      return next
    })

  const updateTile = (
    index: number,
    patch: { config?: Record<string, unknown>; custom?: TileCustom },
  ) =>
    updateActiveTiles((tiles) => {
      const next = tiles.slice()
      const current = next[index]
      if (current) {
        next[index] = {
          ...current,
          config: patch.config ?? current.config,
          custom: patch.custom ?? current.custom,
        }
      }
      return next
    })

  // Move a widget between tiles; swap if the target is occupied.
  const moveWidget = (from: number, to: number) =>
    updateActiveTiles((tiles) => {
      const next = tiles.slice()
      const tmp = next[to]
      next[to] = next[from]
      next[from] = tmp
      return next
    })

  // --- dashboard import / export -----------------------------------------
  const doExport = () => {
    const json = exportDashboard(state, new Date().toISOString())
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'nexus-dashboard.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  const onImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // allow re-importing the same file
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        setState(importDashboard(String(reader.result)))
      } catch (err) {
        alert(err instanceof Error ? err.message : 'Import failed')
      }
    }
    reader.readAsText(file)
  }

  const filledCount = activeTab ? activeTab.tiles.filter(Boolean).length : 0

  return (
    <div className="app">
      <header className="app__header">
        {/* Phones: opens the planner's slide-in menu, which lives in PlannerApp. */}
        {mode === 'planner' && (
          <button className="menubtn" onClick={() => window.dispatchEvent(new CustomEvent('nexus:planner-menu'))} aria-label="Menu">
            ☰
          </button>
        )}
        <div className="brand">
          <img className="brand__mark" src={logo} alt="" />
          <span className="brand__name">Nexus</span>
        </div>
        <div className="modeswitch" role="tablist">
          <button
            className={`modeswitch__btn ${mode === 'dashboards' ? 'is-on' : ''}`}
            onClick={() => switchMode('dashboards')}
          >
            <span className="modeswitch__icon">▦ </span>Dashboards
          </button>
          <button
            className={`modeswitch__btn ${mode === 'planner' ? 'is-on' : ''}`}
            onClick={() => switchMode('planner')}
          >
            <span className="modeswitch__icon">✓ </span>Planner
          </button>
        </div>
        {mode === 'dashboards' && (
        <TabBar
          tabs={state.tabs}
          activeTabId={state.activeTabId}
          onSelect={selectTab}
          onAdd={addTab}
          onRemove={removeTab}
          onRename={renameTab}
        />
        )}
        <div className="app__meta">
          <GoogleAuthBar onProblem={setAuthProblem} />
          {mode === 'dashboards' && activeTab && (
            <span className="app__count">
              {filledCount}/{activeTab.tiles.length} tiles
            </span>
          )}
          <ActionsMenu
            onExport={doExport}
            onImport={() => fileInputRef.current?.click()}
            onReload={() => setDigestReload((n) => n + 1)}
            onSettings={() => setShowGlobalSettings(true)}
            onDiagnostics={() => setShowDiagnostics(true)}
            account={account}
            onSignOut={() => {
              if (confirm('Sign out of Nexus on this device? Your data stays here and in your account.')) void releasePush().then(() => getSupabase()?.auth.signOut())
            }}
            onSignIn={() => {
              leaveLocalOnly()
              location.reload()
            }}
            onPlannerExchange={() => {
              localStorage.setItem('nexus.planner.view', JSON.stringify({ name: 'exchange' }))
              switchMode('planner')
              window.dispatchEvent(new CustomEvent('nexus:planner-go', { detail: { name: 'exchange' } }))
            }}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={onImportFile}
          />
        </div>
      </header>

      {authProblem && (
        <div className="authproblem" role="status">
          <span className="authproblem__icon" aria-hidden="true">
            ⚠️
          </span>
          <span className="authproblem__text">{authProblem}</span>
          <button
            className="btn btn--sm"
            onClick={() => setShowDiagnostics(true)}
          >
            Diagnostics
          </button>
          <button className="btn btn--sm" onClick={() => setAuthProblem('')}>
            Dismiss
          </button>
        </div>
      )}

      {/* One filter for the whole digest, above the sections it governs. It
          sits outside the iframe because it applies to every tab at once, and
          because the page it drives is rebuilt weekly — a control written into
          that file would keep having to be put back. */}
      {mode === 'dashboards' && onHome && (
        <div className="digestbar">
          <CategoryBar />
          <TabStrip />
        </div>
      )}

      {mode === 'planner' ? (
        <Suspense fallback={<main className="app__main">Loading planner…</main>}>
          <PlannerApp />
        </Suspense>
      ) : (
      <main className={`app__main ${onHome ? 'app__main--home' : ''}`}>
        {onHome || !activeTab ? (
          <WeeklyBriefing reloadSignal={digestReload} />
        ) : (
          <DashboardGrid
            tab={activeTab}
            onAdd={(index) => setPickerIndex(index)}
            onRemove={removeWidget}
            onUpdate={updateTile}
            onMove={moveWidget}
          />
        )}
      </main>
      )}

      {pickerIndex !== null && (
        <WidgetPicker
          onPick={(type) => addWidget(pickerIndex, type)}
          onImport={(instance) => placeInstance(pickerIndex, instance)}
          onClose={() => setPickerIndex(null)}
        />
      )}

      {showGlobalSettings && (
        <GlobalSettings onClose={() => setShowGlobalSettings(false)} />
      )}

      {showDiagnostics && (
        <AuthDiagnostics onClose={() => setShowDiagnostics(false)} />
      )}
    </div>
  )
}
