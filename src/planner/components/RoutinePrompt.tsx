import { useEffect, useMemo, useRef, useState } from 'react'
import { Modal } from '../../components/Modal'
import { store, newId, usePlanner } from '../store'
import { ensureWritable, listTextFiles, pickLocalFolder, readTextFile, writeTextFile, canPickLocalFolder, FolderPermissionNeeded, type TextFile } from '../files'
import { CLAUDE_MODEL, getClaudeKey, hasClaudeKey, runRoutinePrompt, setClaudeKey } from '../claude'
import { checkFor, completeOccurrence, isDone, setOccurrence } from '../routines'
import { periodKey } from '../dates'
import { errorText } from '../ui'
import type { FileSource, RoutineItem } from '../types'

const PERSONAL_FOLDERS = 'nexus.planner.routineFolders'
const LAST_RUN = (id: string) => `nexus.planner.lastRun.${id}`
const MAX_TOTAL = 600_000
const DEFAULT_PICK = 8

function personalFolder(itemId: string): FileSource | null {
  try {
    const map = JSON.parse(localStorage.getItem(PERSONAL_FOLDERS) ?? '{}') as Record<string, { ref: string; label: string }>
    const f = map[itemId]
    return f ? { id: `personal:${itemId}`, updatedAt: '', projectId: '', kind: 'local', ref: f.ref, label: f.label } : null
  } catch {
    return null
  }
}
function savePersonalFolder(itemId: string, f: { ref: string; label: string }) {
  const map = JSON.parse(localStorage.getItem(PERSONAL_FOLDERS) ?? '{}')
  map[itemId] = f
  localStorage.setItem(PERSONAL_FOLDERS, JSON.stringify(map))
}

function slug(s: string) {
  return s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 60) || 'routine'
}
function stamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`
}
const kb = (n: number) => `${Math.max(1, Math.round(n / 1000))} KB`

export function RoutinePromptDialog({ itemId, period, onClose }: { itemId: string; /** Occurrence the run belongs to (default: this period). */ period?: string; onClose: () => void }) {
  const p = usePlanner()
  const item = p.get('routineItems', itemId) as RoutineItem | undefined
  const project = item?.projectId ? p.get('projects', item.projectId) : undefined
  const [prompt, setPrompt] = useState(item?.prompt ?? '')
  const [saveTo, setSaveTo] = useState(item?.saveToFolder ?? true)
  const [keyDraft, setKeyDraft] = useState('')
  const [hasKey, setHasKey] = useState(hasClaudeKey())
  const [personalSrc, setPersonalSrc] = useState<FileSource | null>(() => (item && !item.projectId ? personalFolder(item.id) : null))
  const projectSources = p.list('fileSources').filter((s) => s.projectId === item?.projectId && s.kind === 'local')
  const [srcId, setSrcId] = useState<string>(projectSources[0]?.id ?? '')
  const src: FileSource | null = item?.projectId ? (projectSources.find((s) => s.id === srcId) ?? projectSources[0] ?? null) : personalSrc
  const [files, setFiles] = useState<TextFile[] | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [listErr, setListErr] = useState<string | null>(null)
  const [needsAllow, setNeedsAllow] = useState(false)
  const [running, setRunning] = useState(false)
  const [output, setOutput] = useState<string>(() => (item ? (localStorage.getItem(LAST_RUN(item.id)) ?? '') : ''))
  const [outputIsLast, setOutputIsLast] = useState(true)
  const [runErr, setRunErr] = useState<string | null>(null)
  const [savedAs, setSavedAs] = useState<string | null>(null)
  const [meta, setMeta] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)

  const load = async (interactive: boolean) => {
    if (!src) return
    setListErr(null)
    setNeedsAllow(false)
    try {
      const list = await listTextFiles(src, interactive)
      setFiles(list)
      setPicked(new Set(list.filter((f) => f.size <= 200_000).slice(0, DEFAULT_PICK).map((f) => f.ref)))
    } catch (e) {
      if (e instanceof FolderPermissionNeeded) setNeedsAllow(true)
      setListErr(errorText(e))
      setFiles(null)
    }
  }
  useEffect(() => {
    setFiles(null)
    if (src) void load(false)
  }, [src?.id, src?.ref]) // eslint-disable-line react-hooks/exhaustive-deps

  const total = useMemo(() => (files ?? []).filter((f) => picked.has(f.ref)).reduce((s, f) => s + f.size, 0), [files, picked])

  if (!item) return null
  const occPeriod = period ?? periodKey(item.cadence)

  const persist = () => {
    if ((item.prompt ?? '') !== prompt.trim() || (item.saveToFolder ?? true) !== saveTo) {
      store.patch('routineItems', item.id, { prompt: prompt.trim() || null, saveToFolder: saveTo }, 'Saved routine prompt')
    }
  }

  const chooseFolder = async () => {
    try {
      const f = await pickLocalFolder('readwrite')
      if (!f) return
      if (item.projectId) {
        const id = newId()
        store.put('fileSources', { id, updatedAt: new Date().toISOString(), projectId: item.projectId, kind: 'local', ref: f.ref, label: f.label }, `Connected folder “${f.label}”`)
        setSrcId(id)
      } else {
        savePersonalFolder(item.id, f)
        setPersonalSrc(personalFolder(item.id))
      }
    } catch (e) {
      if ((e as DOMException)?.name !== 'AbortError') setListErr(errorText(e))
    }
  }

  const run = async () => {
    // Folder write permission has to be asked for during the click, before any long wait.
    const writable = saveTo && src ? ensureWritable(src).then(() => true, () => false) : Promise.resolve(false)
    persist()
    setRunErr(null)
    setSavedAs(null)
    setMeta(null)
    setOutput('')
    setOutputIsLast(false)
    setRunning(true)
    abort.current = new AbortController()
    try {
      const chosen = (files ?? []).filter((f) => picked.has(f.ref))
      const texts = []
      for (const f of chosen) texts.push({ name: f.name, text: await readTextFile(src!, f.ref) })
      const res = await runRoutinePrompt({
        usage: { feature: 'Routine prompt', label: item.title, routineId: item.id, taskId: item.taskId ?? null, projectId: item.projectId ?? null },
        prompt: prompt.trim(),
        files: texts,
        projectName: project?.name ?? null,
        routineTitle: item.title,
        onText: (_d, snap) => setOutput(snap),
        signal: abort.current.signal,
      })
      setOutput(res.text)
      setMeta(`${res.model} · ${res.inputTokens.toLocaleString()} in / ${res.outputTokens.toLocaleString()} out tokens${res.stopReason === 'max_tokens' ? ' · cut off at the length limit' : ''}`)
      try {
        localStorage.setItem(LAST_RUN(item.id), res.text.slice(0, 100_000))
      } catch {
        /* storage full: keep going */
      }
      store.transact(`Ran “${item.title}”`, () => {
        store.patch('routineItems', item.id, { lastRunAt: new Date().toISOString() })
        const ch = checkFor(item.id, occPeriod)
        if (!ch || !isDone(ch)) setOccurrence(item, occPeriod, { status: 'doing' })
      })
      if (saveTo && src) {
        if (await writable) await save(res.text)
        else setRunErr('Not saved: the folder did not allow writing. Click “Save to folder” to try again.')
      }
    } catch (e) {
      setRunErr(errorText(e))
    } finally {
      setRunning(false)
      abort.current = null
    }
  }

  const save = async (text = output) => {
    if (!src || !text) return
    try {
      const head = `# ${item.title}\n\n_${new Date().toLocaleString()} · ${project ? `${project.name} · ` : ''}prompt: ${prompt.trim().replace(/\n+/g, ' ').slice(0, 300)}_\n\n`
      const name = await writeTextFile(src, `${slug(item.title)} ${stamp()}.md`, head + text + '\n')
      setSavedAs(name)
      setOccurrence(item, occPeriod, { outputName: name }, `Saved output of ${item.title}`)
    } catch (e) {
      setRunErr(`Couldn't save to the folder: ${errorText(e)}`)
    }
  }

  const toggle = (ref: string) => {
    const n = new Set(picked)
    n.has(ref) ? n.delete(ref) : n.add(ref)
    setPicked(n)
  }

  return (
    <Modal
      onClose={() => {
        abort.current?.abort()
        persist()
        onClose()
      }}
    >
      <div className="rprompt">
        <div className="rprompt__head">
          <span className="rprompt__icon">✨</span>
          <div>
            <h3>{item.title}</h3>
            <div className="small dim">
              {project ? `${project.icon} ${project.name} · ` : 'Personal · '}
              {item.cadence} routine{item.lastRunAt ? ` · last run ${new Date(item.lastRunAt).toLocaleString()}` : ''}
            </div>
          </div>
          <button className="icon-btn" aria-label="Close" onClick={() => { abort.current?.abort(); persist(); onClose() }}>
            ✕
          </button>
        </div>

        <label className="rprompt__label">What should Claude do each time?</label>
        <textarea
          className="rprompt__prompt"
          rows={4}
          value={prompt}
          placeholder="e.g. Summarise what changed in these notes this week and list open questions for the client."
          onChange={(e) => setPrompt(e.target.value)}
          onBlur={persist}
        />

        <div className="rprompt__section">
          <div className="rprompt__sechead">
            <b>📁 Folder</b>
            {src ? (
              <>
                {item.projectId && projectSources.length > 1 ? (
                  <select value={src.id} onChange={(e) => setSrcId(e.target.value)}>
                    {projectSources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="chip">{src.label}</span>
                )}
                <button className="btn btn--sm btn--ghost" onClick={chooseFolder}>
                  Choose another
                </button>
              </>
            ) : null}
          </div>
          {!src && (
            <div className="rprompt__nofolder">
              <p>
                {item.projectId ? 'This project has no folder on this computer yet.' : 'Pick the folder this routine works on.'} Choose a local folder: Claude reads the files you tick below, and the response can be saved there.
              </p>
              {canPickLocalFolder() ? (
                <button className="btn btn--primary btn--lg" onClick={chooseFolder}>
                  📁 Choose local folder
                </button>
              ) : (
                <p className="warn-text">This browser can't open local folders. Use Chrome or Edge, or the Nexus desktop app.</p>
              )}
            </div>
          )}
          {src && needsAllow && (
            <button className="btn btn--primary" onClick={() => void load(true)}>
              Allow access to “{src.label}”
            </button>
          )}
          {src && listErr && !needsAllow && <p className="warn-text">{listErr}</p>}
          {src && files && (
            <>
              {files.length === 0 ? (
                <p className="settings__hint">No text files found (.md, .txt, .csv, .json, .html…). The prompt will run without files.</p>
              ) : (
                <div className="rprompt__files">
                  {files.slice(0, 60).map((f) => (
                    <label key={f.ref} className={`rprompt__file ${picked.has(f.ref) ? 'is-on' : ''}`}>
                      <input type="checkbox" checked={picked.has(f.ref)} disabled={f.size > 200_000} onChange={() => toggle(f.ref)} />
                      <span className="rprompt__fname">{f.name}</span>
                      <span className="small dim">{f.size > 200_000 ? 'too large' : kb(f.size)}</span>
                    </label>
                  ))}
                </div>
              )}
              <div className="small dim">
                {picked.size} file{picked.size === 1 ? '' : 's'} · {kb(total)} sent to Claude when you run it.
                {total > MAX_TOTAL && <span className="warn-text"> Too much at once: untick some (limit {kb(MAX_TOTAL)}).</span>}
              </div>
            </>
          )}
          <label className="row rprompt__save">
            <input type="checkbox" checked={saveTo} onChange={(e) => setSaveTo(e.target.checked)} /> Save each response to the folder as a Markdown file
          </label>
        </div>

        {!hasKey && (
          <div className="rprompt__key">
            <b>Connect Claude</b>
            <p className="small">
              Paste an Anthropic API key (from console.anthropic.com → API keys). It stays in this browser only, is never synced, and is sent only to Anthropic.
            </p>
            <div className="row">
              <input type="password" placeholder="sk-ant-…" value={keyDraft} onChange={(e) => setKeyDraft(e.target.value)} autoComplete="off" />
              <button
                className="btn btn--primary"
                disabled={!keyDraft.trim().startsWith('sk-ant-')}
                onClick={() => {
                  setClaudeKey(keyDraft)
                  setKeyDraft('')
                  setHasKey(true)
                }}
              >
                Save key
              </button>
            </div>
          </div>
        )}

        <div className="rprompt__actions">
          {running ? (
            <button className="btn btn--lg" onClick={() => abort.current?.abort()}>
              ■ Stop
            </button>
          ) : (
            <button
              className="btn btn--primary btn--lg"
              disabled={!prompt.trim() || !hasKey || !getClaudeKey() || !src || !files || total > MAX_TOTAL}
              onClick={() => void run()}
              title={`Runs with ${CLAUDE_MODEL}`}
            >
              ▶ Run now
            </button>
          )}
          <span className="small dim">Runs once when you click. The response and saved file are recorded on this occurrence; mark it done when you’re happy with it.</span>
        </div>

        {runErr && <p className="warn-text">{runErr}</p>}
        {(output || running) && (
          <div className="rprompt__out">
            <div className="rprompt__outhead">
              <b>{running ? 'Claude is writing…' : outputIsLast ? 'Last response' : 'Response'}</b>
              {!running && output && (
                <div className="row">
                  <button className="btn btn--sm" onClick={() => void navigator.clipboard.writeText(output)}>
                    Copy
                  </button>
                  {src && !savedAs && (
                    <button className="btn btn--sm" onClick={() => void save()}>
                      Save to folder
                    </button>
                  )}
                  {(() => {
                    const ch = checkFor(item.id, occPeriod)
                    return ch && isDone(ch) ? (
                      <span className="ok-text small">✓ Done</span>
                    ) : (
                      <button className="btn btn--sm btn--primary" onClick={() => completeOccurrence(item, occPeriod)}>
                        ✓ Mark done
                      </button>
                    )
                  })()}
                </div>
              )}
            </div>
            <pre className="rprompt__text">{output || '…'}</pre>
            {savedAs && <div className="ok-text small">Saved as “{savedAs}” in {src?.label}.</div>}
            {meta && <div className="small dim">{meta}</div>}
          </div>
        )}
      </div>
    </Modal>
  )
}
