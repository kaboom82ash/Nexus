import { useState } from 'react'
import { newId, store, usePlanner } from '../store'
import { touchTask } from '../actions'
import { formatHours, todayStr } from '../dates'
import { useNav } from '../ui'

type Entry = { id: string; at: string; text: string; hours?: number | null; taskId?: string | null; logged: boolean; planned?: boolean }

/** Work done on a workstream: efforts logged by hand, plus what happened on its tasks and its past planned blocks. */
export function workLogEntries(wsId: string): Entry[] {
  const taskIds = new Set(store.list('tasks').filter((t) => t.workstreamId === wsId).map((t) => t.id))
  const now = Date.now()
  const out: Entry[] = []
  for (const a of store.list('activity')) {
    if (a.kind === 'work' && a.workstreamId === wsId) out.push({ id: a.id, at: a.at, text: a.text, hours: a.hours, taskId: a.taskId, logged: true })
    else if (a.taskId && taskIds.has(a.taskId) && a.kind !== 'work') out.push({ id: a.id, at: a.at, text: a.text, taskId: a.taskId, logged: false })
  }
  for (const b of store.list('blocks')) {
    if (!taskIds.has(b.taskId) || +new Date(b.end) > now) continue
    const t = store.get('tasks', b.taskId)
    out.push({ id: b.id, at: b.start, text: `Planned work on “${t?.title ?? 'task'}”`, hours: (+new Date(b.end) - +new Date(b.start)) / 3_600_000, taskId: b.taskId, logged: false, planned: true })
  }
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

export function loggedHours(wsId: string, sinceDays?: number): number {
  const since = sinceDays ? Date.now() - sinceDays * 86_400_000 : 0
  return store
    .list('activity')
    .filter((a) => a.kind === 'work' && a.workstreamId === wsId && Date.parse(a.at) >= since)
    .reduce((s, a) => s + (a.hours ?? 0), 0)
}

export function WorkLog({ wsId }: { wsId: string }) {
  const p = usePlanner()
  const nav = useNav()
  const ws = p.get('workstreams', wsId)
  const [text, setText] = useState('')
  const [hours, setHours] = useState('')
  const [date, setDate] = useState(todayStr())
  const [taskId, setTaskId] = useState('')
  const [all, setAll] = useState(false)
  const [showAuto, setShowAuto] = useState(() => localStorage.getItem('nexus.planner.worklogAuto') !== '0')
  if (!ws) return null
  const tasks = p.list('tasks').filter((t) => t.workstreamId === wsId)
  const entries = workLogEntries(wsId).filter((e) => showAuto || e.logged)
  const shown = all ? entries : entries.slice(0, 12)

  const log = () => {
    const h = Number(hours)
    const what = text.trim()
    if (!what) return
    // Noon on the chosen day keeps the date right in every time zone.
    const at = date === todayStr() ? new Date().toISOString() : new Date(`${date}T12:00:00`).toISOString()
    store.transact('Logged work', () => {
      store.put('activity', {
        id: newId(),
        updatedAt: new Date().toISOString(),
        projectId: ws.projectId,
        taskId: taskId || null,
        workstreamId: wsId,
        kind: 'work',
        hours: Number.isFinite(h) && h > 0 ? Math.round(h * 100) / 100 : null,
        text: what,
        at,
      })
      if (taskId) touchTask(taskId)
    })
    setText('')
    setHours('')
  }

  let day = ''
  return (
    <div className="wlog">
      <div className="wlog__stats small">
        <span>
          <b>{formatHours(loggedHours(wsId, 7))}</b> logged this week
        </span>
        <span>
          <b>{formatHours(loggedHours(wsId, 30))}</b> in 30 days
        </span>
        <span>
          <b>{formatHours(loggedHours(wsId))}</b> in all
        </span>
      </div>
      <div className="wlog__form">
        <input
          className="grow"
          placeholder="What did you work on?"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') log()
            e.stopPropagation()
          }}
          aria-label="What you worked on"
        />
        <input className="num-sm" type="number" min={0} step={0.25} placeholder="h" value={hours} onChange={(e) => setHours(e.target.value)} aria-label="Hours" />
        <input type="date" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value || todayStr())} aria-label="Date" />
        <select value={taskId} onChange={(e) => setTaskId(e.target.value)} aria-label="Task (optional)">
          <option value="">No task</option>
          {tasks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.status === 'done' ? '✓ ' : ''}
              {t.title}
            </option>
          ))}
        </select>
        <button className="btn btn--sm btn--primary" disabled={!text.trim()} onClick={log}>
          + Log work
        </button>
      </div>
      <label className="small dim row">
        <input
          type="checkbox"
          checked={showAuto}
          onChange={(e) => {
            setShowAuto(e.target.checked)
            localStorage.setItem('nexus.planner.worklogAuto', e.target.checked ? '1' : '0')
          }}
        />{' '}
        Also show task changes and past planned blocks
      </label>
      {entries.length === 0 ? (
        <p className="small dim">Nothing logged yet.</p>
      ) : (
        <ul className="wlog__list">
          {shown.map((e) => {
            const d = new Date(e.at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
            const head = d !== day ? (day = d) : null
            const t = e.taskId ? p.get('tasks', e.taskId) : undefined
            return (
              <li key={e.id} className={`wlog__row ${e.logged ? 'is-logged' : e.planned ? 'is-planned' : 'is-auto'}`}>
                {head && <div className="wlog__day">{head}</div>}
                <div className="wlog__line">
                  <span className="wlog__mark">{e.logged ? '✎' : e.planned ? '▤' : '•'}</span>
                  <span className="grow">
                    {e.text}
                    {e.logged && t && (
                      <button className="linkbtn small" onClick={() => nav.openTask(t.id)}>
                        {' '}
                        · {t.title}
                      </button>
                    )}
                  </span>
                  {e.hours ? <span className="wlog__hrs">{formatHours(Math.round(e.hours * 100) / 100)}</span> : null}
                  {e.logged && (
                    <button className="icon-btn" aria-label="Remove this entry" title="Remove" onClick={() => store.remove('activity', e.id, 'Removed work entry')}>
                      ✕
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {entries.length > 12 && (
        <button className="btn btn--sm btn--ghost" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${entries.length}`}
        </button>
      )}
    </div>
  )
}
