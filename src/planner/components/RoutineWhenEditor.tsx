import { store } from '../store'
import { describeWhen, hasWhen } from '../routineWhen'
import { CADENCE_LABEL, type Cadence, type RoutineItem, type RoutineWhen } from '../types'

const WEEK = [1, 2, 3, 4, 5, 6, 0]
const dayShort = (d: number) => new Date(2024, 0, 7 + d).toLocaleDateString(undefined, { weekday: 'short' })
const dayLong = (d: number) => new Date(2024, 0, 7 + d).toLocaleDateString(undefined, { weekday: 'long' })
const monthName = (m: number) => new Date(2024, m - 1, 1).toLocaleDateString(undefined, { month: 'long' })
const DAYS = [...Array.from({ length: 31 }, (_, i) => i + 1), -1]
const dayLabel = (d: number) => (d === -1 ? 'Last' : String(d))

/** Pick which days a routine falls on: weekdays, days of month, quarter start/end/day, a yearly date. */
export function RoutineWhenEditor({ item, locked }: { item: RoutineItem; locked?: boolean }) {
  const w: RoutineWhen = item.days ?? {}
  const set = (changes: Partial<RoutineWhen>) => store.patch('routineItems', item.id, { days: { ...w, ...changes } }, 'Changed when the routine falls')
  const toggle = (list: number[] | null | undefined, v: number) => {
    const s = new Set(list ?? [])
    if (s.has(v)) s.delete(v)
    else s.add(v)
    return [...s]
  }
  const chip = (on: boolean, label: string, onClick: () => void, title?: string) => (
    <button key={label} type="button" className={`rwhen__chip ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={onClick} title={title}>
      {label}
    </button>
  )
  return (
    <div className="occ__field occ__field--wide rwhen">
      <span>When</span>
      <div className="row wrap rwhen__top">
        <select
          value={item.cadence}
          disabled={locked}
          title={locked ? 'Follows its repeating task' : 'How often it comes up'}
          aria-label="How often"
          onChange={(e) => store.patch('routineItems', item.id, { cadence: e.target.value as Cadence }, 'Changed how often the routine comes up')}
        >
          {(Object.keys(CADENCE_LABEL) as Cadence[]).map((c) => (
            <option key={c} value={c}>
              {CADENCE_LABEL[c]}
            </option>
          ))}
        </select>
        <label className="row small">
          at
          <input type="time" value={w.time ?? ''} onChange={(e) => set({ time: e.target.value || null })} aria-label="Time of day" />
          {w.time && (
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => set({ time: null })}>
              Any time
            </button>
          )}
        </label>
      </div>

      {(item.cadence === 'weekly' || item.cadence === 'daily') && (
        <div className="rwhen__chips">
          {WEEK.map((d) => chip(!!w.weekdays?.includes(d), dayShort(d), () => set({ weekdays: toggle(w.weekdays, d) })))}
          {item.cadence === 'daily' && !w.weekdays?.length && <span className="small dim">Work days unless you pick days</span>}
        </div>
      )}

      {item.cadence === 'monthly' && (
        <>
          <div className="row wrap small">
            {chip((w.monthMode ?? 'days') === 'days', 'Days of the month', () => set({ monthMode: 'days' }))}
            {chip(w.monthMode === 'nth', 'A weekday', () => set({ monthMode: 'nth', ordinal: w.ordinal ?? 1, weekday: w.weekday ?? 1 }))}
          </div>
          {(w.monthMode ?? 'days') === 'days' ? (
            <div className="rwhen__grid">{DAYS.map((d) => chip(!!w.monthDays?.includes(d), dayLabel(d), () => set({ monthDays: toggle(w.monthDays, d) }), d === -1 ? 'Last day of the month' : d > 28 ? 'Shorter months use their last day' : undefined))}</div>
          ) : (
            <div className="row wrap">
              <select value={w.ordinal ?? 1} onChange={(e) => set({ ordinal: Number(e.target.value) })} aria-label="Which one">
                {[1, 2, 3, 4, -1].map((o) => (
                  <option key={o} value={o}>
                    {o === -1 ? 'Last' : ['First', 'Second', 'Third', 'Fourth'][o - 1]}
                  </option>
                ))}
              </select>
              <select value={w.weekday ?? 1} onChange={(e) => set({ weekday: Number(e.target.value) })} aria-label="Weekday">
                {WEEK.map((d) => (
                  <option key={d} value={d}>
                    {dayLong(d)}
                  </option>
                ))}
              </select>
              <span className="small dim">of each month</span>
            </div>
          )}
        </>
      )}

      {item.cadence === 'quarterly' && (
        <>
          <div className="row wrap small">
            {chip(w.quarterPos === 'start', 'Start of quarter', () => set({ quarterPos: 'start' }), 'First work day of the quarter')}
            {chip(w.quarterPos === 'end', 'End of quarter', () => set({ quarterPos: 'end' }), 'Last work day of the quarter')}
            {chip(w.quarterPos === 'day', 'A date in between', () => set({ quarterPos: 'day', quarterMonth: w.quarterMonth ?? 2, day: w.day ?? 15 }))}
          </div>
          {w.quarterPos === 'day' && (
            <div className="row wrap">
              <select value={w.day ?? 15} onChange={(e) => set({ day: Number(e.target.value) })} aria-label="Day">
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d === -1 ? 'Last day' : d}
                  </option>
                ))}
              </select>
              <span className="small">of the quarter’s</span>
              <select value={w.quarterMonth ?? 2} onChange={(e) => set({ quarterMonth: Number(e.target.value) })} aria-label="Month of the quarter">
                <option value={1}>1st month (Jan, Apr, Jul, Oct)</option>
                <option value={2}>2nd month (Feb, May, Aug, Nov)</option>
                <option value={3}>3rd month (Mar, Jun, Sep, Dec)</option>
              </select>
            </div>
          )}
        </>
      )}

      {item.cadence === 'yearly' && (
        <div className="row wrap">
          <select value={w.month ?? ''} onChange={(e) => set({ month: Number(e.target.value) || null, day: w.day ?? 1 })} aria-label="Month">
            <option value="">Month…</option>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
              <option key={m} value={m}>
                {monthName(m)}
              </option>
            ))}
          </select>
          <select value={w.day ?? 1} onChange={(e) => set({ day: Number(e.target.value) })} aria-label="Day">
            {DAYS.map((d) => (
              <option key={d} value={d}>
                {d === -1 ? 'Last day' : d}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="small dim">{hasWhen(item) ? `📅 ${describeWhen(item)} · shown on the calendar’s Routines row` : 'Pick days to show it on the calendar.'}</div>
    </div>
  )
}
