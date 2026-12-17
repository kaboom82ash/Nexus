import { useEffect, useState } from 'react'
import { Modal } from '../../components/Modal'
import { store, usePlanner } from '../store'
import { DOW_SHORT, formatTime } from '../dates'
import { GoogleAuthNeeded, googleMock, upsertEvent, type CalendarInfo } from '../google'
import { getCalendars, setCopyTarget, useCalendarState } from '../calendars'
import { errorText } from '../ui'
import type { ScheduledBlock } from '../types'

type BlockState = 'new' | 'moved' | 'copied'

function stateOf(b: ScheduledBlock, target: string): BlockState {
  if (!b.gcalEventId || b.gcalCalendarId !== target) return 'new'
  return b.gcalStart === b.start && b.gcalEnd === b.end ? 'copied' : 'moved'
}

/**
 * Copy planned work blocks to a Google calendar so the plan is confirmed on
 * your real schedule. Lists what will be created or updated; nothing is
 * written until you click the confirm button.
 */
export function CopyToGoogle({ from, to, onClose }: { from: Date; to: Date; onClose: () => void }) {
  const p = usePlanner()
  const { state } = useCalendarState()
  const [cals, setCals] = useState<CalendarInfo[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [target, setTarget] = useState<string>(state.copyTarget ?? 'primary')
  const [includePast, setIncludePast] = useState(false)
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [busy, setBusy] = useState<{ done: number; of: number } | null>(null)
  const [result, setResult] = useState<string | null>(null)

  const load = (interactive: boolean) =>
    getCalendars(interactive).then(
      (l) => {
        setErr(null)
        setCals(l)
        const writable = l.filter((c) => c.writable)
        if (!writable.some((c) => c.id === target)) setTarget(writable.find((c) => c.primary)?.id ?? writable[0]?.id ?? 'primary')
      },
      (e) => setErr(e),
    )
  useEffect(() => {
    void load(false)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const now = Date.now()
  const blocks = p
    .list('blocks')
    .filter((b) => +new Date(b.start) >= +from && +new Date(b.start) < +to && (includePast || +new Date(b.end) > now))
    .sort((a, b) => a.start.localeCompare(b.start))
  const defaultPick = new Set(blocks.filter((b) => stateOf(b, target) !== 'copied').map((b) => b.id))
  const sel = picked ?? defaultPick
  const toggle = (id: string) => {
    const n = new Set(sel)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    setPicked(n)
  }
  const chosen = blocks.filter((b) => sel.has(b.id))
  const targetCal = cals?.find((c) => c.id === target)

  const copy = async () => {
    setCopyTarget(target)
    setBusy({ done: 0, of: chosen.length })
    setErr(null)
    let ok = 0
    try {
      for (const b of chosen) {
        const t = store.get('tasks', b.taskId)
        const pr = t ? store.get('projects', t.projectId) : undefined
        const ws = t ? store.get('workstreams', t.workstreamId) : undefined
        const sameCal = b.gcalCalendarId === target
        const res = await upsertEvent(target, sameCal ? b.gcalEventId : null, {
          title: `${t?.title ?? 'Work block'}${pr ? ` · ${pr.name}` : ''}`,
          start: new Date(b.start),
          end: new Date(b.end),
          description: `Planned in Nexus Planner.${pr ? `\nProject: ${pr.name}${ws ? ` › ${ws.name}` : ''}` : ''}`,
        })
        store.patch('blocks', b.id, { gcalEventId: res.id, gcalCalendarId: target, gcalStart: b.start, gcalEnd: b.end, pinned: true }, 'Copied to Google Calendar')
        ok++
        setBusy({ done: ok, of: chosen.length })
      }
      setResult(`Copied ${ok} block${ok === 1 ? '' : 's'} to ${targetCal?.name ?? 'Google Calendar'}${googleMock() ? ' (sample mode: nothing was sent)' : ''}.`)
      setPicked(new Set())
    } catch (e) {
      setErr(e)
      if (ok) setResult(`Copied ${ok} of ${chosen.length} before an error.`)
    } finally {
      setBusy(null)
    }
  }

  const label: Record<BlockState, string> = { new: 'new', moved: 'moved since copied: will update', copied: 'copied ✓' }

  return (
    <Modal onClose={busy ? () => {} : onClose}>
      <div className="plot gcopy">
        <div className="plot__head">
          <span className="plot__icon">📤</span>
          <div className="grow">
            <h3>Copy work blocks to Google Calendar</h3>
            <div className="small dim">
              {from.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} –{' '}
              {new Date(+to - 1).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
            </div>
          </div>
          <button className="icon-btn" aria-label="Close" onClick={onClose} disabled={!!busy}>
            ✕
          </button>
        </div>

        {err instanceof GoogleAuthNeeded ? (
          <p className="settings__hint">
            Google Calendar is not connected.{' '}
            <button className="btn btn--sm btn--primary" onClick={() => void load(true)}>
              Connect Calendar
            </button>
          </p>
        ) : err ? (
          <p className="widget__error">{errorText(err)}</p>
        ) : null}

        <label className="occ__field">
          <span>Copy into</span>
          <select value={target} onChange={(e) => { setTarget(e.target.value); setPicked(null) }} disabled={!cals || !!busy}>
            {(cals ?? []).filter((c) => c.writable).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.primary ? ' (main)' : ''}
              </option>
            ))}
            {!cals && <option value={target}>Loading calendars…</option>}
          </select>
        </label>
        <p className="small dim">
          Each block becomes one event (“task · project”). Copied blocks are pinned so “Plan my week” keeps them. Copying again updates the same event if you moved the block. Removing a block
          here does not delete its Google event.
        </p>

        <label className="small row">
          <input type="checkbox" checked={includePast} onChange={(e) => { setIncludePast(e.target.checked); setPicked(null) }} /> Include blocks already in the past
        </label>

        <div className="plot__list gcopy__list">
          {blocks.length === 0 && <p className="settings__hint">No work blocks in this range. Use “Plan my week” or drag tasks onto the calendar first.</p>}
          {blocks.map((b) => {
            const t = p.get('tasks', b.taskId)
            const pr = t ? p.get('projects', t.projectId) : undefined
            const st = stateOf(b, target)
            return (
              <label key={b.id} className={`plot__task ${sel.has(b.id) ? 'is-on' : ''}`}>
                <input type="checkbox" checked={sel.has(b.id)} onChange={() => toggle(b.id)} disabled={!!busy} />
                <span className="gcopy__when">
                  {DOW_SHORT[new Date(b.start).getDay()]} {new Date(b.start).getDate()} · {formatTime(new Date(b.start))}–{formatTime(new Date(b.end))}
                </span>
                <span className="pdot" style={{ background: pr?.color }} />
                <span className="grow">{t?.title ?? '(deleted task)'}</span>
                <span className={`gcopy__st gcopy__st--${st}`}>{label[st]}</span>
              </label>
            )
          })}
        </div>

        {result && <p className="ok-text small">{result}</p>}
        <div className="row plot__foot">
          <span className="small dim grow">{busy ? `Copying ${busy.done}/${busy.of}…` : 'Asks Google for permission to add events the first time.'}</span>
          <button className="btn" onClick={onClose} disabled={!!busy}>
            {result ? 'Close' : 'Cancel'}
          </button>
          <button className="btn btn--primary" disabled={!chosen.length || !!busy || !cals} onClick={() => void copy()}>
            Copy {chosen.length} to {targetCal?.name ?? 'Google'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
