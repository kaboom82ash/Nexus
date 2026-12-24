import { useState } from 'react'
import { store, usePlanner } from '../store'
import { fileIcon } from '../files'
import { OutputPreview } from './TaskOutput'
import { openLinkedLocal } from './TaskPanel'
import { ProjectDot, errorText, useNav } from '../ui'
import type { LinkedItem, TaskOutput } from '../types'

const SOURCE_NAME: Record<string, string> = { local: 'Project folder', gdrive: 'Google Drive', onedrive: 'OneDrive', web: 'Web' }

/** A linked file as the preview reads it (only its reference). */
function asOutput(l: LinkedItem): TaskOutput {
  return {
    name: l.title,
    url: l.url || null,
    sourceId: l.meta?.sourceId ? String(l.meta.sourceId) : null,
    ref: l.externalId || null,
    source: l.source,
    mime: l.meta?.mimeType ? String(l.meta.mimeType) : null,
  }
}

/**
 * Pinned files as a list, with the selected one previewed beside it.
 * The preview is read on the spot and never saved.
 */
export function PinnedFiles({ links, showProject = false, title = '📌 Pinned' }: { links: LinkedItem[]; showProject?: boolean; title?: string }) {
  const p = usePlanner()
  const nav = useNav()
  const [sel, setSel] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  if (!links.length) return null
  const cur = links.find((l) => l.id === sel) ?? links[0]
  const src = cur.meta?.sourceId ? p.get('fileSources', String(cur.meta.sourceId)) : undefined
  const open = (l: LinkedItem) => {
    setErr(null)
    if (l.url) window.open(l.url, '_blank', 'noopener')
    else if (l.source === 'local') openLinkedLocal(l).catch((e) => setErr(errorText(e)))
  }
  return (
    <div className="pinned">
      <div className="pinned__list" role="listbox" aria-label="Pinned files">
        <div className="pinned__head small">
          {title} <span className="dim">{links.length}</span>
        </div>
        {links.map((l) => {
          const pr = showProject && l.projectId ? p.get('projects', l.projectId) : undefined
          return (
            <div key={l.id} role="option" aria-selected={l.id === cur.id} className={`pinned__row ${l.id === cur.id ? 'is-on' : ''}`} onClick={() => setSel(l.id)}>
              <span className="pinned__icon">{fileIcon(l.title, !!l.meta?.folder)}</span>
              <span className="pinned__main">
                <span className="pinned__name">{l.title}</span>
                <span className="pinned__sub small dim">
                  {pr && (
                    <>
                      <ProjectDot project={pr} /> {pr.name} ·{' '}
                    </>
                  )}
                  {SOURCE_NAME[l.source] ?? l.source}
                  {l.meta?.modified ? ` · ${new Date(String(l.meta.modified)).toLocaleDateString()}` : ''}
                </span>
              </span>
              <button className="icon-btn" title="Open" aria-label={`Open ${l.title}`} onClick={(e) => (e.stopPropagation(), open(l))}>
                ↗
              </button>
              <button className="icon-btn is-on" title="Unpin" aria-label={`Unpin ${l.title}`} onClick={(e) => (e.stopPropagation(), store.patch('links', l.id, { pinned: false }, 'Unpinned file'))}>
                📌
              </button>
            </div>
          )
        })}
      </div>
      <div className="pinned__preview">
        <div className="pinned__ptitle">
          <span>
            {fileIcon(cur.title, false)} <b>{cur.title}</b>
          </span>
          <span className="row">
            {cur.taskId && p.get('tasks', cur.taskId) && (
              <button className="btn btn--sm btn--ghost" onClick={() => nav.openTask(cur.taskId!)}>
                Task
              </button>
            )}
            <button className="btn btn--sm" onClick={() => open(cur)}>
              Open ↗
            </button>
          </span>
        </div>
        {err && <p className="widget__error">{err}</p>}
        {cur.meta?.folder ? <p className="dim small">A folder: open it to see inside.</p> : <OutputPreview key={cur.id} output={asOutput(cur)} src={src} />}
      </div>
    </div>
  )
}
