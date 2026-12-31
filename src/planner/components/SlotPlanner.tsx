import { useEffect, useState } from 'react'
import { usePlanner } from '../store'
import { addDays, formatHours, startOfDay, startOfWeek, ymd } from '../dates'
import { weekEvents } from '../scheduleOps'
import { bestSlot, daySlots, fourWeekLoad, slotLabel, suggestSlots, type SlotSuggestion } from '../slots'

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const timeRange = (s: SlotSuggestion) => {
  const t = (n: number) => new Date(n).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return `${t(s.start)}–${t(s.end)}`
}

/** Load the shown calendars for the four weeks so busy time counts (quietly; no sign-in prompt). */
function useFourWeekEvents() {
  const [, setTick] = useState(0)
  useEffect(() => {
    let alive = true
    const first = startOfWeek(new Date())
    Promise.all([0, 1, 2, 3].map((w) => weekEvents(addDays(first, 7 * w)).catch(() => [])))
      .then(() => alive && setTick((t) => t + 1))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
}

/**
 * Four weeks at a glance for setting up a task: how full each day is, the
 * workstream's slot days, the due date, and suggested slots to book: its
 * workstream's time first, then the next free time.
 */
export function SlotPlanner({
  projectId,
  workstreamId,
  hours,
  dueDate,
  taskId,
  value,
  onPick,
  color,
}: {
  projectId: string
  workstreamId: string
  hours: number
  dueDate?: string | null
  /** An existing task: its own bookings show, and are ignored as busy time. */
  taskId?: string
  value?: SlotSuggestion | null
  onPick: (s: SlotSuggestion | null) => void
  color?: string
}) {
  usePlanner()
  useFourWeekEvents()
  const [from, setFrom] = useState<string | null>(null)
  const today = ymd(new Date())
  const days = fourWeekLoad(workstreamId, taskId)
  const fromDate = from ? startOfDay(new Date(`${from}T00:00`)) : undefined
  const { planned, free } = suggestSlots({ projectId, workstreamId, hours, taskId })
  const dayOpen = fromDate ? daySlots({ projectId, workstreamId, hours, taskId, day: fromDate }) : []
  const best = bestSlot(planned, free, dueDate)
  const pickedDay = value ? ymd(new Date(value.start)) : null
  const suggestDays = new Set(fromDate ? [] : [...planned, ...free].map((s) => ymd(new Date(s.start))))

  const chip = (s: SlotSuggestion) => {
    const on = !!value && value.start === s.start && value.end === s.end
    const short = (s.end - s.start) / 3_600_000 < hours - 0.01
    return (
      <button
        key={`${s.kind}${s.start}`}
        type="button"
        className={`slotchip slotchip--${s.kind} ${on ? 'is-on' : ''}`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onPick(on ? null : s)}
        title={short ? `Only ${formatHours((s.end - s.start) / 3_600_000)} free here of ${formatHours(hours)}` : 'Book this time'}
      >
        {s.kind === 'ws' ? '🧭' : s.kind === 'project' ? '📁' : '🟢'} {fromDate ? timeRange(s) : slotLabel(s)}
        {short && <span className="slotchip__part"> · part</span>}
      </button>
    )
  }

  return (
    <div className="slotp" style={color ? { ['--c' as string]: color } : undefined}>
      <div className="slotp__grid" role="grid" aria-label="Next four weeks">
        {DOW.map((d) => (
          <div key={d} className="slotp__dow">
            {d}
          </div>
        ))}
        {days.map((d) => {
          const past = d.key < today
          const fill = d.capacityH ? Math.min(1, d.bookedH / d.capacityH) : 0
          const level = !d.workday ? 'off' : fill >= 0.85 ? 'full' : fill >= 0.5 ? 'busy' : 'open'
          const cls = [
            'slotp__day',
            `is-${level}`,
            past ? 'is-past' : '',
            d.key === today ? 'is-today' : '',
            d.key === dueDate ? 'is-due' : '',
            d.key === pickedDay ? 'is-picked' : '',
            suggestDays.has(d.key) ? 'is-suggested' : '',
            d.key === from ? 'is-from' : '',
          ].join(' ')
          const tip = [
            d.date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }),
            d.workday ? `${formatHours(d.bookedH)} taken of ${formatHours(d.capacityH)}` : 'Not a work day',
            d.wsSlotH ? `${formatHours(d.wsSlotH)} of this workstream's time` : '',
            d.taskH ? `${formatHours(d.taskH)} of this task booked` : '',
            d.key === dueDate ? 'Due' : '',
            past ? '' : 'Click to see every open slot this day',
          ]
            .filter(Boolean)
            .join('\n')
          return (
            <button
              key={d.key}
              type="button"
              className={cls}
              disabled={past}
              title={tip}
              aria-label={tip.replace(/\n/g, ', ')}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setFrom(from === d.key ? null : d.key)}
            >
              <span className="slotp__num">{d.date.getDate()}</span>
              {d.workday && (
                <span className="slotp__bar">
                  <span style={{ height: `${Math.round(fill * 100)}%` }} />
                </span>
              )}
              {d.wsSlotH > 0 && <span className="slotp__ws" aria-hidden />}
              {d.taskH > 0 && <span className="slotp__task" aria-hidden />}
              {d.key === dueDate && <span className="slotp__duemark" aria-hidden>⚑</span>}
            </button>
          )
        })}
      </div>
      <div className="slotp__legend small dim">
        <span><i className="slotp__key is-open" /> open</span>
        <span><i className="slotp__key is-busy" /> half full</span>
        <span><i className="slotp__key is-full" /> full</span>
        <span><i className="slotp__key slotp__key--ws" /> workstream time</span>
        {taskId && <span><i className="slotp__key slotp__key--task" /> booked</span>}
        {dueDate && <span>⚑ due</span>}
      </div>
      <div className="slotp__sugg">
        {fromDate ? (
          <>
            <div className="slotp__slabel">
              Open slots on {fromDate.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })} · {formatHours(hours || 0.5)} each
              <button type="button" className="linkbtn small" onMouseDown={(e) => e.preventDefault()} onClick={() => setFrom(null)}>
                back to suggestions
              </button>
            </div>
            <div className="slotp__chips slotp__chips--day">
              {dayOpen.length ? (
                dayOpen.map(chip)
              ) : (
                <span className="small dim">No open gap of {formatHours(hours || 0.5)} that day. Pick another day.</span>
              )}
            </div>
            <div className="slotp__legend small dim">
              <span>🧭 workstream time</span>
              <span>📁 project session</span>
              <span>🟢 open work hours</span>
            </div>
          </>
        ) : (
          <>
            {best && (
              <div className={`slotp__best ${value && value.start === best.slot.start ? 'is-on' : ''}`}>
                <span className="slotp__bestlabel">★ Suggested</span>
                <b>{slotLabel(best.slot)}</b>
                <span className="small dim">{best.why}</span>
                <span className="grow" />
                <button type="button" className="btn btn--sm btn--primary" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(value && value.start === best.slot.start ? null : best.slot)}>
                  {value && value.start === best.slot.start ? '✓ Picked' : 'Book this'}
                </button>
              </div>
            )}
            <div className="slotp__slabel">Time blocks <span className="dim">· click a day for all its open times</span></div>
            <div className="slotp__chips">
              {planned.length ? planned.map(chip) : <span className="small dim">No workstream or project time block set; showing open time below.</span>}
            </div>
            <div className="slotp__slabel">Next free time</div>
            <div className="slotp__chips">{free.length ? free.map(chip) : <span className="small dim">No free time in work hours over the next 4 weeks.</span>}</div>
          </>
        )}
      </div>
    </div>
  )
}
