import { useState } from 'react'
import { Modal } from '../../components/Modal'
import { newId, store, usePlanner } from '../store'
import { createTask, sortedProjects, workstreamsOf } from '../actions'
import { formatTime } from '../dates'
import { createEventOn, type CalEvent, type CalendarInfo } from '../google'
import { Segmented, useNav } from '../ui'

export interface EntryDraft {
  start: Date
  end: Date
  /** Pre-select a project or workstream ('p:id' / 'w:id'). */
  target?: string
}

type Kind = 'block' | 'event' | 'slot'

const toInput = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
const withTime = (day: Date, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  const d = new Date(day)
  d.setHours(h || 0, m || 0, 0, 0)
  return d
}

/**
 * Clicking empty time on the calendar: add a work block (a task booked here),
 * an event on one of your Google calendars, or a repeating time slot.
 */
export function NewEntryDialog({
  draft,
  calendars,
  onClose,
  onSlot,
  onEventAdded,
}: {
  draft: EntryDraft
  calendars: CalendarInfo[] | null
  onClose: () => void
  onSlot: (start: Date, end: Date, target?: string) => void
  onEventAdded: (ev: CalEvent) => void
}) {
  usePlanner()
  const nav = useNav()
  const [kind, setKind] = useState<Kind>(() => (localStorage.getItem('nexus.planner.newEntryKind') as Kind) || 'block')
  const [title, setTitle] = useState('')
  const [from, setFrom] = useState(toInput(draft.start))
  const [to, setTo] = useState(toInput(draft.end))
  const projects = sortedProjects().filter((x) => x.status === 'active')
  const firstWs = (pid: string) => workstreamsOf(pid)[0]?.id ?? ''
  const initial = (() => {
    const t = draft.target ?? localStorage.getItem('nexus.planner.newEntryTarget') ?? ''
    if (t.startsWith('w:')) {
      const w = store.get('workstreams', t.slice(2))
      if (w) return { p: w.projectId, w: w.id }
    }
    const pid = t.startsWith('p:') && store.get('projects', t.slice(2)) ? t.slice(2) : projects[0]?.id ?? ''
    return { p: pid, w: pid ? firstWs(pid) : '' }
  })()
  const [pid, setPid] = useState(initial.p)
  const [wid, setWid] = useState(initial.w)
  const writable = (calendars ?? []).filter((c) => c.writable)
  const [calId, setCalId] = useState(() => writable.find((c) => c.primary)?.id ?? writable[0]?.id ?? 'primary')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const start = withTime(draft.start, from)
  const end = withTime(draft.start, to)
  const minutes = Math.round((+end - +start) / 60_000)
  const okTime = minutes >= 15
  const pickKind = (k: Kind) => {
    setKind(k)
    localStorage.setItem('nexus.planner.newEntryKind', k)
  }

  const addBlock = () => {
    if (!title.trim() || !pid || !wid || !okTime) return
    store.transact(`Booked “${title.trim()}”`, () => {
      const t = createTask({ title: title.trim(), projectId: pid, workstreamId: wid, estimateHours: Math.round((minutes / 60) * 4) / 4 })
      store.put('blocks', { id: newId(), updatedAt: new Date().toISOString(), taskId: t.id, start: start.toISOString(), end: end.toISOString(), pinned: true })
    })
    localStorage.setItem('nexus.planner.newEntryTarget', `w:${wid}`)
    nav.toast(`Booked ${formatTime(start)}–${formatTime(end)}`)
    onClose()
  }
  const addEvent = async () => {
    if (!title.trim() || !okTime) return
    setBusy(true)
    setErr(null)
    try {
      const ev = await createEventOn(calId, title.trim(), start, end)
      nav.toast('Added to Google Calendar')
      onEventAdded({ ...ev, color: (calendars ?? []).find((c) => c.id === calId)?.color })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal onClose={onClose}>
      <div className="nentry">
        <h3>
          New entry · {start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
        </h3>
        <div className="nentry__kinds">
          <Segmented
            value={kind}
            onChange={pickKind}
            options={[
              { value: 'block', label: '🧱 Work block' },
              { value: 'event', label: '📅 Google event' },
              { value: 'slot', label: '🔁 Repeating slot' },
            ]}
          />
        </div>
        <div className="row nentry__time">
          <input type="time" value={from} step={900} onChange={(e) => setFrom(e.target.value)} aria-label="Start" />
          <span>to</span>
          <input type="time" value={to} step={900} onChange={(e) => setTo(e.target.value)} aria-label="End" />
          <span className="dim small">{okTime ? `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}h ` : ''}${minutes % 60 ? `${minutes % 60}m` : ''}` : 'at least 15 minutes'}</span>
        </div>
        {kind !== 'slot' && (
          <input
            autoFocus
            className="nentry__title"
            placeholder={kind === 'block' ? 'What will you work on?' : 'Event title'}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (kind === 'block' ? addBlock() : void addEvent())}
          />
        )}
        {kind === 'block' && (
          <>
            <div className="row nentry__pick">
              <select value={pid} onChange={(e) => { setPid(e.target.value); setWid(firstWs(e.target.value)) }} aria-label="Project">
                {projects.map((x) => (
                  <option key={x.id} value={x.id}>{x.name}</option>
                ))}
              </select>
              <select value={wid} onChange={(e) => setWid(e.target.value)} aria-label="Workstream">
                {workstreamsOf(pid).map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
            <p className="settings__hint">Makes a task in that workstream and books it here. Drag it later to move it.</p>
            <div className="row nentry__acts">
              <button className="btn btn--primary" disabled={!title.trim() || !wid || !okTime} onClick={addBlock}>＋ Book it</button>
              <button className="btn btn--ghost" onClick={onClose}>Cancel</button>
            </div>
          </>
        )}
        {kind === 'event' && (
          <>
            <div className="row nentry__pick">
              <select value={calId} onChange={(e) => setCalId(e.target.value)} aria-label="Calendar">
                {(writable.length ? writable : [{ id: 'primary', name: 'My calendar' } as CalendarInfo]).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <p className="settings__hint">This adds the event to your Google Calendar when you click Add.</p>
            {err && <p className="widget__error">{err}</p>}
            <div className="row nentry__acts">
              <button className="btn btn--primary" disabled={!title.trim() || !okTime || busy} onClick={() => void addEvent()}>{busy ? 'Adding…' : '＋ Add to Google Calendar'}</button>
              <button className="btn btn--ghost" onClick={onClose}>Cancel</button>
            </div>
          </>
        )}
        {kind === 'slot' && (
          <>
            <p className="settings__hint">A time slot repeats every week and is kept for one project or workstream; Plan my week fills it with that work.</p>
            <div className="row nentry__acts">
              <button className="btn btn--primary" disabled={!okTime} onClick={() => onSlot(start, end, wid ? `w:${wid}` : pid ? `p:${pid}` : undefined)}>Set up the slot…</button>
              <button className="btn btn--ghost" onClick={onClose}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
