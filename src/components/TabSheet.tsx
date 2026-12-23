import { useState } from 'react'
import { Modal } from './Modal'
import type { DashboardTab } from '../lib/types'

interface TabSheetProps {
  tab: DashboardTab
  canRemove: boolean
  onRename: (name: string) => void
  onRemove: () => void
  onClose: () => void
}

/** Rename / remove a dashboard tab — the touch version of the tab controls. */
export function TabSheet({ tab, canRemove, onRename, onRemove, onClose }: TabSheetProps) {
  const [name, setName] = useState(tab.name)

  return (
    <Modal onClose={onClose}>
      <form
        className="settings"
        onSubmit={(e) => {
          e.preventDefault()
          onRename(name.trim() || 'Untitled')
          onClose()
        }}
      >
        <h3 className="settings__title">Dashboard tab</h3>
        <label className="field">
          <span>Name</span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="settings__actions">
          {canRemove && (
            <button
              type="button"
              className="btn btn--danger"
              onClick={() => {
                if (confirm(`Remove tab “${tab.name}” and its widgets?`)) {
                  onRemove()
                  onClose()
                }
              }}
            >
              Remove tab
            </button>
          )}
          <button type="submit" className="btn btn--primary">
            Save
          </button>
        </div>
      </form>
    </Modal>
  )
}
