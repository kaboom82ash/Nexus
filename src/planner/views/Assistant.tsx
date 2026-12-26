import { useEffect, useRef, useState } from 'react'
import { store, usePlanner } from '../store'
import { Card, Empty, Segmented, errorText, useNav } from '../ui'
import { createTask, createWorkstream, logActivity, projectTree, workstreamsOf } from '../actions'
import { hasClaudeKey } from '../claude'
import { extractActionItems, meetingPrep, planNext, statusReport, type ProposedItem } from '../claudeHelpers'
import { googleMock, searchThreads } from '../google'
import { NOTE_ICON, NOTE_LABEL, isNoteLink, type NoteApp } from '../components/NoteLinks'
import type { Priority } from '../types'

type Tab = 'next' | 'meeting' | 'status' | 'prep'
const TAB_KEY = 'nexus.planner.assistantTab'

/** Runs one streamed request with a Stop button. */
function useRun() {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const ctl = useRef<AbortController | null>(null)
  useEffect(() => () => ctl.current?.abort(), [])
  const run = async (fn: (onText: (s: string) => void, signal: AbortSignal) => Promise<string>) => {
    ctl.current?.abort()
    const c = new AbortController()
    ctl.current = c
    setBusy(true)
    setErr(null)
    setText('')
    try {
      setText(await fn(setText, c.signal))
    } catch (e) {
      setErr(errorText(e))
    } finally {
      if (ctl.current === c) setBusy(false)
    }
  }
  return { text, busy, err, run, stop: () => ctl.current?.abort(), setText }
}

function Answer({ text, busy, err, onStop, children }: { text: string; busy: boolean; err: string | null; onStop: () => void; children?: React.ReactNode }) {
  if (!text && !busy && !err) return null
  return (
    <div className="ast__answer" aria-live="polite">
      {err && <div className="danger-text">{err}</div>}
      {text && <div className="ast__text">{text}</div>}
      {busy && (
        <div className="row">
          <span className="small dim">✨ Claude is thinking…</span>
          <button className="btn btn--sm btn--ghost" onClick={onStop}>
            Stop
          </button>
        </div>
      )}
      {!busy && text && <div className="row wrap ast__actions">{children}</div>}
    </div>
  )
}

function ProjectPick({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  usePlanner()
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Project">
      {projectTree((x) => x.status === 'active').map(({ project, depth }) => (
        <option key={project.id} value={project.id}>
          {'  '.repeat(depth)}
          {project.icon} {project.name}
        </option>
      ))}
    </select>
  )
}

function useFirstProject(): [string, (id: string) => void] {
  const [pid, setPid] = useState(() => projectTree((x) => x.status === 'active')[0]?.project.id ?? '')
  return [pid, setPid]
}

/* ---------- What should I do next? ---------- */

function NextTab() {
  const [minutes, setMinutes] = useState(90)
  const [focus, setFocus] = useState('')
  const r = useRun()
  const nav = useNav()
  return (
    <Card title="⏱ What should I do next?">
      <p className="small dim">Claude looks at today’s calendar, your open tasks and due routines, and lays out the time.</p>
      <div className="row wrap">
        <Segmented
          value={String(minutes)}
          onChange={(v) => setMinutes(Number(v))}
          options={[30, 60, 90, 120, 240].map((m) => ({ value: String(m), label: m < 60 ? `${m} min` : `${m / 60} h` }))}
        />
        <input className="grow" placeholder="Focus (optional): e.g. only client work, low energy…" value={focus} onChange={(e) => setFocus(e.target.value)} />
        <button className="btn btn--primary" disabled={r.busy} onClick={() => r.run((on, sig) => planNext(minutes, focus, on, sig))}>
          ✨ Plan my next {minutes < 120 ? `${minutes} minutes` : `${minutes / 60} hours`}
        </button>
      </div>
      <Answer text={r.text} busy={r.busy} err={r.err} onStop={r.stop}>
        <button className="btn btn--sm" onClick={() => navigator.clipboard?.writeText(r.text).then(() => nav.toast('Copied'))}>
          Copy
        </button>
        <button className="btn btn--sm btn--ghost" onClick={() => nav.go({ name: 'calendar' })}>
          📆 Open calendar
        </button>
      </Answer>
    </Card>
  )
}

/* ---------- Meeting notes → tasks ---------- */

interface Row extends ProposedItem {
  keep: boolean
  wsId: string // existing id, or 'new'
}

function MeetingTab() {
  const p = usePlanner()
  const nav = useNav()
  const [pid, setPid] = useFirstProject()
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [summary, setSummary] = useState('')
  const [rows, setRows] = useState<Row[] | null>(null)
  const project = pid ? p.get('projects', pid) : undefined
  const streams = pid ? workstreamsOf(pid) : []
  const taskIds = new Set(p.list('tasks').filter((t) => t.projectId === pid).map((t) => t.id))
  const noteLinks = p.list('links').filter((l) => isNoteLink(l) && (l.projectId === pid || (l.taskId && taskIds.has(l.taskId))))

  const propose = async () => {
    if (!project) return
    setBusy(true)
    setErr(null)
    setRows(null)
    try {
      const r = await extractActionItems(project, notes)
      setSummary(r.summary)
      setRows(
        r.items.map((it) => {
          const ws = streams.find((w) => w.name.toLowerCase() === it.workstream.toLowerCase())
          return { ...it, keep: it.owner.toLowerCase() === 'me' || it.owner === '', wsId: ws ? ws.id : it.newWorkstream ? 'new' : streams[0]?.id ?? 'new' }
        }),
      )
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const set = (i: number, ch: Partial<Row>) => setRows((rs) => rs && rs.map((r, j) => (j === i ? { ...r, ...ch } : r)))
  const kept = rows?.filter((r) => r.keep && r.title.trim()) ?? []

  const add = () => {
    if (!project || !kept.length) return
    store.transact(`Added ${kept.length} action item${kept.length > 1 ? 's' : ''} from meeting notes`, () => {
      const made = new Map<string, string>()
      for (const r of kept) {
        let wsId = r.wsId
        if (wsId === 'new') {
          const name = r.workstream.trim() || 'Meeting follow-ups'
          wsId = made.get(name.toLowerCase()) ?? createWorkstream(project.id, name).id
          made.set(name.toLowerCase(), wsId)
        }
        createTask({
          title: r.title.trim(),
          projectId: project.id,
          workstreamId: wsId,
          priority: r.priority,
          estimateHours: r.estimateHours || 0.5,
          dueDate: r.dueDate || null,
          notes: [r.owner && r.owner.toLowerCase() !== 'me' ? `Owner: ${r.owner}` : '', r.why ? `From the meeting: ${r.why}` : ''].filter(Boolean).join('\n'),
        })
      }
      logActivity(project.id, null, `Meeting notes → ${kept.length} task${kept.length > 1 ? 's' : ''}${summary ? `. ${summary}` : ''}`)
    })
    nav.toast(`Added ${kept.length} task${kept.length > 1 ? 's' : ''} to ${project.name}`)
    setRows(null)
    setNotes('')
    setSummary('')
  }

  return (
    <Card title="🎙 Meeting → tasks">
      <p className="small dim">
        Paste the notes or transcript. Claude proposes action items, each placed in a workstream; you approve which ones become tasks.
      </p>
      <div className="row wrap">
        <ProjectPick value={pid} onChange={(id) => { setPid(id); setRows(null) }} />
      </div>
      {noteLinks.length > 0 && (
        <div className="ast__notes">
          <span className="small dim">Linked notes in this project (open one, copy its text or transcript, paste it below):</span>
          <div className="row wrap">
            {noteLinks.slice(0, 12).map((l) => (
              <a key={l.id} className="btn btn--sm" href={l.url} target="_blank" rel="noreferrer">
                {NOTE_ICON[l.meta.app as NoteApp]} {l.title || NOTE_LABEL[l.meta.app as NoteApp]}
              </a>
            ))}
          </div>
        </div>
      )}
      <textarea
        className="ast__notesin"
        rows={8}
        placeholder="Paste meeting notes, an Otter transcript or a OneNote page here…"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
      <div className="row">
        <button className="btn btn--primary" disabled={busy || !notes.trim() || !project} onClick={propose}>
          {busy ? '✨ Reading the notes…' : '✨ Propose action items'}
        </button>
        <span className="small dim">Sends the notes, the project’s workstream names and its open task titles.</span>
      </div>
      {err && <div className="danger-text">{err}</div>}
      {rows && (
        <div className="ast__items">
          {summary && <p className="ast__summary">{summary}</p>}
          {!rows.length && <p className="small dim">No action items found.</p>}
          {rows.map((r, i) => (
            <div key={i} className={`ast__item ${r.keep ? '' : 'is-off'}`}>
              <input type="checkbox" checked={r.keep} onChange={(e) => set(i, { keep: e.target.checked })} aria-label={`Add “${r.title}”`} />
              <div className="grow">
                <input className="ast__title" value={r.title} onChange={(e) => set(i, { title: e.target.value })} aria-label="Task title" />
                <div className="row wrap small">
                  <select value={r.wsId} onChange={(e) => set(i, { wsId: e.target.value })} aria-label="Workstream">
                    {streams.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.icon ? `${w.icon} ` : ''}
                        {w.name}
                      </option>
                    ))}
                    <option value="new">＋ New: {r.workstream || 'Meeting follow-ups'}</option>
                  </select>
                  <select value={r.priority} onChange={(e) => set(i, { priority: e.target.value as Priority })} aria-label="Priority">
                    <option value="high">High</option>
                    <option value="med">Medium</option>
                    <option value="low">Low</option>
                  </select>
                  <input type="date" value={r.dueDate ?? ''} onChange={(e) => set(i, { dueDate: e.target.value || null })} aria-label="Due date" />
                  <input type="number" min={0.25} step={0.25} value={r.estimateHours} onChange={(e) => set(i, { estimateHours: Number(e.target.value) })} aria-label="Hours" className="ast__hrs" />
                  <span>h</span>
                  {r.owner && r.owner.toLowerCase() !== 'me' && <span className="ast__owner">👤 {r.owner}</span>}
                </div>
                {r.why && <div className="small dim">“{r.why}”</div>}
              </div>
            </div>
          ))}
          {rows.length > 0 && (
            <div className="row">
              <button className="btn btn--primary" disabled={!kept.length} onClick={add}>
                Add {kept.length} task{kept.length === 1 ? '' : 's'}
              </button>
              <button className="btn btn--ghost" onClick={() => setRows(null)}>
                Discard
              </button>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

/* ---------- Status report ---------- */

function StatusTab() {
  const p = usePlanner()
  const nav = useNav()
  const [pid, setPid] = useFirstProject()
  const [days, setDays] = useState('14')
  const [audience, setAudience] = useState('')
  const r = useRun()
  const project = pid ? p.get('projects', pid) : undefined
  return (
    <Card title="📝 Status report">
      <p className="small dim">Written from the project’s timeline: finished and open tasks, logged work and notes. Sends titles, dates and hours only.</p>
      <div className="row wrap">
        <ProjectPick value={pid} onChange={setPid} />
        <Segmented value={days} onChange={setDays} options={[{ value: '7', label: 'Week' }, { value: '14', label: '2 weeks' }, { value: '30', label: 'Month' }]} />
        <input placeholder="For (optional): client, my manager…" value={audience} onChange={(e) => setAudience(e.target.value)} />
        <button className="btn btn--primary" disabled={r.busy || !project} onClick={() => project && r.run((on, sig) => statusReport(project, Number(days), audience, on, sig))}>
          ✨ Write report
        </button>
      </div>
      <Answer text={r.text} busy={r.busy} err={r.err} onStop={r.stop}>
        <button
          className="btn btn--sm btn--primary"
          onClick={() => {
            if (!project) return
            logActivity(project.id, null, `Status report: ${r.text}`)
            nav.toast('Saved to the project’s timeline')
          }}
        >
          Save to timeline
        </button>
        <button className="btn btn--sm" onClick={() => navigator.clipboard?.writeText(r.text).then(() => nav.toast('Copied'))}>
          Copy
        </button>
      </Answer>
    </Card>
  )
}

/* ---------- Meeting prep ---------- */

function PrepTab() {
  const p = usePlanner()
  const nav = useNav()
  const contacts = p.list('contacts').sort((a, b) => a.name.localeCompare(b.name))
  const [cid, setCid] = useState(contacts[0]?.id ?? '')
  const r = useRun()
  const c = cid ? p.get('contacts', cid) : undefined
  if (!contacts.length)
    return (
      <Card title="🤝 Meeting prep">
        <Empty icon="👤" title="No contacts yet">
          Add people on the Contacts page or link them to tasks; then Claude can brief you before you meet them.
        </Empty>
      </Card>
    )
  return (
    <Card title="🤝 Meeting prep">
      <p className="small dim">A briefing from your tasks with this person, recent email subjects and snippets, and linked files.</p>
      <div className="row wrap">
        <select value={cid} onChange={(e) => setCid(e.target.value)} aria-label="Person">
          {contacts.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
              {x.company ? ` · ${x.company}` : ''}
            </option>
          ))}
        </select>
        <button
          className="btn btn--primary"
          disabled={r.busy || !c}
          onClick={() =>
            c &&
            r.run(async (on, sig) => {
              let emails: { subject: string; snippet: string; date: string }[] = []
              const addr = c.emails[0]
              if (addr && !googleMock()) {
                try {
                  emails = (await searchThreads(`from:${addr} OR to:${addr}`, 8)).map((t) => ({ subject: t.subject, snippet: t.snippet, date: t.date }))
                } catch {
                  /* not signed in to Google: brief from the planner alone */
                }
              }
              return meetingPrep(c.id, emails, on, sig)
            })
          }
        >
          ✨ Brief me
        </button>
      </div>
      <Answer text={r.text} busy={r.busy} err={r.err} onStop={r.stop}>
        <button className="btn btn--sm" onClick={() => navigator.clipboard?.writeText(r.text).then(() => nav.toast('Copied'))}>
          Copy
        </button>
      </Answer>
    </Card>
  )
}

/* ---------- Page ---------- */

export function AssistantView({ embedded = false }: { embedded?: boolean }) {
  const nav = useNav()
  const [tab, setTabState] = useState<Tab>(() => (localStorage.getItem(TAB_KEY) as Tab) || 'next')
  const setTab = (t: Tab) => {
    setTabState(t)
    localStorage.setItem(TAB_KEY, t)
  }
  return (
    <div className={embedded ? 'ast ast--embedded' : 'view ast'}>
      {!embedded && (
        <div className="view__head">
          <h2>✨ <span className="htext">Assistant</span></h2>
        </div>
      )}
      {!hasClaudeKey() ? (
        <Empty icon="✨" title="Add a Claude API key to use the assistant">
          The key stays in this browser.{' '}
          <button className="btn btn--sm btn--primary" onClick={() => nav.go({ name: 'settings' })}>
            Open Settings
          </button>
        </Empty>
      ) : (
        <>
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'next', label: '⏱ Next 90 minutes' },
              { value: 'meeting', label: '🎙 Meeting → tasks' },
              { value: 'status', label: '📝 Status report' },
              { value: 'prep', label: '🤝 Meeting prep' },
            ]}
          />
          {tab === 'next' && <NextTab />}
          {tab === 'meeting' && <MeetingTab />}
          {tab === 'status' && <StatusTab />}
          {tab === 'prep' && <PrepTab />}
          <p className="small dim ast__privacy">
            Requests go from this browser straight to Anthropic with your key. Only what each helper says it sends is included; file contents and
            email bodies are never sent unless you paste them.
          </p>
        </>
      )}
    </div>
  )
}
