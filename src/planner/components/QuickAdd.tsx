import { allInboxes } from '../mailAccounts'
import { InboxBadge } from './Inboxes'
import { useEffect, useMemo, useRef, useState } from 'react'
import { store, newId, usePlanner } from '../store'
import {
  createTask,
  ensureContact,
  ensureProject,
  ensureWorkstream,
  findProjectByName,
  sortedProjects,
  workstreamsOf,
} from '../actions'
import { parseQuickAdd, splitPastedLines, type ParsedTask } from '../quickadd'
import { formatDate, formatHours } from '../dates'
import { searchThreads, googleMock, GoogleAuthNeeded, type ThreadSummary } from '../google'
import { Segmented, errorText, useNav } from '../ui'
import { Modal } from '../../components/Modal'
import { AddWizard } from './AddWizard'

function knownNames(projectHint: string | null) {
  const projects = sortedProjects()
  const proj = projectHint ? findProjectByName(projectHint) : undefined
  const ws = proj ? workstreamsOf(proj.id) : store.list('workstreams')
  return {
    projects: projects.map((p) => p.name),
    workstreams: Array.from(new Set(ws.map((w) => w.name))),
    contacts: store.list('contacts').map((c) => c.name),
  }
}

export function parseWithContext(text: string): ParsedTask {
  const first = parseQuickAdd(text, knownNames(null))
  return parseQuickAdd(text, knownNames(first.project))
}

/** Create a task from one quick-add line. Returns the task title. */
export function addFromLine(
  line: string,
  defaults: { projectId?: string; workstreamId?: string },
): string | null {
  const parsed = parseWithContext(line)
  if (!parsed.title) return null
  return store.transact(`Added “${parsed.title}”`, () => {
    const project = parsed.project
      ? ensureProject(parsed.project)
      : (defaults.projectId && store.get('projects', defaults.projectId)) || ensureProject('Inbox')
    const ws =
      parsed.workstream || !defaults.workstreamId || store.get('workstreams', defaults.workstreamId)?.projectId !== project.id
        ? ensureWorkstream(project.id, parsed.workstream)
        : store.get('workstreams', defaults.workstreamId)!
    const contactIds = parsed.contacts.filter(Boolean).map((n) => ensureContact(n).id)
    createTask({
      title: parsed.title,
      projectId: project.id,
      workstreamId: ws.id,
      estimateHours: parsed.estimateHours ?? undefined,
      priority: parsed.priority ?? undefined,
      dueDate: parsed.dueDate,
      thisWeek: parsed.thisWeek,
      recurrence: parsed.recurrence ?? undefined,
      contactIds,
    })
    return parsed.title
  })
}

function Preview({ parsed, defaultProject }: { parsed: ParsedTask; defaultProject: string }) {
  const projExists = parsed.project ? !!findProjectByName(parsed.project) : true
  return (
    <div className="qa-preview">
      <span className="chip chip--strong">{parsed.title || 'Task title…'}</span>
      <span className="chip chip--project">
        📁 {parsed.project ?? defaultProject}
        {!projExists && <em> (new)</em>}
      </span>
      {parsed.workstream && <span className="chip">/ {parsed.workstream}</span>}
      {parsed.estimateHours != null && <span className="chip">⏱ {formatHours(parsed.estimateHours)}</span>}
      {parsed.priority && <span className={`chip ${parsed.priority === 'high' ? 'chip--danger' : ''}`}>! {parsed.priority}</span>}
      {parsed.dueDate && <span className="chip">📅 {formatDate(parsed.dueDate)}</span>}
      {parsed.contacts.map((c) => (
        <span key={c} className="chip">👤 {c}</span>
      ))}
      {parsed.thisWeek && <span className="chip chip--accent">This week</span>}
      {parsed.recurrence && <span className="chip">🔁 {parsed.recurrence} routine</span>}
    </div>
  )
}

/** Autocomplete for the token being typed (@project, /workstream, +contact). */
function suggestions(text: string, caret: number): { prefix: string; start: number; items: string[] } | null {
  const before = text.slice(0, caret)
  const m = before.match(/(^|\s)([@/+])([^@/+~!^*#]*)$/)
  if (!m) return null
  const sigil = m[2]
  const typed = m[3].toLowerCase()
  const start = before.length - m[3].length - 1
  const parsed = parseWithContext(text)
  const names = knownNames(parsed.project)
  const pool = sigil === '@' ? names.projects : sigil === '/' ? names.workstreams : names.contacts
  const items = pool.filter((n) => n.toLowerCase().startsWith(typed) && n.toLowerCase() !== typed).slice(0, 6)
  return items.length ? { prefix: sigil, start, items } : null
}

export function QuickAddModal({
  defaults,
  onClose,
}: {
  defaults: { projectId?: string; workstreamId?: string; text?: string }
  onClose: () => void
}) {
  usePlanner()
  const nav = useNav()
  const [mode, setMode] = useState<'guided' | 'type' | 'email'>(() =>
    defaults.text ? 'type' : ((localStorage.getItem('nexus.planner.addMode') as 'guided' | 'type' | null) ?? 'guided'),
  )
  const switchMode = (m: 'guided' | 'type' | 'email') => {
    setMode(m)
    if (m !== 'email') localStorage.setItem('nexus.planner.addMode', m)
  }
  const [text, setText] = useState(defaults.text ?? '')
  const [caret, setCaret] = useState(0)
  const [added, setAdded] = useState<string[]>([])
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const defaultProject = (defaults.projectId && store.get('projects', defaults.projectId)?.name) || 'Inbox'
  const lines = splitPastedLines(text)
  const parsed = useMemo(() => parseWithContext(lines[0] ?? ''), [text]) // eslint-disable-line react-hooks/exhaustive-deps
  const sug = suggestions(text, caret)

  useEffect(() => inputRef.current?.focus(), [mode])
  useEffect(() => setSel(0), [sug?.items.join('|')])

  const submit = () => {
    if (!lines.length) return
    const titles: string[] = []
    store.transact(lines.length > 1 ? `Added ${lines.length} tasks` : 'Added task', () => {
      for (const l of lines) {
        const t = addFromLine(l, defaults)
        if (t) titles.push(t)
      }
    })
    setAdded((a) => [...titles, ...a].slice(0, 5))
    setText('')
  }

  const applySuggestion = (name: string) => {
    if (!sug) return
    const after = text.slice(caret)
    const next = text.slice(0, sug.start) + sug.prefix + name + ' ' + after.replace(/^\S*/, '')
    setText(next)
    const pos = sug.start + 1 + name.length + 1
    setCaret(pos)
    requestAnimationFrame(() => inputRef.current?.setSelectionRange(pos, pos))
  }

  return (
    <Modal onClose={onClose}>
      <div className={`qa ${mode === 'guided' ? 'qa--guided' : ''}`}>
        <div className="qa__top">
          <h3 className="settings__title">Add tasks</h3>
          <Segmented
            value={mode}
            onChange={switchMode}
            options={[
              { value: 'guided', label: '🪄 Step by step' },
              { value: 'type', label: '⌨ Type a line' },
              { value: 'email', label: '✉ From email' },
            ]}
          />
          <button className="icon-btn qa__close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {mode === 'guided' ? (
          <AddWizard defaults={defaults} onClose={onClose} />
        ) : mode === 'type' ? (
          <>
            <div className="qa__inputwrap">
              <textarea
                ref={inputRef}
                className="qa__input"
                rows={Math.min(6, Math.max(1, text.split('\n').length))}
                placeholder="Call Miron dealer @GD /Sales ~1.5h !high ^fri +John *week"
                value={text}
                onChange={(e) => {
                  setText(e.target.value)
                  setCaret(e.target.selectionStart)
                }}
                onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart)}
                onKeyDown={(e) => {
                  if (sug && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                    e.preventDefault()
                    setSel((s) => (s + (e.key === 'ArrowDown' ? 1 : -1) + sug.items.length) % sug.items.length)
                    return
                  }
                  if (sug && e.key === 'Tab') {
                    e.preventDefault()
                    applySuggestion(sug.items[sel])
                    return
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    submit()
                  }
                  if (e.key === 'Escape') onClose()
                }}
              />
              {sug && (
                <div className="qa__sug">
                  {sug.items.map((n, i) => (
                    <button
                      key={n}
                      className={`qa__sugitem ${i === sel ? 'is-on' : ''}`}
                      onMouseDown={(e) => {
                        e.preventDefault()
                        applySuggestion(n)
                      }}
                    >
                      {sug.prefix}
                      {n}
                    </button>
                  ))}
                  <span className="qa__sughint">Tab to pick</span>
                </div>
              )}
            </div>
            {lines.length > 1 ? (
              <div className="qa-preview">
                <span className="chip chip--strong">{lines.length} tasks</span>
                <span className="chip chip--project">📁 into {defaultProject} (unless a line says @project)</span>
              </div>
            ) : (
              <Preview parsed={parsed} defaultProject={defaultProject} />
            )}
            <div className="qa__help">
              <code>@project</code> <code>/workstream</code> <code>~1.5h</code> <code>!high</code> <code>^fri</code>{' '}
              <code>+contact</code> <code>*week</code> <code>#weekly</code> · Enter adds · Shift+Enter or paste for
              several lines
            </div>
            <div className="settings__actions">
              {added.length > 0 && (
                <span className="qa__added">
                  ✓ Added {added[0]}
                  {added.length > 1 && ` (+${added.length - 1} more)`}
                </span>
              )}
              <button className="btn" onClick={onClose}>
                Close
              </button>
              <button className="btn btn--primary" disabled={!lines.length} onClick={submit}>
                Add {lines.length > 1 ? `${lines.length} tasks` : 'task'}
              </button>
            </div>
          </>
        ) : (
          <FromEmail
            defaultProjectId={defaults.projectId}
            onCreated={(taskId) => {
              onClose()
              nav.openTask(taskId)
            }}
          />
        )}
      </div>
    </Modal>
  )
}

function FromEmail({
  defaultProjectId,
  onCreated,
}: {
  defaultProjectId?: string
  onCreated: (taskId: string) => void
}) {
  const [q, setQ] = useState('in:inbox newer_than:14d')
  const [results, setResults] = useState<ThreadSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [projectId, setProjectId] = useState(defaultProjectId ?? sortedProjects()[0]?.id ?? '')

  const run = async (interactive: boolean) => {
    setBusy(true)
    setError(null)
    try {
      setResults(await searchThreads(q, 10, interactive, allInboxes()))
    } catch (e) {
      if (e instanceof GoogleAuthNeeded) setError('auth')
      else setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void run(false)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const make = (t: ThreadSummary) => {
    const id = store.transact(`Added “${t.subject}” from email`, () => {
      const project = store.get('projects', projectId) ?? ensureProject('Inbox')
      const contact = ensureContact(t.from || t.fromEmail, t.fromEmail)
      const ws = ensureWorkstream(project.id)
      const task = createTask({
        title: t.subject,
        projectId: project.id,
        workstreamId: ws.id,
        contactIds: [contact.id],
        notes: t.snippet,
      })
      store.put('links', {
        id: newId(),
        updatedAt: new Date().toISOString(),
        taskId: task.id,
        projectId: project.id,
        kind: 'email',
        source: 'gmail',
        externalId: t.id,
        title: t.subject,
        url: t.url,
        meta: { from: t.from, date: t.date, snippet: t.snippet, ...(t.account ? { account: t.account } : {}) },
        pinned: false,
      })
      return task.id
    })
    onCreated(id)
  }

  return (
    <div className="qa-email">
      <div className="row">
        <input
          className="grow"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && run(false)}
          placeholder="Gmail search, e.g. from:jordan subject:launch"
        />
        <button className="btn" onClick={() => run(true)} disabled={busy}>
          {busy ? 'Searching…' : 'Search'}
        </button>
      </div>
      <label className="row small">
        Add to project
        <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          {sortedProjects().map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {googleMock() && <p className="settings__hint">Sample emails — add a Google Client ID in ⚙ Global settings to search your Gmail.</p>}
      {error === 'auth' ? (
        <p className="settings__hint">
          Gmail is not connected.{' '}
          <button className="btn btn--sm btn--primary" onClick={() => run(true)}>
            Connect Gmail
          </button>
        </p>
      ) : (
        error && <p className="widget__error">{error}</p>
      )}
      <div className="qa-email__list">
        {results?.map((t) => (
          <button key={t.id} className="mailrow" onClick={() => make(t)} title="Make this a task">
            <div className="mailrow__subject">
              {t.subject}
              <InboxBadge account={t.account} />
            </div>
            <div className="mailrow__meta">
              {t.from} · {new Date(t.date).toLocaleDateString()}
            </div>
            <div className="mailrow__snippet">{t.snippet}</div>
          </button>
        ))}
        {results && results.length === 0 && <p className="settings__hint">No emails match.</p>}
      </div>
    </div>
  )
}
