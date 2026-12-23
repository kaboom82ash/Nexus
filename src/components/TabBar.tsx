import { useEffect, useRef, useState } from 'react'
import type { DashboardTab } from '../lib/types'
import { TabSheet } from './TabSheet'

interface TabBarProps {
  tabs: DashboardTab[]
  activeTabId: string
  onSelect: (id: string) => void
  onAdd: () => void
  onRemove: (id: string) => void
  onRename: (id: string, name: string) => void
  /** Phone layout: tapping the active tab opens its rename / remove sheet. */
  phone: boolean
}

export function TabBar({
  tabs,
  activeTabId,
  onSelect,
  onAdd,
  onRemove,
  onRename,
  phone,
}: TabBarProps) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [sheetOpen, setSheetOpen] = useState(false)
  const activeRef = useRef<HTMLDivElement>(null)
  const activeTab = tabs.find((t) => t.id === activeTabId)

  // The phone tab strip scrolls sideways; keep the active tab in view.
  useEffect(() => {
    if (phone) activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [phone, activeTabId])

  const startRename = (tab: DashboardTab) => {
    setEditingId(tab.id)
    setDraft(tab.name)
  }
  const commitRename = () => {
    if (editingId) onRename(editingId, draft.trim() || 'Untitled')
    setEditingId(null)
  }

  return (
    <div className="tabbar">
      {tabs.map((tab) => {
        const active = tab.id === activeTabId
        return (
          <div
            key={tab.id}
            ref={active ? activeRef : undefined}
            className={`tab ${active ? 'tab--active' : ''}`}
            onClick={() => (phone && active ? setSheetOpen(true) : onSelect(tab.id))}
          >
            {editingId === tab.id ? (
              <input
                className="tab__input"
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename()
                  if (e.key === 'Escape') setEditingId(null)
                }}
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <span
                className="tab__name"
                onDoubleClick={
                  phone
                    ? undefined
                    : (e) => {
                        e.stopPropagation()
                        startRename(tab)
                      }
                }
                title={phone ? undefined : 'Double-click to rename'}
              >
                {tab.name}
              </span>
            )}
            {phone && active && (
              <span className="tab__more" aria-hidden>
                ⋯
              </span>
            )}
            {!phone && tabs.length > 1 && (
              <button
                className="tab__close"
                title="Remove tab"
                onClick={(e) => {
                  e.stopPropagation()
                  if (confirm(`Remove tab “${tab.name}” and its widgets?`)) {
                    onRemove(tab.id)
                  }
                }}
              >
                ✕
              </button>
            )}
          </div>
        )
      })}
      <button className="tab tab--add" title="Add tab" onClick={onAdd}>
        +
      </button>
      {sheetOpen && activeTab && (
        <TabSheet
          tab={activeTab}
          canRemove={tabs.length > 1}
          onRename={(name) => onRename(activeTab.id, name)}
          onRemove={() => onRemove(activeTab.id)}
          onClose={() => setSheetOpen(false)}
        />
      )}
    </div>
  )
}
