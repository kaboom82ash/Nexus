import { useEffect, useState } from 'react'
import { store, usePlanner } from '../store'
import { fileIcon, localPreviewUrl, openLocal, readTextFile, type FileEntry } from '../files'
import { ProjectFiles } from './ProjectFiles'
import { errorText } from '../ui'
import type { FileSource, Task, TaskOutput } from '../types'

/**
 * The file a task's outcome goes into: what done looks like, the file itself
 * (a link, or a file in one of the project's folders) and a preview.
 * Only the reference is stored; the preview is read on the spot and never saved.
 */

const IMG = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i
const PDF = /\.pdf$/i
const TEXT = /\.(md|markdown|txt|csv|tsv|json|ya?ml|xml|log|ini|toml|html?)$/i
const TEXT_PREVIEW_CHARS = 6000

/** A Google Drive / Docs link turned into its embeddable preview, or null. */
export function drivePreviewUrl(url: string): string | null {
  const docs = url.match(/docs\.google\.com\/(document|spreadsheets|presentation|drawings)\/d\/([\w-]+)/)
  if (docs) return `https://docs.google.com/${docs[1]}/d/${docs[2]}/preview`
  const file = url.match(/drive\.google\.com\/file\/d\/([\w-]+)/) ?? url.match(/drive\.google\.com\/open\?id=([\w-]+)/)
  if (file) return `https://drive.google.com/file/d/${file[1]}/preview`
  return null
}

function guessMime(name: string, mime?: string | null): string {
  if (mime) return mime
  if (IMG.test(name)) return 'image/' + (name.split('.').pop()!.toLowerCase().replace('jpg', 'jpeg').replace('svg', 'svg+xml'))
  if (PDF.test(name)) return 'application/pdf'
  if (TEXT.test(name)) return 'text/plain'
  return ''
}

export function outputLabel(o: TaskOutput | null | undefined): string {
  if (!o) return ''
  return o.name || o.url || o.expected || ''
}

export const hasOutputFile = (o: TaskOutput | null | undefined) => !!(o && (o.url || (o.sourceId && o.ref)))

type Preview =
  | { kind: 'frame'; url: string }
  | { kind: 'image'; url: string }
  | { kind: 'text'; text: string; cut: boolean }
  | { kind: 'none'; why: string }

function OutputPreview({ output, src }: { output: TaskOutput; src: FileSource | undefined }) {
  const [state, setState] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const name = output.name ?? ''

  const remote = (): Preview => {
    const url = output.url ?? ''
    if (src?.kind === 'gdrive' && output.ref && !output.ref.startsWith('mock')) return { kind: 'frame', url: `https://drive.google.com/file/d/${output.ref}/preview` }
    const drive = drivePreviewUrl(url)
    if (drive) return { kind: 'frame', url: drive }
    if (IMG.test(url) || IMG.test(name)) return { kind: 'image', url }
    if (PDF.test(url) || PDF.test(name)) return { kind: 'frame', url }
    return { kind: 'none', why: 'This kind of link has no preview here. Use Open to see it.' }
  }

  const loadLocal = async (interactive: boolean) => {
    if (!src || !output.ref) return
    setBusy(true)
    try {
      const mime = guessMime(name, output.mime)
      if (/^text\//.test(mime) || TEXT.test(name)) {
        const text = await readTextFile(src, output.ref)
        setState({ kind: 'text', text: text.slice(0, TEXT_PREVIEW_CHARS), cut: text.length > TEXT_PREVIEW_CHARS })
        return
      }
      const entry: FileEntry = { key: output.ref, source: 'local', sourceId: src.id, name, ref: output.ref, mimeType: mime, size: null, modified: null, url: null, isFolder: false }
      const url = await localPreviewUrl(src, entry)
      if (!url) setState({ kind: 'none', why: src.ref.startsWith('path:') ? 'Previews of images and PDFs work in the browser version. Use Open.' : 'Only images, PDFs and text files have a preview. Use Open.' })
      else setState(mime.startsWith('image/') ? { kind: 'image', url } : { kind: 'frame', url })
    } catch (e) {
      setState(interactive ? { kind: 'none', why: errorText(e) } : null)
    } finally {
      setBusy(false)
    }
  }

  const key = `${output.url}|${output.sourceId}|${output.ref}`
  useEffect(() => {
    setState(null)
    if (output.url && !(src?.kind === 'local')) setState(remote())
    else if (src?.kind === 'local') void loadLocal(false) // works without a prompt when access was already given
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => {
    if (state && (state.kind === 'frame' || state.kind === 'image') && state.url.startsWith('blob:')) URL.revokeObjectURL(state.url)
  }, [state])

  if (!state) {
    return (
      <div className="outprev outprev--empty">
        {src?.kind === 'local' ? (
          <button className="btn btn--sm" disabled={busy} onClick={() => loadLocal(true)}>
            {busy ? 'Loading…' : '👁 Load preview'}
          </button>
        ) : (
          <span className="dim small">No preview.</span>
        )}
      </div>
    )
  }
  if (state.kind === 'frame') return <iframe className="outprev outprev--frame" src={state.url} title={`Preview of ${name || 'output'}`} sandbox="allow-scripts allow-same-origin allow-popups" />
  if (state.kind === 'image') return <div className="outprev outprev--img"><img src={state.url} alt={name || 'Output preview'} /></div>
  if (state.kind === 'text')
    return (
      <pre className="outprev outprev--text">
        {state.text}
        {state.cut && '\n…'}
      </pre>
    )
  return <div className="outprev outprev--empty dim small">{state.why}</div>
}

export function TaskOutputCard({ task }: { task: Task }) {
  const p = usePlanner()
  const o = task.output ?? {}
  const [mode, setMode] = useState<'none' | 'link' | 'folder'>('none')
  const [link, setLink] = useState('')
  const [showPrev, setShowPrev] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const src = o.sourceId ? p.get('fileSources', o.sourceId) : undefined
  const hasFile = hasOutputFile(o)
  const hasFolders = p.list('fileSources').some((s) => s.projectId === task.projectId)

  const save = (next: TaskOutput | null, label: string) => {
    const clean = next && Object.values(next).some((v) => v != null && v !== '') ? next : null
    store.patch('tasks', task.id, { output: clean }, label)
  }
  const attachLink = () => {
    const url = link.trim()
    if (!url) return
    if (!/^https?:\/\//i.test(url)) {
      setErr('Paste a full link starting with https://')
      return
    }
    const guessed = decodeURIComponent(url.split(/[?#]/)[0].split('/').filter(Boolean).pop() ?? '')
    save({ ...o, url, sourceId: null, ref: null, mime: null, name: o.name || (/\.\w{2,5}$/.test(guessed) ? guessed : o.name ?? null), attachedAt: new Date().toISOString() }, 'Attached output file')
    setLink('')
    setMode('none')
    setErr(null)
  }
  const pick = (f: FileEntry, s: FileSource) => {
    save({ ...o, name: f.name, url: s.kind === 'local' ? null : f.url, sourceId: s.id, ref: f.ref, mime: f.mimeType || null, attachedAt: new Date().toISOString() }, 'Attached output file')
    setMode('none')
  }
  const open = async () => {
    setErr(null)
    try {
      if (src?.kind === 'local' && o.ref) {
        await openLocal(src, { key: o.ref, source: 'local', sourceId: src.id, name: o.name ?? '', ref: o.ref, mimeType: o.mime ?? '', size: null, modified: null, url: null, isFolder: false })
      } else if (o.url) window.open(o.url, '_blank', 'noopener')
    } catch (e) {
      setErr(errorText(e))
    }
  }

  return (
    <div className="tout">
      <label className="tout__field">
        <span>What done looks like</span>
        <input
          key={`exp-${task.id}`}
          defaultValue={o.expected ?? ''}
          placeholder="e.g. Signed Q4 report (PDF) in the Finance folder"
          onBlur={(e) => e.target.value.trim() !== (o.expected ?? '') && save({ ...o, expected: e.target.value.trim() || null }, 'Set expected outcome')}
        />
      </label>
      <label className="tout__field">
        <span>Output file name</span>
        <input
          key={`name-${task.id}-${o.attachedAt ?? ''}`}
          defaultValue={o.name ?? ''}
          placeholder="e.g. Q4 report.pdf"
          onBlur={(e) => e.target.value.trim() !== (o.name ?? '') && save({ ...o, name: e.target.value.trim() || null }, 'Named output file')}
        />
      </label>

      {hasFile ? (
        <div className="tout__file">
          <span className="tout__icon">{fileIcon(o.name || o.url || '', false)}</span>
          <span className="tout__name" title={o.url ?? o.ref ?? ''}>
            {o.name || o.url}
            <span className="dim small">
              {' '}
              · {src ? `in ${src.label || src.kind}` : 'link'}
              {o.attachedAt ? ` · attached ${new Date(o.attachedAt).toLocaleDateString()}` : ''}
            </span>
          </span>
          <button className="btn btn--sm" onClick={open}>
            ↗ Open
          </button>
          <button className="btn btn--sm" onClick={() => setShowPrev(!showPrev)} aria-expanded={showPrev}>
            {showPrev ? 'Hide preview' : '👁 Preview'}
          </button>
          <button className="icon-btn" title="Remove the file (keeps the name and outcome)" onClick={() => save({ ...o, url: null, sourceId: null, ref: null, mime: null, attachedAt: null }, 'Removed output file')}>
            ✕
          </button>
        </div>
      ) : (
        <div className="row wrap">
          <span className="dim small">{o.name ? `“${o.name}” is not attached yet.` : 'No file attached yet.'}</span>
          <button className={`btn btn--sm ${mode === 'link' ? 'btn--primary' : ''}`} onClick={() => setMode(mode === 'link' ? 'none' : 'link')}>
            🔗 Paste a link
          </button>
          <button className={`btn btn--sm ${mode === 'folder' ? 'btn--primary' : ''}`} onClick={() => setMode(mode === 'folder' ? 'none' : 'folder')} disabled={!hasFolders} title={hasFolders ? '' : 'Connect a folder on the project dashboard first'}>
            📁 Pick from project folders
          </button>
        </div>
      )}

      {mode === 'link' && !hasFile && (
        <div className="row">
          <input
            autoFocus
            className="grow"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && attachLink()}
            placeholder="https://docs.google.com/… or any file link"
          />
          <button className="btn btn--sm btn--primary" onClick={attachLink}>
            Attach
          </button>
        </div>
      )}
      {mode === 'folder' && !hasFile && (
        <div className="tout__picker">
          <p className="settings__hint">Click a file to make it this task’s output.</p>
          <ProjectFiles projectId={task.projectId} compact onPick={pick} />
        </div>
      )}
      {err && <p className="widget__error">{err}</p>}
      {hasFile && showPrev && <OutputPreview output={o} src={src} />}
    </div>
  )
}
