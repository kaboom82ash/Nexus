import { useState } from 'react'
import { usePlanner } from '../store'
import { folderRefEntries, openFolderRef, openFolderRefChild, canPickLocalFile, canPickLocalFolder, fileIcon, formatSize, oneDriveChildren, oneDriveMock, pickLocalFile, pickLocalFolder, type CloudItem } from '../files'
import { driveListFolder, driveSearch, googleMock, GoogleAuthNeeded } from '../google'
import { ProjectFiles } from './ProjectFiles'
import { errorText, useAsync } from '../ui'
import type { FileSource, LinkedItem } from '../types'

/** What a picked file becomes: a linked item without its owner fields. */
export type PickedFile = Pick<LinkedItem, 'kind' | 'source' | 'externalId' | 'title' | 'url' | 'meta'>

export type LinkMode = 'project' | 'local' | 'gdrive' | 'onedrive' | 'url'
const MODES: { value: LinkMode; icon: string; label: string }[] = [
  { value: 'project', icon: '📁', label: 'Project folders' },
  { value: 'local', icon: '💻', label: 'This computer' },
  { value: 'gdrive', icon: '🟢', label: 'Google Drive' },
  { value: 'onedrive', icon: '☁️', label: 'OneDrive' },
  { value: 'url', icon: '🔗', label: 'Web link' },
]

function AuthNote({ error, retry, what }: { error: unknown; retry: () => void; what: string }) {
  if (!error) return null
  if (error instanceof GoogleAuthNeeded)
    return (
      <p className="settings__hint">
        {what} is not connected.{' '}
        <button className="btn btn--sm btn--primary" onClick={retry}>
          Connect
        </button>
      </p>
    )
  return (
    <p className="widget__error">
      {errorText(error)}{' '}
      <button className="btn btn--sm" onClick={retry}>
        Try again
      </button>
    </p>
  )
}

/**
 * Link one file from anywhere: the project's connected folders, a file on this
 * computer, Google Drive, OneDrive or a web link. Only the reference is kept.
 */
export function LinkFilePicker({ projectId, onPick, modes, folders = false }: { projectId: string; onPick: (f: PickedFile) => void; modes?: LinkMode[]; folders?: boolean }) {
  const p = usePlanner()
  const sources = p.list('fileSources').filter((s) => s.projectId === projectId)
  const hasFolders = sources.length > 0
  const shown = MODES.filter((m) => !modes || modes.includes(m.value))
  const [mode, setMode] = useState<LinkMode>(hasFolders && shown.some((m) => m.value === 'project') ? 'project' : shown[0].value)
  const [err, setErr] = useState<string | null>(null)
  const [url, setUrl] = useState('')

  return (
    <div className="linkfile">
      <div className="linkfile__modes" role="tablist">
        {shown.map((m) => (
          <button key={m.value} role="tab" aria-selected={mode === m.value} className={`linkfile__mode ${mode === m.value ? 'is-on' : ''}`} onClick={() => setMode(m.value)}>
            <span className="linkfile__icon">{m.icon}</span>
            {m.label}
          </button>
        ))}
      </div>
      {mode === 'project' &&
        (hasFolders ? (
          <div className="linkfile__body">
            {folders && (
              <div className="row wrap linkfile__folders">
                <span className="small dim">Link a whole folder:</span>
                {sources.map((src) => (
                  <button key={src.id} className="chip chip--btn" onClick={() => onPick(sourceFolder(src))}>
                    📁 {src.label}
                  </button>
                ))}
              </div>
            )}
            <ProjectFiles
              projectId={projectId}
              compact
              onPick={(f, src) =>
                onPick({
                  kind: 'file',
                  source: f.source,
                  externalId: f.ref,
                  title: f.name,
                  url: f.url ?? '',
                  meta: { sourceId: src.id, size: f.size, modified: f.modified, mimeType: f.mimeType },
                })
              }
            />
          </div>
        ) : (
          <p className="settings__hint">No folders connected to this project yet. Connect one in the project’s Files tile, or pick a single file from the other tabs.</p>
        ))}
      {mode === 'local' && (
        <div className="linkfile__body">
          <button
            className="btn btn--primary"
            disabled={!canPickLocalFile()}
            onClick={async () => {
              setErr(null)
              try {
                const f = await pickLocalFile()
                if (f) onPick({ kind: 'file', source: 'local', externalId: f.ref, title: f.name, url: '', meta: { mimeType: f.mime, size: f.size, device: true } })
              } catch (e) {
                if ((e as Error)?.name !== 'AbortError') setErr(errorText(e))
              }
            }}
          >
            💻 Choose a file…
          </button>
          {folders && (
            <button
              className="btn"
              disabled={!canPickLocalFolder()}
              onClick={async () => {
                setErr(null)
                try {
                  const f = await pickLocalFolder('read')
                  if (f) onPick({ kind: 'file', source: 'local', externalId: f.ref, title: f.label, url: '', meta: { folder: true, device: true } })
                } catch (e) {
                  if ((e as Error)?.name !== 'AbortError') setErr(errorText(e))
                }
              }}
            >
              📁 Choose a folder…
            </button>
          )}
          <p className="settings__hint">
            {canPickLocalFile()
              ? `The ${folders ? 'file or folder' : 'file'} stays on this computer; only a pointer to it is saved, so it opens on this computer only.`
              : 'Needs Chrome or Edge. Or connect the folder it is in to the project.'}
          </p>
        </div>
      )}
      {mode === 'gdrive' && <DriveFiles onPick={onPick} folders={folders} />}
      {mode === 'onedrive' && <OneDriveFiles onPick={onPick} folders={folders} />}
      {mode === 'url' && (
        <div className="row linkfile__body">
          <input className="grow" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && /^https?:\/\//.test(url) && (onPick(webLink(url)), setUrl(''))} />
          <button
            className="btn btn--sm btn--primary"
            disabled={!/^https?:\/\//.test(url)}
            onClick={() => {
              onPick(webLink(url))
              setUrl('')
            }}
          >
            Add
          </button>
        </div>
      )}
      {err && <p className="widget__error">{err}</p>}
    </div>
  )
}

export function webLink(url: string, title?: string): PickedFile {
  const name = decodeURIComponent(url.split(/[?#]/)[0].split('/').filter(Boolean).pop() ?? '')
  const isFile = /\.\w{2,5}$/.test(name) && !/\.(html?|php|aspx?)$/i.test(name)
  return { kind: isFile ? 'file' : 'url', source: 'web', externalId: url, title: title || (isFile ? name : url.replace(/^https?:\/\//, '').slice(0, 70)), url, meta: {} }
}

function DriveFiles({ onPick, folders }: { onPick: (f: PickedFile) => void; folders: boolean }) {
  const [q, setQ] = useState('')
  const [want, setWant] = useState<'files' | 'folders'>('files')
  const [interactive, setInteractive] = useState(false)
  const res = useAsync(() => driveSearch(q, want === 'folders', interactive), [q, want, interactive])
  const list = res.data?.filter((f) => (want === 'folders' ? f.isFolder : !f.isFolder))
  return (
    <div className="linkfile__body">
      <div className="row">
        <input className="grow" placeholder={`Search Google Drive ${want} by name — Enter`} onKeyDown={(e) => e.key === 'Enter' && setQ((e.target as HTMLInputElement).value)} />
        {folders && (
          <div className="pl-seg pl-seg--sm">
            <button className={`pl-seg__btn ${want === 'files' ? 'is-on' : ''}`} onClick={() => setWant('files')}>Files</button>
            <button className={`pl-seg__btn ${want === 'folders' ? 'is-on' : ''}`} onClick={() => setWant('folders')}>Folders</button>
          </div>
        )}
      </div>
      {googleMock() && <p className="settings__hint">Sample files until a Google Client ID is set.</p>}
      <AuthNote error={res.error} retry={() => setInteractive(true)} what="Google Drive" />
      {res.loading && <p className="settings__hint">Searching…</p>}
      <div className="pickerlist">
        {list?.map((f) => (
            <button key={f.id} className="pickerlist__item" onClick={() => onPick({ kind: 'file', source: 'gdrive', externalId: f.id, title: f.name, url: f.url || (f.isFolder ? `https://drive.google.com/drive/folders/${f.id}` : ''), meta: { mimeType: f.mimeType, size: f.size, modified: f.modifiedTime, ...(f.isFolder ? { folder: true } : {}) } })}>
              {fileIcon(f.name, f.isFolder)} {f.name}
              <span className="dim small"> {new Date(f.modifiedTime).toLocaleDateString()}</span>
            </button>
          ))}
        {list && list.length === 0 && <p className="dim small">No {want} found.</p>}
      </div>
    </div>
  )
}

function OneDriveFiles({ onPick, folders }: { onPick: (f: PickedFile) => void; folders: boolean }) {
  const [path, setPath] = useState<{ id: string | null; name: string; url?: string | null }[]>([{ id: null, name: 'OneDrive' }])
  const pickFolder = (id: string, name: string, url?: string | null) => onPick({ kind: 'file', source: 'onedrive', externalId: id, title: name, url: url ?? '', meta: { folder: true } })
  const [interactive, setInteractive] = useState(false)
  const cur = path[path.length - 1]
  const res = useAsync<CloudItem[]>(() => oneDriveChildren(cur.id, interactive), [cur.id, interactive])
  return (
    <div className="linkfile__body">
      <div className="small dim linkfile__crumbs">
        {path.map((c, i) => (
          <span key={i}>
            {i > 0 && ' › '}
            <button className="linkbtn small" onClick={() => setPath(path.slice(0, i + 1))}>
              {c.name}
            </button>
          </span>
        ))}
        {folders && cur.id && (
          <button className="btn btn--sm linkfile__here" onClick={() => pickFolder(cur.id!, cur.name, cur.url)}>
            📁 Link this folder
          </button>
        )}
      </div>
      {oneDriveMock() && <p className="settings__hint">Sample files until a Microsoft Client ID is set.</p>}
      {res.error ? (
        <p className="settings__hint">
          {errorText(res.error)}{' '}
          <button className="btn btn--sm btn--primary" onClick={() => setInteractive(true)}>
            Sign in to OneDrive
          </button>
        </p>
      ) : null}
      {res.loading && <p className="settings__hint">Loading…</p>}
      <div className="pickerlist">
        {res.data?.map((i) => (
          <div key={i.id} className="pickerlist__row">
          <button
            className="pickerlist__item"
            onClick={() =>
              i.isFolder
                ? setPath([...path, { id: i.id, name: i.name, url: i.url }])
                : onPick({ kind: 'file', source: 'onedrive', externalId: i.id, title: i.name, url: i.url ?? '', meta: { mimeType: i.mimeType, size: i.size, modified: i.modified } })
            }
          >
            {fileIcon(i.name, i.isFolder)} {i.name}
            <span className="dim small"> {i.isFolder ? '›' : formatSize(i.size)}</span>
          </button>
          {folders && i.isFolder && (
            <button className="btn btn--sm" title="Link this folder" onClick={() => pickFolder(i.id, i.name, i.url)}>
              Link
            </button>
          )}
          </div>
        ))}
      </div>
    </div>
  )
}

/** A project's connected folder, as a link to the whole folder. */
export function sourceFolder(src: FileSource): PickedFile {
  return {
    kind: 'file',
    source: src.kind,
    externalId: src.ref,
    title: src.label,
    url: src.kind === 'gdrive' && !src.ref.startsWith('mock') ? `https://drive.google.com/drive/folders/${src.ref}` : '',
    meta: { folder: true, sourceId: src.id },
  }
}

interface PeekItem {
  name: string
  isFolder: boolean
  url: string | null
  size: number | null
}

/** What is inside a linked folder, one level, with each file one click away. */
export function FolderPeek({ link }: { link: Pick<LinkedItem, 'source' | 'externalId' | 'url'> }) {
  const [interactive, setInteractive] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const res = useAsync<PeekItem[]>(async () => {
    if (link.source === 'gdrive') return (await driveListFolder(link.externalId, interactive)).map((f) => ({ name: f.name, isFolder: f.isFolder, url: f.url, size: f.size }))
    if (link.source === 'onedrive') return (await oneDriveChildren(link.externalId, interactive)).map((f) => ({ name: f.name, isFolder: f.isFolder, url: f.url ?? null, size: f.size }))
    return (await folderRefEntries(link.externalId, interactive)).map((f) => ({ ...f, url: null }))
  }, [link.externalId, interactive])
  const local = link.source === 'local'
  return (
    <div className="folderpeek">
      <div className="row wrap small">
        {link.url && (
          <a className="btn btn--sm" href={link.url} target="_blank" rel="noreferrer">
            Open in {link.source === 'gdrive' ? 'Google Drive' : link.source === 'onedrive' ? 'OneDrive' : 'browser'} ↗
          </a>
        )}
        {local && link.externalId.startsWith('path:') && (
          <button className="btn btn--sm" onClick={() => openFolderRef(link.externalId).catch((e) => setErr(errorText(e)))}>
            Open folder
          </button>
        )}
      </div>
      {res.loading && <p className="dim small">Loading…</p>}
      {res.error ? (
        <p className="settings__hint">
          {errorText(res.error)}{' '}
          <button className="btn btn--sm btn--primary" onClick={() => setInteractive(true)}>
            {local ? 'Allow access' : 'Connect'}
          </button>
        </p>
      ) : null}
      {err && <p className="widget__error">{err}</p>}
      {res.data && res.data.length === 0 && <p className="dim small">This folder is empty.</p>}
      <div className="pickerlist">
        {res.data?.slice(0, 40).map((i) => (
          <button
            key={i.name}
            className="pickerlist__item"
            disabled={local && i.isFolder}
            onClick={() => {
              setErr(null)
              if (i.url) window.open(i.url, '_blank', 'noopener')
              else if (local && !i.isFolder) openFolderRefChild(link.externalId, i.name).catch((e) => setErr(errorText(e)))
            }}
          >
            {fileIcon(i.name, i.isFolder)} {i.name}
            {!i.isFolder && i.size != null && <span className="dim small"> {formatSize(i.size)}</span>}
          </button>
        ))}
        {res.data && res.data.length > 40 && <p className="dim small">and {res.data.length - 40} more</p>}
      </div>
    </div>
  )
}
