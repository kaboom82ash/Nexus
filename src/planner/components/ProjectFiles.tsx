import { useEffect, useMemo, useState } from 'react'
import { store, newId, usePlanner } from '../store'
import {
  canPickLocalFolder,
  desktop,
  fileIcon,
  FolderOnOtherDevice,
  FolderPermissionNeeded,
  formatSize,
  listSource,
  localPreviewUrl,
  oneDriveChildren,
  oneDriveMock,
  openLocal,
  openLocalFolder,
  pickLocalFolder,
  sourceIsSample,
  type CloudItem,
  type FileEntry,
} from '../files'
import { driveSearch, googleMock, GoogleAuthNeeded, type DriveFile } from '../google'
import { errorText } from '../ui'
import { Modal } from '../../components/Modal'
import type { FileSource, FileSourceKind } from '../types'

export const FILE_MIME = 'application/x-nexus-file'

const KIND_LABEL: Record<FileSourceKind, string> = {
  local: 'This computer',
  onedrive: 'OneDrive',
  gdrive: 'Google Drive',
}
const KIND_BADGE: Record<FileSourceKind, string> = { local: '💻', onedrive: '☁️', gdrive: '🟢' }

interface SourceState {
  entries: FileEntry[]
  error: unknown
  loading: boolean
  path: string
}

/** Connect a folder for a project (local / OneDrive / Google Drive). */
function ConnectSource({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const [kind, setKind] = useState<FileSourceKind | null>(null)
  const [error, setError] = useState<string | null>(null)
  const save = (k: FileSourceKind, ref: string, label: string) => {
    store.put(
      'fileSources',
      { id: newId(), updatedAt: new Date().toISOString(), projectId, kind: k, ref, label },
      `Connected ${KIND_LABEL[k]} folder`,
    )
    onDone()
  }

  return (
    <Modal onClose={onDone}>
      <div className="settings">
        <h3 className="settings__title">Connect a files folder</h3>
        {!kind && (
          <div className="sourcepick">
            <button
              className="sourcepick__btn"
              onClick={async () => {
                setError(null)
                try {
                  const r = await pickLocalFolder()
                  if (r) save('local', r.ref, r.label)
                } catch (e) {
                  if ((e as Error)?.name !== 'AbortError') setError(errorText(e))
                }
              }}
              disabled={!canPickLocalFolder()}
            >
              <span>💻</span>
              <b>Folder on this computer</b>
              <small>
                {desktop()
                  ? 'Choose the project folder (e.g. on your Desktop).'
                  : canPickLocalFolder()
                    ? 'Chrome / Edge will ask once for read access.'
                    : 'Needs Chrome, Edge or the Nexus desktop app.'}
              </small>
            </button>
            <button className="sourcepick__btn" onClick={() => setKind('onedrive')}>
              <span>☁️</span>
              <b>OneDrive folder</b>
              <small>{oneDriveMock() ? 'Sample files until a Microsoft Client ID is set.' : 'Sign in with Microsoft, read-only.'}</small>
            </button>
            <button className="sourcepick__btn" onClick={() => setKind('gdrive')}>
              <span>🟢</span>
              <b>Google Drive folder</b>
              <small>{googleMock() ? 'Sample files until a Google Client ID is set.' : 'Uses your Google sign-in, read-only.'}</small>
            </button>
          </div>
        )}
        {kind === 'onedrive' && <OneDrivePicker onPick={(id, name) => save('onedrive', id, name)} />}
        {kind === 'gdrive' && <DrivePicker onPick={(id, name) => save('gdrive', id, name)} />}
        {error && <p className="widget__error">{error}</p>}
        <div className="settings__actions">
          {kind && (
            <button className="btn" onClick={() => setKind(null)}>
              Back
            </button>
          )}
          <button className="btn" onClick={onDone}>
            Cancel
          </button>
        </div>
      </div>
    </Modal>
  )
}

function OneDrivePicker({ onPick }: { onPick: (id: string, name: string) => void }) {
  const [trail, setTrail] = useState<{ id: string | null; name: string }[]>([{ id: null, name: 'OneDrive' }])
  const [items, setItems] = useState<CloudItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const cur = trail[trail.length - 1]
  const load = async (interactive: boolean) => {
    setError(null)
    try {
      setItems(await oneDriveChildren(cur.id, interactive))
    } catch (e) {
      setError(errorText(e))
    }
  }
  useEffect(() => {
    void load(false)
  }, [cur.id]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div>
      <div className="crumbs">
        {trail.map((t, i) => (
          <button key={i} className="crumbs__item" onClick={() => setTrail(trail.slice(0, i + 1))}>
            {t.name}
          </button>
        ))}
      </div>
      {error && (
        <p className="settings__hint">
          {error}{' '}
          <button className="btn btn--sm btn--primary" onClick={() => load(true)}>
            Sign in to OneDrive
          </button>
        </p>
      )}
      <div className="pickerlist">
        {items
          ?.filter((i) => i.isFolder)
          .map((i) => (
            <button key={i.id} className="pickerlist__item" onClick={() => setTrail([...trail, { id: i.id, name: i.name }])}>
              📁 {i.name}
            </button>
          ))}
        {items && !items.some((i) => i.isFolder) && <p className="settings__hint">No sub-folders here.</p>}
      </div>
      <button className="btn btn--primary" disabled={!cur.id && !oneDriveMock()} onClick={() => onPick(cur.id ?? 'mock-root', cur.name)}>
        Use “{cur.name}”
      </button>
    </div>
  )
}

function DrivePicker({ onPick }: { onPick: (id: string, name: string) => void }) {
  const [q, setQ] = useState('')
  const [items, setItems] = useState<DriveFile[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const search = async (interactive: boolean) => {
    setError(null)
    try {
      setItems(await driveSearch(q, true, interactive))
    } catch (e) {
      setError(e)
    }
  }
  useEffect(() => {
    void search(false)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div>
      <div className="row">
        <input className="grow" placeholder="Folder name" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search(false)} />
        <button className="btn" onClick={() => search(true)}>
          Search
        </button>
      </div>
      {error instanceof GoogleAuthNeeded ? (
        <p className="settings__hint">
          Google Drive is not connected.{' '}
          <button className="btn btn--sm btn--primary" onClick={() => search(true)}>
            Connect Google Drive
          </button>
        </p>
      ) : error ? (
        <p className="widget__error">{errorText(error)}</p>
      ) : null}
      <div className="pickerlist">
        {items?.map((f) => (
          <button key={f.id} className="pickerlist__item" onClick={() => onPick(f.id, f.name)}>
            📁 {f.name}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * Merged file list for a project: every connected source, pinned files on top,
 * search, sort, folder browsing, previews, open-in-app.
 * With `onPick`, clicking a file picks it (used to link files to a task).
 */
export function ProjectFiles({
  projectId,
  compact = false,
  onPick,
}: {
  projectId: string
  compact?: boolean
  onPick?: (f: FileEntry, src: FileSource) => void
}) {
  const p = usePlanner()
  const sources = p.list('fileSources').filter((s) => s.projectId === projectId)
  const [state, setState] = useState<Record<string, SourceState>>({})
  const [connecting, setConnecting] = useState(false)
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<'recent' | 'name'>('recent')
  const [preview, setPreview] = useState<{ url: string; name: string; type: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const pinned = p.list('links').filter((l) => l.projectId === projectId && !l.taskId && l.kind === 'file' && l.pinned)

  const load = async (src: FileSource, interactive = false, path?: string) => {
    const sub = path ?? state[src.id]?.path ?? ''
    setState((s) => ({ ...s, [src.id]: { entries: s[src.id]?.entries ?? [], error: null, loading: true, path: sub } }))
    try {
      const entries = await listSource(src, interactive, sub)
      setState((s) => ({ ...s, [src.id]: { entries, error: null, loading: false, path: sub } }))
    } catch (error) {
      setState((s) => ({ ...s, [src.id]: { entries: [], error, loading: false, path: sub } }))
    }
  }

  const sourceKey = sources.map((s) => s.id + s.ref).join('|')
  useEffect(() => {
    for (const s of sources) void load(s, false, '')
  }, [sourceKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const merged = useMemo(() => {
    const all: { f: FileEntry; src: FileSource }[] = []
    for (const src of sources) for (const f of state[src.id]?.entries ?? []) all.push({ f, src })
    const term = q.trim().toLowerCase()
    return all
      .filter(({ f }) => !term || f.name.toLowerCase().includes(term))
      .sort((a, b) => {
        if (a.f.isFolder !== b.f.isFolder) return a.f.isFolder ? -1 : 1
        if (sort === 'name') return a.f.name.localeCompare(b.f.name)
        return (b.f.modified ?? '').localeCompare(a.f.modified ?? '')
      })
  }, [state, q, sort, sourceKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const open = async (f: FileEntry, src: FileSource) => {
    setErr(null)
    try {
      if (f.isFolder) {
        const path = src.kind === 'local' ? (src.ref.startsWith('path:') ? f.ref.slice(src.ref.length - 5 + 1) : f.ref) : f.ref
        await load(src, false, path)
        return
      }
      if (onPick) return onPick(f, src)
      if (src.kind === 'local') await openLocal(src, f)
      else if (f.url) window.open(f.url, '_blank', 'noopener')
    } catch (e) {
      setErr(errorText(e))
    }
  }

  const pin = (f: FileEntry, src: FileSource) => {
    const existing = p.list('links').find((l) => l.projectId === projectId && !l.taskId && l.externalId === f.ref && l.kind === 'file')
    if (existing) store.patch('links', existing.id, { pinned: !existing.pinned }, existing.pinned ? 'Unpinned file' : 'Pinned file')
    else
      store.put(
        'links',
        {
          id: newId(),
          updatedAt: new Date().toISOString(),
          taskId: null,
          projectId,
          kind: 'file',
          source: f.source,
          externalId: f.ref,
          title: f.name,
          url: f.url ?? '',
          meta: { sourceId: src.id, size: f.size, modified: f.modified, mimeType: f.mimeType },
          pinned: true,
        },
        'Pinned file',
      )
  }

  const showPreview = async (f: FileEntry, src: FileSource) => {
    try {
      const url = await localPreviewUrl(src, f)
      if (url) setPreview({ url, name: f.name, type: f.mimeType })
    } catch {
      /* no preview */
    }
  }

  return (
    <div className={`pfiles ${compact ? 'pfiles--compact' : ''}`}>
      {!compact && (
        <div className="pfiles__sources">
          {sources.map((src) => {
            const st = state[src.id]
            return (
              <span key={src.id} className="srcchip" title={KIND_LABEL[src.kind]}>
                {KIND_BADGE[src.kind]} {src.label || KIND_LABEL[src.kind]}
                {sourceIsSample(src) && <em> sample</em>}
                {st?.path && (
                  <button className="srcchip__btn" title="Back to top folder" onClick={() => load(src, false, '')}>
                    ⤴
                  </button>
                )}
                {src.kind === 'local' && desktop() && (
                  <button className="srcchip__btn" title="Open folder" onClick={() => openLocalFolder(src).catch((e) => setErr(errorText(e)))}>
                    ↗
                  </button>
                )}
                <button
                  className="srcchip__btn"
                  title="Disconnect"
                  onClick={() => confirm(`Disconnect “${src.label}”? Your files are not touched.`) && store.remove('fileSources', src.id, 'Disconnected folder')}
                >
                  ✕
                </button>
              </span>
            )
          })}
          <button className="btn btn--sm" onClick={() => setConnecting(true)}>
            + Connect folder
          </button>
        </div>
      )}

      {sources.length === 0 ? (
        <p className="settings__hint">
          No folders connected.{' '}
          {compact ? 'Connect one on the project dashboard.' : 'Connect this project’s desktop folder, OneDrive or Google Drive for one-click access.'}
        </p>
      ) : (
        <>
          {!compact && pinned.length > 0 && (
            <div className="pfiles__pinned">
              {pinned.map((l) => {
                const src = sources.find((s) => s.id === l.meta.sourceId)
                return (
                  <button
                    key={l.id}
                    className="pinchip"
                    onClick={() =>
                      src &&
                      open(
                        { key: l.id, source: l.source as FileSourceKind, sourceId: src.id, name: l.title, ref: l.externalId, mimeType: String(l.meta.mimeType ?? ''), size: null, modified: null, url: l.url || null, isFolder: false },
                        src,
                      )
                    }
                  >
                    📌 {fileIcon(l.title, false)} {l.title}
                  </button>
                )
              })}
            </div>
          )}
          <div className="row">
            <input className="grow" placeholder="Search files" value={q} onChange={(e) => setQ(e.target.value)} />
            <select value={sort} onChange={(e) => setSort(e.target.value as 'recent' | 'name')}>
              <option value="recent">Recent first</option>
              <option value="name">By name</option>
            </select>
          </div>
          {sources.map((src) => {
            const st = state[src.id]
            if (!st?.error) return null
            const perm = st.error instanceof FolderPermissionNeeded || st.error instanceof GoogleAuthNeeded
            return (
              <p key={src.id} className="settings__hint">
                {KIND_BADGE[src.kind]} {src.label}: {st.error instanceof FolderOnOtherDevice ? 'connected on another computer — reconnect it here.' : errorText(st.error)}{' '}
                {(perm || src.kind !== 'local') && (
                  <button className="btn btn--sm btn--primary" onClick={() => load(src, true)}>
                    Allow access
                  </button>
                )}
              </p>
            )
          })}
          {err && <p className="widget__error">{err}</p>}
          <div className="pfiles__list">
            {merged.map(({ f, src }) => (
              <div
                key={f.key}
                className="frow"
                draggable={!f.isFolder}
                onDragStart={(e) => {
                  e.dataTransfer.setData(FILE_MIME, JSON.stringify({ f, sourceId: src.id }))
                  e.dataTransfer.effectAllowed = 'link'
                }}
                onDoubleClick={() => open(f, src)}
                title={f.isFolder ? 'Open folder' : onPick ? 'Link this file' : 'Double-click to open · drag onto a task to link'}
              >
                <span className="frow__icon">{fileIcon(f.name, f.isFolder)}</span>
                <button className="frow__name" onClick={() => open(f, src)}>
                  {f.name}
                </button>
                <span className="frow__src" title={KIND_LABEL[src.kind]}>
                  {KIND_BADGE[src.kind]}
                </span>
                {!compact && <span className="frow__meta">{formatSize(f.size)}</span>}
                {!compact && <span className="frow__meta">{f.modified ? new Date(f.modified).toLocaleDateString() : ''}</span>}
                {!compact && !f.isFolder && src.kind === 'local' && /^(image\/|application\/pdf|text\/)/.test(f.mimeType) && (
                  <button className="icon-btn" title="Preview" onClick={() => showPreview(f, src)}>
                    👁
                  </button>
                )}
                {!compact && !f.isFolder && (
                  <button className="icon-btn" title="Pin" onClick={() => pin(f, src)}>
                    📌
                  </button>
                )}
              </div>
            ))}
            {merged.length === 0 && !Object.values(state).some((s) => s.loading) && <p className="settings__hint">No files.</p>}
          </div>
        </>
      )}
      {connecting && <ConnectSource projectId={projectId} onDone={() => setConnecting(false)} />}
      {preview && (
        <Modal
          onClose={() => {
            URL.revokeObjectURL(preview.url)
            setPreview(null)
          }}
        >
          <div className="preview">
            <h3 className="settings__title">{preview.name}</h3>
            {preview.type.startsWith('image/') ? (
              <img src={preview.url} alt={preview.name} />
            ) : (
              <iframe src={preview.url} title={preview.name} />
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}
