import { useEffect, useMemo, useRef, useState } from 'react'
import { store, usePlanner } from '../store'
import { Card, Empty, errorText, useNav } from '../ui'
import { createTask, createWorkstream, logActivity, projectTree, workstreamsOf } from '../actions'
import { listEvents, type CalEvent } from '../google'
import { hasClaudeKey } from '../claude'
import {
  STATUS_LABEL,
  canCaptureTab,
  canRecord,
  fmtDuration,
  startRecording,
  stopRecording,
  summarize,
  transcribeFile,
  transcribeUrl,
  useRecorder,
  type MeetingLinks,
} from '../meetings'
import type { Meeting } from '../types'

const OPEN_KEY = 'nexus.planner.openMeeting'
const PRESET_KEY = 'nexus.planner.meetingPreset'

/** Opens the Meetings page on one meeting. */
export function openMeeting(go: ReturnType<typeof useNav>['go'], id: string) {
  sessionStorage.setItem(OPEN_KEY, id)
  go({ name: 'meetings' })
  window.dispatchEvent(new CustomEvent('nexus:open-meeting', { detail: id }))
}

const when = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** Project → workstream → task pickers, each optional. */
export function AttachPicker({ value, onChange }: { value: MeetingLinks; onChange: (v: MeetingLinks) => void }) {
  const p = usePlanner()
  const streams = value.projectId ? workstreamsOf(value.projectId) : []
  const tasks = value.projectId
    ? p
        .list('tasks')
        .filter((t) => t.projectId === value.projectId && (!value.workstreamId || t.workstreamId === value.workstreamId) && t.status !== 'done')
        .slice(0, 200)
    : []
  return (
    <div className="row wrap mtg__attach">
      <select
        value={value.projectId ?? ''}
        onChange={(e) => onChange({ projectId: e.target.value || null, workstreamId: null, taskId: null })}
        aria-label="Project"
      >
        <option value="">No project</option>
        {projectTree((x) => x.status === 'active').map(({ project, depth }) => (
          <option key={project.id} value={project.id}>
            {'  '.repeat(depth)}
            {project.icon} {project.name}
          </option>
        ))}
      </select>
      {value.projectId && (
        <select value={value.workstreamId ?? ''} onChange={(e) => onChange({ ...value, workstreamId: e.target.value || null, taskId: null })} aria-label="Workstream">
          <option value="">Any workstream</option>
          {streams.map((w) => (
            <option key={w.id} value={w.id}>
              {w.icon ? `${w.icon} ` : ''}
              {w.name}
            </option>
          ))}
        </select>
      )}
      {value.projectId && (
        <select
          value={value.taskId ?? ''}
          onChange={(e) => {
            const t = e.target.value ? p.get('tasks', e.target.value) : undefined
            onChange({ ...value, taskId: t?.id ?? null, workstreamId: t?.workstreamId ?? value.workstreamId ?? null })
          }}
          aria-label="Task"
        >
          <option value="">No task</option>
          {tasks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

/* ---------- Start: join, record, upload, link ---------- */

function Elapsed({ since }: { since: number }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [])
  const s = Math.floor((Date.now() - since) / 1000)
  return <>{`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`}</>
}

/** The red pill that stays on screen while recording, on every page. */
export function RecorderPill() {
  const r = useRecorder()
  const nav = useNav()
  if (!r.meetingId) return null
  return (
    <div className="mtg__pill" role="status">
      <button className="mtg__pilltext" onClick={() => openMeeting(nav.go, r.meetingId!)}>
        <span className="mtg__dot" /> Recording <Elapsed since={r.startedAt} />
      </button>
      <button className="btn btn--sm btn--danger" onClick={() => void stopRecording()}>
        ■ Stop
      </button>
    </div>
  )
}

function UpcomingCalls({ onPick }: { onPick: (e: CalEvent) => void }) {
  const [events, setEvents] = useState<CalEvent[] | null>(null)
  useEffect(() => {
    const now = new Date()
    listEvents(new Date(now.getTime() - 60 * 60_000), new Date(now.getTime() + 14 * 3_600_000))
      .then((es) => setEvents(es.filter((e) => e.joinUrl && !e.allDay && new Date(e.end) > now)))
      .catch(() => setEvents([]))
  }, [])
  if (!events?.length) return null
  return (
    <div className="mtg__upcoming">
      <span className="small dim">From your Google Calendar:</span>
      {events.slice(0, 6).map((e) => (
        <button key={e.id} className="mtg__call" onClick={() => onPick(e)}>
          <b>{e.title}</b>
          <span className="small dim">
            {new Date(e.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {callApp(e.joinUrl!)}
          </span>
        </button>
      ))}
    </div>
  )
}

function callApp(url: string) {
  if (/meet\.google/.test(url)) return 'Google Meet'
  if (/zoom\.us/.test(url)) return 'Zoom'
  if (/teams\./.test(url)) return 'Teams'
  if (/webex/.test(url)) return 'Webex'
  return 'Link'
}

function NewMeeting({ onOpen }: { onOpen: (id: string) => void }) {
  const p = usePlanner()
  const r = useRecorder()
  const [links, setLinks] = useState<MeetingLinks>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(PRESET_KEY) ?? '{}') as MeetingLinks
    } catch {
      return {}
    }
  })
  const [title, setTitle] = useState('')
  const [joinUrl, setJoinUrl] = useState('')
  const [joined, setJoined] = useState(false)
  const [mediaUrl, setMediaUrl] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const tab = canCaptureTab()
  const consent = p.settings.meetingConsentNote !== false

  const join = (url: string, name?: string) => {
    if (!/^https:\/\//i.test(url.trim())) {
      setErr('Paste the full meeting link, starting with https://')
      return
    }
    if (name) setTitle(name)
    setJoinUrl(url)
    window.open(url.trim(), '_blank', 'noopener')
    setJoined(true)
    setErr(null)
  }
  const record = async (mode: 'meeting' | 'mic') => {
    setErr(null)
    try {
      await startRecording(mode, links, title.trim())
      setJoined(false)
    } catch (e) {
      setErr(errorText(e))
    }
  }

  return (
    <Card title="🎙 New meeting notes">
      {r.meetingId ? (
        <div className="mtg__live">
          <span className="mtg__dot" /> Recording <Elapsed since={r.startedAt} />
          {r.mode === 'meeting' ? ' · meeting tab + your mic' : ' · microphone'}
          <button className="btn btn--danger" onClick={() => void stopRecording()}>
            ■ Stop and transcribe
          </button>
        </div>
      ) : (
        <>
          <div className="mtg__step">
            <span className="mtg__n">1</span>
            <div className="grow">
              <b>Join the call</b>
              <div className="row wrap">
                <input
                  className="grow"
                  placeholder="Paste a Google Meet, Zoom or Teams link"
                  value={joinUrl}
                  onChange={(e) => setJoinUrl(e.target.value)}
                  aria-label="Meeting link"
                />
                <button className="btn" disabled={!joinUrl.trim()} onClick={() => join(joinUrl)}>
                  ↗ Join
                </button>
              </div>
              <UpcomingCalls onPick={(e) => join(e.joinUrl!, e.title)} />
              <span className="small dim">Skip this for an in-person meeting, or if you are already in the call.</span>
            </div>
          </div>
          <div className="mtg__step">
            <span className="mtg__n">2</span>
            <div className="grow">
              <b>Name it and choose where the notes go</b>
              <input placeholder="Meeting name (optional: Claude names it)" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Meeting name" />
              <AttachPicker value={links} onChange={setLinks} />
            </div>
          </div>
          <div className="mtg__step">
            <span className="mtg__n">3</span>
            <div className="grow">
              <b>Record</b>
              <div className="row wrap">
                {tab && (
                  <button className={`btn btn--primary ${joined ? 'mtg__pulse' : ''}`} disabled={!canRecord()} onClick={() => void record('meeting')}>
                    ● Record the meeting tab
                  </button>
                )}
                <button className="btn" disabled={!canRecord()} onClick={() => void record('mic')}>
                  🎙 Record with microphone
                </button>
              </div>
              {tab ? (
                <span className="small dim">
                  For a call: your browser asks what to share. Choose the meeting’s tab, tick “Share tab audio”, then Share. Your mic is mixed in.
                  {joined && ' The call opened in a new tab: come back here and press Record.'}
                </span>
              ) : (
                <span className="small dim">
                  On a phone or iPad only the microphone can be recorded. To capture a call, use Chrome or Edge on a computer, or put the call on speaker.
                </span>
              )}
              {consent && <span className="small mtg__consent">Tell everyone in the meeting that you are recording it. In many places that is the law.</span>}
            </div>
          </div>
        </>
      )}
      {(err || r.error) && <div className="danger-text">{err || r.error}</div>}
      <details className="mtg__other">
        <summary>Or transcribe a recording you already have</summary>
        <div className="row wrap">
          <button className="btn" onClick={() => fileRef.current?.click()}>
            ⬆ Upload audio or video
          </button>
          <input
            ref={fileRef}
            type="file"
            hidden
            accept="audio/*,video/*,.m4a,.mp3,.mp4,.wav,.webm,.mov"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) onOpen(transcribeFile(f, links))
            }}
          />
        </div>
        <div className="row wrap">
          <input className="grow" placeholder="https://… link to an audio or video file" value={mediaUrl} onChange={(e) => setMediaUrl(e.target.value)} aria-label="Recording link" />
          <button
            className="btn"
            disabled={!/^https:\/\//i.test(mediaUrl.trim())}
            onClick={() => {
              onOpen(transcribeUrl(mediaUrl.trim(), links, title.trim()))
              setMediaUrl('')
            }}
          >
            Transcribe link
          </button>
        </div>
        <span className="small dim">
          The link must open the file itself (a Zoom cloud recording download, Dropbox, a direct .mp4 or .m4a), not a web page like YouTube. Uses the project, workstream and task chosen above.
        </span>
      </details>
    </Card>
  )
}

/* ---------- One meeting ---------- */

function ActionItems({ m }: { m: Meeting }) {
  const p = usePlanner()
  const nav = useNav()
  const streams = m.projectId ? workstreamsOf(m.projectId) : []
  const [pick, setPick] = useState<Record<number, boolean>>({})
  const [wsId, setWsId] = useState<string>(m.workstreamId ?? streams[0]?.id ?? 'new')
  const open = m.actionItems.map((a, i) => ({ a, i })).filter(({ a }) => !a.taskId)
  const chosen = open.filter(({ a, i }) => pick[i] ?? (a.owner.toLowerCase() === 'me' || a.owner === ''))
  const project = m.projectId ? p.get('projects', m.projectId) : undefined

  const add = () => {
    if (!project || !chosen.length) return
    store.transact(`Added ${chosen.length} task${chosen.length > 1 ? 's' : ''} from a meeting`, () => {
      const ws = wsId === 'new' ? createWorkstream(project.id, 'Meeting follow-ups').id : wsId
      const items = [...m.actionItems]
      for (const { a, i } of chosen) {
        const t = createTask({
          title: a.title,
          projectId: project.id,
          workstreamId: ws,
          dueDate: a.dueDate || null,
          estimateHours: 0.5,
          notes: [`From meeting: ${m.title} (${when(m.startedAt)})`, a.owner && a.owner.toLowerCase() !== 'me' ? `Owner: ${a.owner}` : '', a.why ? `“${a.why}”` : '']
            .filter(Boolean)
            .join('\n'),
        })
        items[i] = { ...a, taskId: t.id }
      }
      store.patch('meetings', m.id, { actionItems: items })
      logActivity(project.id, null, `Meeting “${m.title}” → ${chosen.length} task${chosen.length > 1 ? 's' : ''}`)
    })
    nav.toast(`Added ${chosen.length} task${chosen.length > 1 ? 's' : ''} to ${project.name}`)
    setPick({})
  }

  if (!m.actionItems.length) return <p className="small dim">No to-dos found in this meeting.</p>
  return (
    <div className="mtg__todos">
      {m.actionItems.map((a, i) => (
        <label key={i} className={`mtg__todo ${a.taskId ? 'is-done' : ''}`}>
          {a.taskId ? (
            <span className="mtg__made">✓</span>
          ) : (
            <input type="checkbox" checked={pick[i] ?? (a.owner.toLowerCase() === 'me' || a.owner === '')} onChange={(e) => setPick({ ...pick, [i]: e.target.checked })} />
          )}
          <span className="grow">
            {a.taskId ? (
              <button className="linkbtn" onClick={(e) => { e.preventDefault(); nav.openTask(a.taskId!) }}>
                {a.title}
              </button>
            ) : (
              a.title
            )}
            <span className="small dim">
              {[a.owner && a.owner.toLowerCase() !== 'me' ? `👤 ${a.owner}` : '', a.dueDate ? `due ${a.dueDate}` : ''].filter(Boolean).join(' · ')}
            </span>
            {a.why && <span className="small dim mtg__why">“{a.why}”</span>}
          </span>
        </label>
      ))}
      {open.length > 0 &&
        (project ? (
          <div className="row wrap">
            <select value={wsId} onChange={(e) => setWsId(e.target.value)} aria-label="Workstream for the tasks">
              {streams.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.icon ? `${w.icon} ` : ''}
                  {w.name}
                </option>
              ))}
              <option value="new">＋ New: Meeting follow-ups</option>
            </select>
            <button className="btn btn--primary" disabled={!chosen.length} onClick={add}>
              Add {chosen.length} task{chosen.length === 1 ? '' : 's'}
            </button>
          </div>
        ) : (
          <p className="small dim">Choose a project above to turn these into tasks.</p>
        ))}
    </div>
  )
}

function notesText(m: Meeting) {
  return [
    m.title,
    when(m.startedAt),
    '',
    m.summary,
    '',
    m.keyPoints.length ? 'Key points' : '',
    ...m.keyPoints.map((k) => `• ${k}`),
    '',
    m.actionItems.length ? 'To-dos' : '',
    ...m.actionItems.map((a) => `☐ ${a.title}${a.owner && a.owner.toLowerCase() !== 'me' ? ` (${a.owner})` : ''}${a.dueDate ? ` by ${a.dueDate}` : ''}`),
  ]
    .filter((x, i, arr) => !(x === '' && arr[i - 1] === ''))
    .join('\n')
}

function MeetingDetail({ m, onClose }: { m: Meeting; onClose: () => void }) {
  const nav = useNav()
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const lines = useMemo(() => m.transcript.split('\n').filter((l) => !q || l.toLowerCase().includes(q.toLowerCase())), [m.transcript, q])
  const working = m.status !== 'done' && m.status !== 'error'
  return (
    <div className="mtg__detail">
      <div className="row wrap">
        <button className="btn btn--ghost btn--sm" onClick={onClose}>
          ← All meetings
        </button>
        <span className={`chip mtg__st mtg__st--${m.status}`}>{STATUS_LABEL[m.status]}</span>
        <span className="small dim">
          {when(m.startedAt)}
          {m.durationSec ? ` · ${fmtDuration(m.durationSec)}` : ''} · {m.sourceName}
        </span>
      </div>
      <input
        className="mtg__title"
        value={m.title}
        onChange={(e) => store.patch('meetings', m.id, { title: e.target.value }, 'Renamed meeting')}
        aria-label="Meeting name"
      />
      <AttachPicker
        value={{ projectId: m.projectId, workstreamId: m.workstreamId, taskId: m.taskId }}
        onChange={(v) => store.patch('meetings', m.id, { projectId: v.projectId ?? null, workstreamId: v.workstreamId ?? null, taskId: v.taskId ?? null }, 'Moved meeting')}
      />
      {m.error && <div className={m.status === 'error' ? 'danger-text' : 'small dim'}>{m.error}</div>}
      {working && <p className="small dim">{m.status === 'transcribing' ? 'Transcribing. A one-hour meeting usually takes a few minutes; you can leave this page.' : STATUS_LABEL[m.status]}</p>}

      {m.summary && (
        <section className="mtg__sec">
          <h3>Summary</h3>
          <p>{m.summary}</p>
          {m.keyPoints.length > 0 && (
            <ul className="mtg__points">
              {m.keyPoints.map((k, i) => (
                <li key={i}>{k}</li>
              ))}
            </ul>
          )}
        </section>
      )}
      {m.status === 'done' && m.summary && (
        <section className="mtg__sec">
          <h3>To-dos</h3>
          <ActionItems m={m} />
        </section>
      )}

      <div className="row wrap">
        {m.transcript && !working && (
          <button
            className="btn"
            disabled={busy || !hasClaudeKey()}
            title={hasClaudeKey() ? '' : 'Add a Claude key in Settings'}
            onClick={async () => {
              setBusy(true)
              await summarize(m.id)
              setBusy(false)
            }}
          >
            ✨ {m.summary ? 'Summarize again' : 'Summarize'}
          </button>
        )}
        {m.summary && (
          <button
            className="btn"
            onClick={() => {
              void navigator.clipboard.writeText(notesText(m))
              nav.toast('Notes copied')
            }}
          >
            ⧉ Copy notes
          </button>
        )}
        <button
          className="btn btn--danger btn--ghost"
          onClick={() => {
            if (!confirm(`Delete “${m.title}” and its transcript?`)) return
            store.remove('meetings', m.id, 'Deleted meeting')
            onClose()
          }}
        >
          Delete
        </button>
      </div>

      {m.transcript && (
        <details className="mtg__transcript">
          <summary>Transcript ({m.transcript.split('\n').length} lines)</summary>
          <input placeholder="Find in transcript" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find in transcript" />
          <div className="mtg__lines">
            {lines.map((l, i) => {
              const mm = l.match(/^\[(\d+:\d\d)\] (Speaker \w+): (.*)$/)
              return mm ? (
                <p key={i}>
                  <span className="dim small">{mm[1]}</span> <b className={`mtg__spk mtg__spk--${mm[2].slice(-1)}`}>{mm[2]}</b> {mm[3]}
                </p>
              ) : (
                <p key={i}>{l}</p>
              )
            })}
          </div>
        </details>
      )}
    </div>
  )
}

/* ---------- The list ---------- */

function MeetingRow({ m, onOpen }: { m: Meeting; onOpen: () => void }) {
  const p = usePlanner()
  const pr = m.projectId ? p.get('projects', m.projectId) : undefined
  const ws = m.workstreamId ? p.get('workstreams', m.workstreamId) : undefined
  const todo = m.actionItems.filter((a) => !a.taskId).length
  return (
    <button className="mtg__row" onClick={onOpen}>
      <span className="mtg__rowmain">
        <b>{m.title || 'Untitled meeting'}</b>
        <span className="small dim">
          {when(m.startedAt)}
          {m.durationSec ? ` · ${fmtDuration(m.durationSec)}` : ''}
          {pr ? ` · ${pr.icon ?? ''} ${pr.name}` : ''}
          {ws ? ` / ${ws.name}` : ''}
        </span>
        {m.summary && <span className="small mtg__snip">{m.summary}</span>}
      </span>
      {m.status !== 'done' ? <span className={`chip mtg__st mtg__st--${m.status}`}>{STATUS_LABEL[m.status]}</span> : todo > 0 && <span className="chip chip--accent">{todo} to-do{todo > 1 ? 's' : ''}</span>}
    </button>
  )
}

/** Meetings linked to a workstream or task, for their pages. */
export function MeetingList({ workstreamId, taskId, projectId }: { workstreamId?: string; taskId?: string; projectId?: string }) {
  const p = usePlanner()
  const nav = useNav()
  if (p.settings.meetingsOn === false) return null
  const list = p
    .list('meetings')
    .filter((m) => (taskId ? m.taskId === taskId : workstreamId ? m.workstreamId === workstreamId : m.projectId === projectId))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  if (!list.length) return null
  return (
    <div className="mtg__mini">
      {list.slice(0, 8).map((m) => (
        <MeetingRow key={m.id} m={m} onOpen={() => openMeeting(nav.go, m.id)} />
      ))}
    </div>
  )
}

export function MeetingsView() {
  const p = usePlanner()
  const [openId, setOpenId] = useState<string | null>(() => sessionStorage.getItem(OPEN_KEY))
  const [q, setQ] = useState('')
  const [proj, setProj] = useState('')
  useEffect(() => {
    const on = (e: Event) => setOpenId((e as CustomEvent<string | null>).detail)
    window.addEventListener('nexus:open-meeting', on)
    return () => window.removeEventListener('nexus:open-meeting', on)
  }, [])
  const choose = (id: string | null) => {
    if (id) sessionStorage.setItem(OPEN_KEY, id)
    else sessionStorage.removeItem(OPEN_KEY)
    setOpenId(id)
    window.scrollTo({ top: 0 })
  }
  const open = openId ? p.get('meetings', openId) : undefined
  const all = p
    .list('meetings')
    .filter((m) => (!proj || m.projectId === proj) && (!q || `${m.title} ${m.summary} ${m.transcript}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))

  return (
    <div className="view">
      <div className="view__head">
        <h2>Meetings</h2>
      </div>
      {open ? (
        <Card title="">
          <MeetingDetail m={open} onClose={() => choose(null)} />
        </Card>
      ) : (
        <>
          <NewMeeting onOpen={choose} />
          <Card title={`🗂 Past meetings${all.length ? ` (${all.length})` : ''}`}>
            <div className="row wrap">
              <input className="grow" placeholder="Search titles, notes and transcripts" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search meetings" />
              <select value={proj} onChange={(e) => setProj(e.target.value)} aria-label="Filter by project">
                <option value="">All projects</option>
                {projectTree((x) => x.status === 'active').map(({ project, depth }) => (
                  <option key={project.id} value={project.id}>
                    {'  '.repeat(depth)}
                    {project.icon} {project.name}
                  </option>
                ))}
              </select>
            </div>
            {all.length ? (
              <div className="mtg__list">
                {all.map((m) => (
                  <MeetingRow key={m.id} m={m} onOpen={() => choose(m.id)} />
                ))}
              </div>
            ) : (
              <Empty icon="🎙" title={q || proj ? 'No meetings match' : 'No meetings yet'}>
                Record a call above, or upload a recording, and the transcript, summary and to-dos land here.
              </Empty>
            )}
          </Card>
        </>
      )}
    </div>
  )
}

/** Starts a new meeting on the Meetings page with these already chosen. */
export function startMeetingFor(go: ReturnType<typeof useNav>['go'], links: MeetingLinks) {
  sessionStorage.removeItem(OPEN_KEY)
  sessionStorage.setItem(PRESET_KEY, JSON.stringify(links))
  go({ name: 'meetings' })
  window.dispatchEvent(new CustomEvent('nexus:open-meeting', { detail: null }))
}

/** The Meetings tile on a workstream page. */
export function WsMeetings({ projectId, workstreamId }: { projectId: string; workstreamId: string }) {
  const nav = useNav()
  const p = usePlanner()
  const has = p.list('meetings').some((m) => m.workstreamId === workstreamId)
  return (
    <>
      <MeetingList workstreamId={workstreamId} />
      {!has && <p className="small dim">No meetings yet. Notes from meetings you record for this workstream show here, with their to-dos.</p>}
      <button className="btn btn--sm" onClick={() => startMeetingFor(nav.go, { projectId, workstreamId })}>
        🎙 New meeting notes
      </button>
    </>
  )
}

/** Meetings in a task's Context tab. */
export function TaskMeetings({ taskId, embedded }: { taskId: string; embedded?: boolean }) {
  const nav = useNav()
  const p = usePlanner()
  const t = p.get('tasks', taskId)
  if (!t || p.settings.meetingsOn === false) return null
  return (
    <div className="mtg__task">
      {!embedded && <div className="panel-sub">🎙 Meetings</div>}
      <MeetingList taskId={taskId} />
      <button className="btn btn--sm btn--ghost" onClick={() => startMeetingFor(nav.go, { projectId: t.projectId, workstreamId: t.workstreamId, taskId })}>
        ＋ Record or add a meeting for this task
      </button>
    </div>
  )
}
