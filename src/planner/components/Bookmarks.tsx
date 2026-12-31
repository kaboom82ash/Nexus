import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Modal } from '../../components/Modal'
import { newId, store, usePlanner } from '../store'
import { createTask, workstreamsOf } from '../actions'
import { ensureWritable, writeTextFile } from '../files'
import { hasClaudeKey, runWebPrompt, setClaudeKey, type WebSource } from '../claude'
import { errorText, useNav } from '../ui'
import type { Bookmark } from '../types'
import { DigestToggle } from './ProjectFeed'

const LAST = (key: string) => `nexus.planner.webRun.${key}`

/** Accepts "example.com/x" as well as full links. */
export function normalizeUrl(raw: string): string | null {
  const t = raw.trim()
  if (!t || /\s/.test(t)) return null
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u.hostname.includes('.') || u.hostname === 'localhost' ? u.href : null
  } catch {
    return null
  }
}
export const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export function bookmarksFor(projectId: string, workstreamId?: string | null): Bookmark[] {
  return store
    .list('bookmarks')
    .filter((b) => b.projectId === projectId && (workstreamId === undefined || b.workstreamId === workstreamId))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title))
}

/**
 * Bookmarks of a project (all of them, each tagged with its workstream) or of one workstream.
 * Each link opens in a new tab; ✨ runs its saved prompt with Claude.
 */
export function Bookmarks({ projectId, workstreamId, query = '', grouped = false }: { projectId: string; workstreamId?: string; /** Only bookmarks matching this text. */ query?: string; /** Group under each workstream. */ grouped?: boolean }) {
  const p = usePlanner()
  const nav = useNav()
  const term = query.trim().toLowerCase()
  const items = bookmarksFor(projectId, workstreamId).filter((b) => !term || `${b.title} ${b.url} ${b.notes}`.toLowerCase().includes(term))
  const streams = workstreamsOf(projectId)
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [ws, setWs] = useState<string>(workstreamId ?? '')
  const [err, setErr] = useState<string | null>(null)
  const [edit, setEdit] = useState<string | null>(null)
  const [run, setRun] = useState<{ bookmarkId?: string } | null>(null)

  const add = () => {
    const u = normalizeUrl(url)
    if (!u) {
      setErr('That doesn’t look like a web link.')
      return
    }
    setErr(null)
    const max = items.reduce((m, b) => Math.max(m, b.sortOrder), 0)
    store.put(
      'bookmarks',
      {
        id: newId(),
        updatedAt: new Date().toISOString(),
        projectId,
        workstreamId: ws || null,
        title: title.trim() || host(u),
        url: u,
        notes: '',
        prompt: null,
        allowSearch: false,
        lastRunAt: null,
        sortOrder: max + 1,
      },
      `Bookmarked ${title.trim() || host(u)}`,
    )
    setUrl('')
    setTitle('')
  }

  const row = (b: Bookmark) =>
          edit === b.id ? (
            <BookmarkEditor key={b.id} b={b} streams={workstreamId ? [] : streams} onDone={() => setEdit(null)} />
          ) : (
            <li key={b.id} className="bmark">
              <span className="bmark__icon" aria-hidden>
                🔗
              </span>
              <div className="bmark__main">
                <a className="bmark__title" href={b.url} target="_blank" rel="noopener noreferrer" title={b.url}>
                  {b.title || host(b.url)}
                </a>
                <span className="bmark__host dim small">{host(b.url)}</span>
                {!workstreamId && !grouped && b.workstreamId && p.get('workstreams', b.workstreamId) && (
                  <span className="chip chip--sm" role="link" onClick={() => nav.go({ name: 'workstream', id: b.workstreamId! })}>
                    {p.get('workstreams', b.workstreamId)!.name}
                  </span>
                )}
                {b.notes && <div className="bmark__notes small dim">{b.notes}</div>}
                {b.prompt && (
                  <div className="bmark__prompt small" title={b.prompt}>
                    ✨ {b.prompt.replace(/\n+/g, ' ').slice(0, 120)}
                    {b.lastRunAt && <span className="dim"> · last run {new Date(b.lastRunAt).toLocaleDateString()}</span>}
                  </div>
                )}
              </div>
              <div className="bmark__acts">
                <button className={`btn btn--sm ${b.prompt ? 'btn--primary' : ''}`} onClick={() => setRun({ bookmarkId: b.id })} title={b.prompt ? 'Run this bookmark’s prompt with Claude' : 'Ask Claude to get something from this page'}>
                  ✨ {b.prompt ? 'Run' : 'Ask'}
                </button>
                <DigestToggle kind="bookmark" id={b.id} on={!!b.digest} projectId={b.projectId} title={b.title} url={b.url} />
                <button className="icon-btn" onClick={() => setEdit(b.id)} aria-label="Edit bookmark" title="Edit">
                  ✎
                </button>
                <button className="icon-btn" onClick={() => store.remove('bookmarks', b.id, `Removed bookmark ${b.title}`)} aria-label="Delete bookmark" title="Delete">
                  ✕
                </button>
              </div>
            </li>
          )
  const groups =
    grouped && !workstreamId
      ? [{ key: '', name: '📁 Whole project' }, ...streams.map((w) => ({ key: w.id, name: `🧭 ${w.name}` }))]
          .map((g) => ({ ...g, items: items.filter((b) => (b.workstreamId ?? '') === g.key || (!g.key && b.workstreamId && !streams.some((w) => w.id === b.workstreamId))) }))
          .filter((g) => g.items.length)
      : [{ key: 'all', name: '', items }]
  return (
    <div className="bmarks">
      {items.length === 0 && term && <p className="settings__hint">No bookmarks match.</p>}
      {items.length === 0 && !term && <p className="settings__hint">No bookmarks yet. Paste a link below: a portal, a dashboard, a listing, a doc you check often.</p>}
      {groups.map((g) => (
        <div key={g.key} className="bmarks__group">
          {grouped && <div className="bmarks__ghead">{g.name} <span className="dim small">{g.items.length}</span></div>}
          <ul className="bmarks__list">{g.items.map(row)}</ul>
        </div>
      ))}
      <div className="bmarks__add">
        <input placeholder="Paste a link" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} aria-label="Link" />
        <input placeholder="Name (optional)" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} aria-label="Name" />
        {!workstreamId && streams.length > 0 && (
          <select value={ws} onChange={(e) => setWs(e.target.value)} aria-label="Workstream">
            <option value="">Whole project</option>
            {streams.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        )}
        <button className="btn btn--sm" onClick={add} disabled={!url.trim()}>
          + Bookmark
        </button>
        <span className="grow" />
        <button className="btn btn--sm" onClick={() => setRun({})} title="Ask Claude to read these pages or search the web">
          ✨ Ask Claude
        </button>
      </div>
      {err && <div className="danger-text small">{err}</div>}
      {run && createPortal(<WebPromptDialog projectId={projectId} workstreamId={workstreamId} bookmarkId={run.bookmarkId} onClose={() => setRun(null)} />, document.body)}
    </div>
  )
}

function BookmarkEditor({ b, streams, onDone }: { b: Bookmark; streams: { id: string; name: string }[]; onDone: () => void }) {
  const [title, setTitle] = useState(b.title)
  const [url, setUrl] = useState(b.url)
  const [notes, setNotes] = useState(b.notes)
  const [ws, setWs] = useState(b.workstreamId ?? '')
  const [err, setErr] = useState<string | null>(null)
  const save = () => {
    const u = normalizeUrl(url)
    if (!u) {
      setErr('That doesn’t look like a web link.')
      return
    }
    store.put('bookmarks', { ...b, title: title.trim() || host(u), url: u, notes: notes.trim(), workstreamId: streams.length ? ws || null : b.workstreamId }, 'Edited bookmark')
    onDone()
  }
  return (
    <li className="bmark bmark--edit">
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Name" aria-label="Name" />
      <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Link" aria-label="Link" />
      <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes: what this page is for" rows={2} aria-label="Notes" />
      {streams.length > 0 && (
        <select value={ws} onChange={(e) => setWs(e.target.value)} aria-label="Workstream">
          <option value="">Whole project</option>
          {streams.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      )}
      {err && <div className="danger-text small">{err}</div>}
      <div className="row">
        <button className="btn btn--sm btn--primary" onClick={save}>
          Save
        </button>
        <button className="btn btn--sm" onClick={onDone}>
          Cancel
        </button>
      </div>
    </li>
  )
}

/**
 * Ask Claude to read bookmarked pages (and optionally search the web) and do
 * what the prompt says. Claude reads pages on Anthropic's side with its web
 * fetch tool; it can't log in or click, so it reports what it can see.
 */
export function WebPromptDialog({ projectId, workstreamId, bookmarkId, onClose }: { projectId: string; workstreamId?: string; bookmarkId?: string; onClose: () => void }) {
  const p = usePlanner()
  const nav = useNav()
  const project = p.get('projects', projectId)
  const scope = bookmarksFor(projectId, workstreamId)
  const one = bookmarkId ? p.get('bookmarks', bookmarkId) : undefined
  const lastKey = bookmarkId ?? `${projectId}:${workstreamId ?? ''}`
  const [prompt, setPrompt] = useState(one?.prompt ?? '')
  const [picked, setPicked] = useState<Set<string>>(() => new Set(one ? [one.id] : scope.map((b) => b.id)))
  const [allowSearch, setAllowSearch] = useState(one?.allowSearch ?? false)
  const [savePrompt, setSavePrompt] = useState(true)
  const [hasKey, setHasKey] = useState(hasClaudeKey())
  const [keyDraft, setKeyDraft] = useState('')
  const [running, setRunning] = useState(false)
  const [step, setStep] = useState<string | null>(null)
  const [output, setOutput] = useState(() => localStorage.getItem(LAST(lastKey)) ?? '')
  const [isLast, setIsLast] = useState(true)
  const [sources, setSources] = useState<WebSource[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [meta, setMeta] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  const folders = p.list('fileSources').filter((s) => s.projectId === projectId && s.kind === 'local')
  if (!project) return null
  const ws = (workstreamId && p.get('workstreams', workstreamId)) || (one?.workstreamId ? p.get('workstreams', one.workstreamId) : undefined)
  const pages = scope.filter((b) => picked.has(b.id))
  const label = one ? one.title : ws ? ws.name : project.name

  const persist = () => {
    if (one && savePrompt && pages.length === 1 && pages[0].id === one.id && ((one.prompt ?? '') !== prompt.trim() || !!one.allowSearch !== allowSearch)) {
      store.patch('bookmarks', one.id, { prompt: prompt.trim() || null, allowSearch }, 'Saved bookmark prompt')
    }
  }

  const run = async () => {
    persist()
    setErr(null)
    setMeta(null)
    setDone(null)
    setSources([])
    setOutput('')
    setIsLast(false)
    setRunning(true)
    setStep(pages.length ? 'Reading the pages…' : 'Searching the web…')
    abort.current = new AbortController()
    try {
      const res = await runWebPrompt({
        usage: { feature: 'Web prompt', label: project.name, projectId: project.id },
        prompt: prompt.trim(),
        pages: pages.map((b) => ({ title: b.title, url: b.url, notes: b.notes })),
        allowSearch,
        context: `${project.name}${ws ? ` · ${ws.name}` : ''}${project.goal ? ` (goal: ${project.goal})` : ''}`,
        onText: (snap) => setOutput(snap),
        onStep: setStep,
        signal: abort.current.signal,
      })
      setOutput(res.text)
      setSources(res.sources)
      setMeta(`${res.model} · ${res.inputTokens.toLocaleString()} in / ${res.outputTokens.toLocaleString()} out tokens${res.stopReason === 'max_tokens' ? ' · cut off at the length limit' : ''}`)
      try {
        localStorage.setItem(LAST(lastKey), res.text.slice(0, 100_000))
      } catch {
        /* storage full */
      }
      const at = new Date().toISOString()
      store.transact(`Ran web prompt for ${label}`, () => {
        for (const b of pages) store.patch('bookmarks', b.id, { lastRunAt: at })
      })
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setRunning(false)
      setStep(null)
      abort.current = null
    }
  }

  const saveToFolder = async () => {
    const src = folders[0]
    if (!src || !output) return
    try {
      await ensureWritable(src)
      const d = new Date()
      const pad = (n: number) => String(n).padStart(2, '0')
      const name = `${label.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 50) || 'web'} ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}.md`
      const head = `# ${label}\n\n_${d.toLocaleString()} · prompt: ${prompt.trim().replace(/\n+/g, ' ').slice(0, 300)}_\n\n`
      const links = pages.length ? `\n\nPages:\n${pages.map((b) => `- [${b.title}](${b.url})`).join('\n')}\n` : '\n'
      const saved = await writeTextFile(src, name, head + output + links)
      setDone(`Saved as “${saved}” in ${src.label}.`)
    } catch (e) {
      setErr(`Couldn't save to the folder: ${errorText(e)}`)
    }
  }

  const makeTask = () => {
    const first = prompt.trim().split('\n')[0].slice(0, 80) || `Follow up: ${label}`
    const t = createTask({
      projectId,
      workstreamId: ws?.id,
      title: first,
      notes: `${output.slice(0, 20_000)}${pages.length ? `\n\nPages:\n${pages.map((b) => `${b.title}: ${b.url}`).join('\n')}` : ''}`,
    })
    setDone('Task added.')
    nav.openTask(t.id)
  }

  const close = () => {
    abort.current?.abort()
    persist()
    onClose()
  }

  return (
    <Modal onClose={close}>
      <div className="rprompt wprompt">
        <div className="rprompt__head">
          <span className="rprompt__icon">🌐</span>
          <div>
            <h3>{one ? one.title : 'Ask Claude about the web'}</h3>
            <div className="small dim">
              {project.icon} {project.name}
              {ws ? ` · ${ws.name}` : ''}
            </div>
          </div>
          <button className="icon-btn" aria-label="Close" onClick={close}>
            ✕
          </button>
        </div>

        <label className="rprompt__label" htmlFor="wprompt-text">
          What should Claude get or check?
        </label>
        <textarea
          id="wprompt-text"
          className="rprompt__prompt"
          rows={4}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="e.g. List any new postings since last week with deadline and salary. · Summarise what changed on this page. · Find the filing deadline and the forms I need."
        />

        <div className="rprompt__section">
          <div className="rprompt__sechead">
            <b>Pages to read</b>
            <span className="small dim">{pages.length ? `${pages.length} selected` : 'none: Claude will search the web'}</span>
          </div>
          {scope.length === 0 ? (
            <p className="settings__hint">No bookmarks here yet. Claude will search the web instead.</p>
          ) : (
            <div className="rprompt__files">
              {scope.map((b) => (
                <label key={b.id} className={`rprompt__file ${picked.has(b.id) ? 'is-on' : ''}`}>
                  <input
                    type="checkbox"
                    checked={picked.has(b.id)}
                    onChange={() => {
                      const n = new Set(picked)
                      n.has(b.id) ? n.delete(b.id) : n.add(b.id)
                      setPicked(n)
                    }}
                  />
                  <span className="rprompt__fname">{b.title}</span>
                  <span className="small dim">{host(b.url)}</span>
                </label>
              ))}
            </div>
          )}
          <label className="small row">
            <input type="checkbox" checked={allowSearch || !pages.length} disabled={!pages.length} onChange={(e) => setAllowSearch(e.target.checked)} /> Also search the web
          </label>
          {one && (
            <label className="small row">
              <input type="checkbox" checked={savePrompt} onChange={(e) => setSavePrompt(e.target.checked)} /> Save this prompt on the bookmark so ✨ Run repeats it
            </label>
          )}
          <p className="settings__hint">
            Claude reads public pages and search results on Anthropic’s side; it can’t sign in, click buttons or fill in forms. For pages behind a login it
            will say what it couldn’t see and list the steps for you.
          </p>
        </div>

        {!hasKey ? (
          <div className="rprompt__key row">
            <input type="password" placeholder="Claude API key (sk-ant-…)" value={keyDraft} onChange={(e) => setKeyDraft(e.target.value)} aria-label="Claude API key" />
            <button
              className="btn btn--sm"
              disabled={!keyDraft.trim()}
              onClick={() => {
                setClaudeKey(keyDraft)
                setKeyDraft('')
                setHasKey(hasClaudeKey())
              }}
            >
              Save key
            </button>
            <span className="small dim">Kept in this browser only, never synced.</span>
          </div>
        ) : null}

        <div className="rprompt__actions">
          {running ? (
            <button className="btn" onClick={() => abort.current?.abort()}>
              ■ Stop
            </button>
          ) : (
            <button className="btn btn--primary" disabled={!hasKey || !prompt.trim()} onClick={() => void run()}>
              ✨ Run
            </button>
          )}
          {step && <span className="small dim">{step}</span>}
        </div>
        {err && <div className="danger-text small">{err}</div>}

        {(output || running) && (
          <div className="rprompt__out">
            <div className="rprompt__outhead">
              <b>{running ? 'Claude is working…' : isLast ? 'Last response' : 'Response'}</b>
              {!running && output && (
                <div className="row">
                  <button className="btn btn--sm" onClick={() => void navigator.clipboard.writeText(output)}>
                    Copy
                  </button>
                  {folders.length > 0 && (
                    <button className="btn btn--sm" onClick={() => void saveToFolder()} title={`Save as a Markdown file in ${folders[0].label}`}>
                      Save to folder
                    </button>
                  )}
                  <button className="btn btn--sm" onClick={makeTask} title="Make a task with this response in its notes">
                    + Task
                  </button>
                </div>
              )}
            </div>
            <pre className="rprompt__text">{output || '…'}</pre>
            {sources.length > 0 && (
              <div className="wprompt__sources small">
                <b>Sources</b>
                {sources.map((s, i) =>
                  s.ok ? (
                    <a key={i} href={s.url} target="_blank" rel="noopener noreferrer">
                      {s.title || host(s.url)}
                    </a>
                  ) : (
                    <span key={i} className="danger-text">
                      A page couldn’t be read ({s.error})
                    </span>
                  ),
                )}
              </div>
            )}
            {done && <div className="ok-text small">{done}</div>}
            {meta && <div className="small dim">{meta}</div>}
          </div>
        )}
      </div>
    </Modal>
  )
}
