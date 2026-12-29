import { useState } from 'react'
import { store, usePlanner } from '../store'
import { openLocal, openLocalFileRef } from '../files'
import { createRecord, recordFolderOf, writableFolders } from '../routineRecords'
import { LinkFilePicker, type PickedFile } from './LinkFile'
import { errorText, useNav } from '../ui'
import type { RoutineCheck, RoutineItem, TaskOutput } from '../types'

/** Open a file reference (a file on this computer, in a project folder, or a link). */
export async function openFileRef(f: TaskOutput) {
  if (f.ref?.startsWith('f:')) return openLocalFileRef(f.ref)
  const src = f.sourceId ? store.get('fileSources', f.sourceId) : undefined
  if (src?.kind === 'local' && f.ref) return openLocal(src, { key: f.ref, source: 'local', sourceId: src.id, name: f.name ?? '', ref: f.ref, mimeType: f.mime ?? '', size: null, modified: null, url: null, isFolder: false })
  if (f.url) window.open(f.url, '_blank', 'noopener')
}

/** This instance's record: open it, or make it from the template. */
export function RecordButton({ item, period, check }: { item: RoutineItem; period: string; check?: RoutineCheck }) {
  const nav = useNav()
  const [busy, setBusy] = useState(false)
  const rec = check?.recordFile
  if (rec)
    return (
      <span className="row occ__rec">
        <button className="btn btn--sm" onClick={() => openFileRef(rec).catch((e) => nav.toast(errorText(e)))} title={rec.ref ?? ''}>
          📗 Open record
        </button>
        <span className="small dim">{rec.name}</span>
      </span>
    )
  return (
    <button
      className="btn btn--sm"
      disabled={busy}
      onClick={() => {
        setBusy(true)
        createRecord(item, period)
          .then((r) => nav.toast(`Saved ${r.ref}`))
          .catch((e) => nav.toast(errorText(e)))
          .finally(() => setBusy(false))
      }}
      title={item.templateFile ? `Copy ${item.templateFile.name} for this one` : 'Make a workbook for this one'}
    >
      📗 {busy ? 'Saving…' : 'Make record'}
    </button>
  )
}

/** Template file and the folder records are kept in (task routines). */
export function RoutineRecordsSetup({ item }: { item: RoutineItem }) {
  const p = usePlanner()
  const nav = useNav()
  const [picking, setPicking] = useState(false)
  const t = item.templateFile
  const folders = writableFolders(item.projectId)
  const where = recordFolderOf(item)
  const patch = (changes: Partial<RoutineItem>, label: string) => store.patch('routineItems', item.id, changes, label)
  const pick = (f: PickedFile) => {
    patch(
      {
        templateFile: {
          name: f.title,
          url: f.url || null,
          source: f.source,
          sourceId: f.meta.sourceId ? String(f.meta.sourceId) : null,
          ref: f.source === 'web' ? null : f.externalId,
          mime: f.meta.mimeType ? String(f.meta.mimeType) : null,
          attachedAt: new Date().toISOString(),
        },
      },
      'Attached a template to the routine',
    )
    setPicking(false)
  }
  const count = p.list('routineChecks').filter((c) => c.itemId === item.id && c.recordFile).length
  return (
    <div className="occ__field occ__field--wide rrec">
      <span>Records</span>
      <div className="row wrap">
        <span className="small">Template:</span>
        {t ? (
          <>
            <button className="btn btn--sm" onClick={() => openFileRef(t).catch((e) => nav.toast(errorText(e)))} title="Open the template">
              📗 {t.name}
            </button>
            <button className="icon-btn" title="Remove the template" onClick={() => patch({ templateFile: null }, 'Removed the routine template')}>
              ✕
            </button>
          </>
        ) : (
          <span className="small dim">{item.worksheet ? 'none (the worksheet is used)' : 'none (a simple log sheet is used)'}</span>
        )}
        <button className={`btn btn--sm ${picking ? 'btn--primary' : ''}`} onClick={() => setPicking(!picking)}>
          📎 {t ? 'Change' : 'Attach template'}
        </button>
      </div>
      {picking && (
        <div className="tout__picker">
          <LinkFilePicker projectId={item.projectId ?? ''} onPick={pick} />
          <p className="small dim">Pick an Excel file from a project folder or this computer. Each instance gets its own copy.</p>
        </div>
      )}
      <div className="row wrap">
        <span className="small">Saved to:</span>
        {folders.length ? (
          <>
            <select
              value={where?.src.id ?? ''}
              aria-label="Project folder"
              onChange={(e) => patch({ recordFolder: { sourceId: e.target.value, path: where?.path ?? `Routines/${item.title}` } }, 'Changed where records are saved')}
            >
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  📁 {f.label}
                </option>
              ))}
            </select>
            <span className="small">/</span>
            <input
              className="rrec__path"
              defaultValue={where?.path ?? ''}
              key={where?.path}
              aria-label="Folder inside it"
              onBlur={(e) => {
                const v = e.target.value.trim().replace(/^\/+|\/+$/g, '')
                if (where && v && v !== where.path) patch({ recordFolder: { sourceId: where.src.id, path: v } }, 'Changed where records are saved')
              }}
            />
          </>
        ) : (
          <span className="small dim">Connect a folder on this computer to the project (project page → “+ Connect folder”) to save records.</span>
        )}
      </div>
      <div className="small dim">Starting an instance makes its record: a copy named “{item.title} &lt;period&gt;”. {count > 0 && `${count} record${count === 1 ? '' : 's'} so far.`}</div>
    </div>
  )
}
