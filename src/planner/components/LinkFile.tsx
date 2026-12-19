import { useState } from 'react'
import { usePlanner } from '../store'
import { canPickLocalFile, fileIcon, formatSize, oneDriveChildren, oneDriveMock, pickLocalFile, type CloudItem } from '../files'
import { driveSearch, googleMock, GoogleAuthNeeded } from '../google'
import { ProjectFiles } from './ProjectFiles'
import { errorText, useAsync } from '../ui'
import type { LinkedItem } from '../types'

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
export function LinkFilePicker({ projectId, onPick, modes }: { projectId: string; onPick: (f: PickedFile) => void; modes?: LinkMode[] }) {
  const p = usePlanner()
  const hasFolders = p.list('fileSources').some((s) => s.projectId === projectId)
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
          <p className="settings__hint">
            {canPickLocalFile()
              ? 'The file stays on this computer; only a pointer to it is saved, so it opens on this computer only.'
              : 'Needs Chrome or Edge. Or connect the folder it is in to the project.'}
          </p>
        </div>
      )}
      {mode === 'gdrive' && <DriveFiles onPick={onPick} />}
      {mode === 'onedrive' && <OneDriveFiles onPick={onPick} />}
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

function DriveFiles({ onPick }: { onPick: (f: PickedFile) => void }) {
  const [q, setQ] = useState('')
  const [interactive, setInteractive] = useState(false)
  const res = useAsync(() => driveSearch(q, false, interactive), [q, interactive])
  return (
    <div className="linkfile__body">
      <input className="grow" placeholder="Search Google Drive by name — Enter" onKeyDown={(e) => e.key === 'Enter' && setQ((e.target as HTMLInputElement).value)} />
      {googleMock() && <p className="settings__hint">Sample files until a Google Client ID is set.</p>}
      <AuthNote error={res.error} retry={() => setInteractive(true)} what="Google Drive" />
      {res.loading && <p className="settings__hint">Searching…</p>}
      <div className="pickerlist">
        {res.data
          ?.filter((f) => !f.isFolder)
          .map((f) => (
            <button key={f.id} className="pickerlist__item" onClick={() => onPick({ kind: 'file', source: 'gdrive', externalId: f.id, title: f.name, url: f.url, meta: { mimeType: f.mimeType, size: f.size, modified: f.modifiedTime } })}>
              {fileIcon(f.name, false)} {f.name}
              <span className="dim small"> {new Date(f.modifiedTime).toLocaleDateString()}</span>
            </button>
          ))}
        {res.data && res.data.filter((f) => !f.isFolder).length === 0 && <p className="dim small">No files found.</p>}
      </div>
    </div>
  )
}

function OneDriveFiles({ onPick }: { onPick: (f: PickedFile) => void }) {
  const [path, setPath] = useState<{ id: string | null; name: string }[]>([{ id: null, name: 'OneDrive' }])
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
          <button
            key={i.id}
            className="pickerlist__item"
            onClick={() =>
              i.isFolder
                ? setPath([...path, { id: i.id, name: i.name }])
                : onPick({ kind: 'file', source: 'onedrive', externalId: i.id, title: i.name, url: i.url ?? '', meta: { mimeType: i.mimeType, size: i.size, modified: i.modified } })
            }
          >
            {fileIcon(i.name, i.isFolder)} {i.name}
            <span className="dim small"> {i.isFolder ? '›' : formatSize(i.size)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
