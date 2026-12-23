import { useEffect, useMemo, useRef, useState } from 'react'
import type { DashboardState, TileCustom, WidgetInstance } from './lib/types'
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
import { GmailAuthBar } from './components/GmailAuthBar'
import { GlobalSettings } from './components/GlobalSettings'
import { isNative, shareTextFile } from './lib/native'
import { useIsPhone } from './lib/hooks'

export default function App() {
  const [state, setState] = useState<DashboardState>(() => loadState())
  const [pickerIndex, setPickerIndex] = useState<number | null>(null)
  const [showGlobalSettings, setShowGlobalSettings] = useState(false)
  // Bumped when settings close, so the Gmail status re-reads the client ID.
  const [settingsVersion, setSettingsVersion] = useState(0)
  const phone = useIsPhone()
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    saveState(state)
  }, [state])

  const activeTab = useMemo(
    () => state.tabs.find((t) => t.id === state.activeTabId) ?? state.tabs[0],
    [state],
  )

  // --- tab operations -----------------------------------------------------
  const selectTab = (id: string) => setState((s) => ({ ...s, activeTabId: id }))

  const addTab = () =>
    setState((s) => {
      const tab = makeTab(`Dashboard ${s.tabs.length + 1}`)
      return { tabs: [...s.tabs, tab], activeTabId: tab.id }
    })

  const removeTab = (id: string) =>
    setState((s) => {
      if (s.tabs.length <= 1) return s
      const tabs = s.tabs.filter((t) => t.id !== id)
      const activeTabId = s.activeTabId === id ? tabs[0].id : s.activeTabId
      return { tabs, activeTabId }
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
    if (isNative) {
      // Web views can't download blobs.
      shareTextFile('nexus-dashboard.json', json).catch((e) =>
        alert(e instanceof Error ? e.message : 'Export failed'),
      )
      return
    }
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

  const openImport = () => fileInputRef.current?.click()

  const filledCount = activeTab.tiles.filter(Boolean).length

  const tabBar = (
    <TabBar
      tabs={state.tabs}
      activeTabId={state.activeTabId}
      onSelect={selectTab}
      onAdd={addTab}
      onRemove={removeTab}
      onRename={renameTab}
      phone={phone}
    />
  )

  return (
    <div className={`app ${phone ? 'app--phone' : ''}`}>
      <header className="app__header">
        <div className="brand">
          <span className="brand__mark">◲</span>
          <span className="brand__name">Nexus</span>
        </div>
        {!phone && tabBar}
        <div className="app__meta">
          <GmailAuthBar key={settingsVersion} />
          {!phone && (
            <>
              <span className="app__count">
                {filledCount}/{activeTab.tiles.length} tiles
              </span>
              <button className="btn btn--sm" onClick={doExport} title="Export dashboard">
                Export
              </button>
              <button
                className="btn btn--sm"
                onClick={openImport}
                title="Import dashboard"
              >
                Import
              </button>
            </>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={onImportFile}
          />
          <button
            className="btn btn--sm"
            onClick={() => setShowGlobalSettings(true)}
            title="Global settings"
          >
            ⚙
          </button>
        </div>
      </header>

      <main className="app__main">
        <DashboardGrid
          tab={activeTab}
          onAdd={(index) => setPickerIndex(index)}
          onRemove={removeWidget}
          onUpdate={updateTile}
          onMove={moveWidget}
          phone={phone}
        />
      </main>

      {phone && <nav className="app__tabs">{tabBar}</nav>}

      {pickerIndex !== null && (
        <WidgetPicker
          onPick={(type) => addWidget(pickerIndex, type)}
          onImport={(instance) => placeInstance(pickerIndex, instance)}
          onClose={() => setPickerIndex(null)}
        />
      )}

      {showGlobalSettings && (
        <GlobalSettings
          onClose={() => {
            setShowGlobalSettings(false)
            setSettingsVersion((v) => v + 1)
          }}
          backup={phone ? { onExport: doExport, onImport: openImport } : undefined}
        />
      )}
    </div>
  )
}
