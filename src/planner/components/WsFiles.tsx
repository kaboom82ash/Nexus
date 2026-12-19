import { useState } from 'react'
import { store, newId, usePlanner } from '../store'
import { LinkRow } from './TaskPanel'
import { LinkFilePicker } from './LinkFile'
import { ProjectFiles } from './ProjectFiles'
import { useNav } from '../ui'
import type { Workstream } from '../types'

/**
 * Files for a workstream: files and folders linked to it (from this computer,
 * a project folder, Google Drive, OneDrive or the web), the files on its
 * tasks, and the project's connected folders. Only references are stored.
 */
export function WsFiles({ ws }: { ws: Workstream }) {
  const p = usePlanner()
  const nav = useNav()
  const [adding, setAdding] = useState(false)
  const [folders, setFolders] = useState(false)
  const own = p.list('links').filter((l) => !l.taskId && l.projectId === ws.projectId && l.meta.workstreamId === ws.id && (l.kind === 'file' || l.kind === 'url'))
  const taskIds = new Set(p.list('tasks').filter((t) => t.workstreamId === ws.id).map((t) => t.id))
  const onTasks = p.list('links').filter((l) => l.taskId && taskIds.has(l.taskId) && l.kind === 'file')
  const folderCount = p.list('fileSources').filter((s) => s.projectId === ws.projectId).length

  return (
    <div className="wsfiles">
      {own.length === 0 && onTasks.length === 0 && <p className="settings__hint">Nothing linked yet. Link a file from this computer, a project folder, Google Drive or OneDrive.</p>}
      {own.map((l) => (
        <LinkRow key={l.id} link={l} onRemove={() => store.remove('links', l.id, 'Unlinked file')} />
      ))}
      {onTasks.length > 0 && (
        <>
          <div className="panel-sub">On its tasks</div>
          {onTasks.map((l) => (
            <div key={l.id} className="wsfiles__task">
              <LinkRow link={l} />
              <button className="linkbtn small" onClick={() => nav.openTask(l.taskId!)}>
                ↳ {p.get('tasks', l.taskId!)?.title}
              </button>
            </div>
          ))}
        </>
      )}
      <div className="row wrap wsfiles__actions">
        <button className={`btn btn--sm ${adding ? 'btn--primary' : ''}`} onClick={() => setAdding(!adding)}>
          📎 Link a file or folder
        </button>
        <button className={`btn btn--sm ${folders ? 'btn--primary' : ''}`} onClick={() => setFolders(!folders)}>
          📂 Project folders{folderCount ? ` (${folderCount})` : ''}
        </button>
      </div>
      {adding && (
        <LinkFilePicker
          projectId={ws.projectId}
          folders
          onPick={(f) => {
            store.put(
              'links',
              { ...f, id: newId(), updatedAt: new Date().toISOString(), taskId: null, projectId: ws.projectId, pinned: false, meta: { ...f.meta, workstreamId: ws.id } },
              `Linked “${f.title}” to ${ws.name}`,
            )
            setAdding(false)
          }}
        />
      )}
      {folders && (
        <>
          <p className="settings__hint">Connect a folder on this computer, in Google Drive or in OneDrive to the project, then browse and open its files here.</p>
          <ProjectFiles projectId={ws.projectId} />
        </>
      )}
    </div>
  )
}
