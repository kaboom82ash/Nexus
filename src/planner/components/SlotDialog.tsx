import { useState } from 'react'
import { Modal } from '../../components/Modal'
import { store, newId, usePlanner } from '../store'
import { createWorkstream, sortedProjects, workstreamsOf } from '../actions'
import { DOW_SHORT, formatHours, timeToMinutes } from '../dates'
import type { RoutineSession } from '../types'

/** What a time slot is for, as one select value. */
type Target = string // 'p:<projectId>' | 'w:<workstreamId>' | 'new:<projectId>' | 'personal'

function targetOf(s: Pick<RoutineSession, 'projectId' | 'workstreamId'>): Target {
  if (!s.projectId) return 'personal'
  return s.workstreamId ? `w:${s.workstreamId}` : `p:${s.projectId}`
}

function toTime(min: number) {
  const m = Math.max(0, Math.min(24 * 60 - 1, min))
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

export interface SlotDraft {
  /** Edit this session; absent = create a new one. */
  sessionId?: string
  weekday: number
  startMin: number
  endMin: number
  /** Pre-select, e.g. the workstream page you came from. */
  target?: Target
}

/**
 * Chart a recurring time slot: "AI → Research, Mon–Fri 9–11". Plan my week
 * then fills the slot with that workstream's tasks.
 */
export function SlotDialog({ draft, onClose }: { draft: SlotDraft; onClose: () => void }) {
  const p = usePlanner()
  const existing = draft.sessionId ? p.get('routineSessions', draft.sessionId) : undefined
  const projects = sortedProjects().filter((x) => x.status !== 'done')
  const lastTarget = localStorage.getItem('nexus.planner.lastSlotTarget') ?? ''
  const validTarget = (t: string) =>
    (t.startsWith('p:') && !!p.get('projects', t.slice(2))) ||
    (t.startsWith('w:') && !!p.get('workstreams', t.slice(2))) ||
    t === 'personal'
  const [target, setTarget] = useState<Target>(() => {
    if (existing) return targetOf(existing)
    if (draft.target && validTarget(draft.target)) return draft.target
    if (validTarget(lastTarget)) return lastTarget
    return projects[0] ? `p:${projects[0].id}` : 'personal'
  })
  const [newName, setNewName] = useState('')
  const [label, setLabel] = useState(existing?.label ?? '')
  const [days, setDays] = useState<number[]>(existing?.weekdays ?? [draft.weekday])
  const [start, setStart] = useState(existing?.startTime ?? toTime(draft.startMin))
  const [end, setEnd] = useState(
    existing ? toTime(timeToMinutes(existing.startTime) + existing.minutes) : toTime(draft.endMin),
  )

  const minutes = timeToMinutes(end) - timeToMinutes(start)
  const canSave = minutes >= 15 && days.length > 0 && (!target.startsWith('new:') || newName.trim())

  const save = () => {
    if (!canSave) return
    store.transact(existing ? 'Changed time slot' : 'Added time slot', () => {
      let projectId: string | null = null
      let workstreamId: string | null = null
      if (target.startsWith('p:')) projectId = target.slice(2)
      else if (target.startsWith('w:')) {
        workstreamId = target.slice(2)
        projectId = store.get('workstreams', workstreamId)?.projectId ?? null
      } else if (target.startsWith('new:')) {
        projectId = target.slice(4)
        workstreamId = createWorkstream(projectId, newName.trim()).id
      }
      const fields = {
        projectId,
        workstreamId,
        label: projectId ? '' : label.trim() || 'Protected time',
        weekdays: [...days].sort((a, b) => a - b),
        startTime: start,
        minutes,
      }
      if (existing) store.patch('routineSessions', existing.id, fields)
      else store.put('routineSessions', { id: newId(), updatedAt: new Date().toISOString(), ...fields })
      if (projectId) localStorage.setItem('nexus.planner.lastSlotTarget', workstreamId ? `w:${workstreamId}` : `p:${projectId}`)
    })
    onClose()
  }

  return (
    <Modal onClose={onClose}>
      <div className="slotdlg">
        <h3>{existing ? 'Time slot' : 'New time slot'}</h3>
        <p className="settings__hint">
          Reserve recurring time for a workstream (or a whole project). “Plan my week” lays that workstream’s tasks into this
          slot, most urgent first.
        </p>
        <label className="slotdlg__field">
          For
          <select value={target} onChange={(e) => setTarget(e.target.value)} autoFocus>
            {projects.map((pr) => (
              <optgroup key={pr.id} label={`${pr.icon} ${pr.name}`}>
                <option value={`p:${pr.id}`}>{pr.name} — any workstream</option>
                {workstreamsOf(pr.id).map((w) => (
                  <option key={w.id} value={`w:${w.id}`}>
                    {pr.name} › {w.name}
                  </option>
                ))}
                <option value={`new:${pr.id}`}>{pr.name} › + new workstream…</option>
              </optgroup>
            ))}
            <option value="personal">🛡 Protected personal time (nothing gets scheduled)</option>
          </select>
        </label>
        {target.startsWith('new:') && (
          <label className="slotdlg__field">
            New workstream name
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. AI research" autoFocus />
          </label>
        )}
        {target === 'personal' && (
          <label className="slotdlg__field">
            Label
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Family time" />
          </label>
        )}
        <div className="slotdlg__field">
          Repeat on
          <div className="dows">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <button
                key={d}
                className={`dow ${days.includes(d) ? 'is-on' : ''}`}
                onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}
              >
                {DOW_SHORT[d].slice(0, 2)}
              </button>
            ))}
            <button className="btn btn--sm" onClick={() => setDays([1, 2, 3, 4, 5])}>
              Weekdays
            </button>
          </div>
        </div>
        <div className="row">
          <label className="slotdlg__field">
            From
            <input type="time" value={start} step={900} onChange={(e) => setStart(e.target.value || start)} />
          </label>
          <label className="slotdlg__field">
            To
            <input type="time" value={end} step={900} onChange={(e) => setEnd(e.target.value || end)} />
          </label>
          <span className="small dim">{minutes >= 15 ? `${formatHours(minutes / 60)} × ${days.length} = ${formatHours((minutes / 60) * days.length)} a week` : 'End must be after start'}</span>
        </div>
        <div className="row slotdlg__actions">
          {existing && (
            <button
              className="btn btn--danger"
              onClick={() => {
                store.remove('routineSessions', existing.id, 'Removed time slot')
                onClose()
              }}
            >
              Delete slot
            </button>
          )}
          <span className="grow" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--primary" onClick={save} disabled={!canSave}>
            {existing ? 'Save' : 'Add slot'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

/** "AI › Research" / "AI" / "🛡 Family time" for a session. */
export function slotName(s: RoutineSession): string {
  if (!s.projectId) return `🛡 ${s.label || 'Protected'}`
  const pr = store.get('projects', s.projectId)
  const ws = s.workstreamId ? store.get('workstreams', s.workstreamId) : undefined
  return `${pr?.icon ?? ''} ${pr?.name ?? 'Project'}${ws ? ` › ${ws.name}` : ''}`
}
