import { useState } from 'react'
import { store, newId, usePlanner } from '../store'
import { LinkRow } from './TaskPanel'
import { LinkFilePicker } from './LinkFile'
import { ProjectFiles } from './ProjectFiles'
import { useNav } from '../ui'
import type { LinkedItem, Task, TaskOutput, Workstream } from '../types'
import { OutputPreview, outputLabel } from './TaskOutput'

/** A linked file as the preview component reads it. */
function linkAsOutput(l: LinkedItem): TaskOutput {
  const local = l.source === 'local'
  return {
    name: l.title,
    url: l.url || null,
    sourceId: local && l.meta.sourceId ? String(l.meta.sourceId) : null,
    ref: local || l.source === 'gdrive' ? l.externalId : null,
    source: l.source as TaskOutput['source'],
    mime: l.meta.mimeType ? String(l.meta.mimeType) : null,
  }
}

/** A file row with a 👁 Preview toggle under it (images, PDFs, text, Google Docs). */
export function PreviewRow({ link, output, children }: { link?: LinkedItem; output?: TaskOutput; children: React.ReactNode }) {
  const p = usePlanner()
  const [open, setOpen] = useState(false)
  const o = output ?? (link ? linkAsOutput(link) : null)
  const canPreview = !!o && !(link && (link.kind !== 'file' && link.kind !== 'url')) && !(link?.meta.folder)
  const src = o?.sourceId ? p.get('fileSources', o.sourceId) : undefined
  return (
    <div className={`wsprev ${open ? 'is-open' : ''}`}>
      <div className="wsprev__row">
        <div className="wsprev__main">{children}</div>
        {canPreview && (
          <button className={`btn btn--sm ${open ? 'btn--primary' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open} title={open ? 'Hide the preview' : 'Show a preview of this document'}>
            {open ? 'Hide' : '👁 Preview'}
          </button>
        )}
      </div>
      {open && o && <OutputPreview output={o} src={src} />}
    </div>
  )
}

/** Output documents attached to tasks, each with a preview. */
export function TaskDocs({ tasks }: { tasks: Task[] }) {
  const nav = useNav()
  if (!tasks.length) return null
  return (
    <>
      <div className="panel-sub">Documents made for its tasks</div>
      {tasks.map((t) => (
        <PreviewRow key={t.id} output={t.output!}>
          <div className="wsfiles__out">
            <span className="wsfiles__outname">📄 {outputLabel(t.output)}</span>
            <button className="linkbtn small" onClick={() => nav.openTask(t.id)}>
              ↳ {t.title}
            </button>
          </div>
        </PreviewRow>
      ))}
    </>
  )
}

/** Tasks in a workstream (or project) whose output document is attached. */
export const tasksWithDocs = (tasks: Task[]) => tasks.filter((t) => t.output && (t.output.url || t.output.ref))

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
  const outputs = tasksWithDocs(p.list('tasks').filter((t) => t.workstreamId === ws.id))
  const folderCount = p.list('fileSources').filter((s) => s.projectId === ws.projectId).length

  return (
    <div className="wsfiles">
      <TaskDocs tasks={outputs} />
      {outputs.length > 0 && (own.length > 0 || onTasks.length > 0) && <div className="panel-sub">Linked files</div>}
      {own.length === 0 && onTasks.length === 0 && outputs.length === 0 && <p className="settings__hint">Nothing linked yet. Link a file from this computer, a project folder, Google Drive or OneDrive.</p>}
      {own.map((l) => (
        <PreviewRow key={l.id} link={l}>
          <LinkRow link={l} onRemove={() => store.remove('links', l.id, 'Unlinked file')} />
        </PreviewRow>
      ))}
      {onTasks.length > 0 && (
        <>
          <div className="panel-sub">On its tasks</div>
          {onTasks.map((l) => (
            <PreviewRow key={l.id} link={l}>
            <div className="wsfiles__task">
              <LinkRow link={l} />
              <button className="linkbtn small" onClick={() => nav.openTask(l.taskId!)}>
                ↳ {p.get('tasks', l.taskId!)?.title}
              </button>
            </div>
            </PreviewRow>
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
