import { useEffect, useMemo, useRef, useState } from 'react'
import { store, newId, usePlanner } from '../store'
import { compareUrgency, sortedProjects, workstreamsOf } from '../actions'
import {
  DOW_SHORT,
  addDays,
  atMinutes,
  formatDate,
  formatHours,
  formatTime,
  startOfDay,
  startOfWeek,
  timeToMinutes,
  ymd,
} from '../dates'
import { GoogleAuthNeeded, googleMock, moveEvent, type CalEvent } from '../google'
import { patchCachedEvent, replanWeek, weekEvents } from '../scheduleOps'
import { NewEntryDialog, type EntryDraft } from '../components/NewEntryDialog'
import { RoutineChip, RoutinesRow, useRoutineBlocks, useRoutinesOn } from '../components/CalendarRoutines'
import { RoutineDialog } from '../components/RoutineDialog'
import {
  DEFAULT_PLANNER_COLORS,
  PLANNER_COLOR_LABELS,
  calColor,
  getCalendars,
  isShown,
  linkedCalendars,
  setBlockColorBy,
  setCalColor,
  setLayer,
  setPlannerColor,
  setProjectCalendars,
  setShown,
  shownCalendarIds,
  useCalendarState,
  type PlannerColorKey,
} from '../calendars'
import { CopyToGoogle } from '../components/CopyToGoogle'
import { sessionIntervals, subtract, type Interval, type Shortfall } from '../scheduler'
import { TASK_MIME } from '../components/TaskRow'
import { EXCHANGE_PRESET_KEY } from './Exchange'
import { SlotDialog, slotName, type SlotDraft } from '../components/SlotDialog'
import { BlockCard, RoutineCard, SessionCard, useHoverCard } from '../components/CalHover'
import { Card, ProjectDot, Segmented, errorText, useNav, ColorSwatch } from '../ui'
import type { RoutineSession, ScheduledBlock, Task } from '../types'

const BLOCK_MIME = 'application/x-nexus-block'
const DAY_START = 6 * 60
const DAY_END = 23 * 60
const HOUR_PX = 64
const MIN = 60_000

type Mode = 'day' | 'week' | 'month'

function minutesOfDay(d: Date) {
  return d.getHours() * 60 + d.getMinutes()
}

/** Assign overlapping items to side-by-side lanes. */
function lanes<T extends { start: number; end: number }>(items: T[]): (T & { lane: number; lanes: number })[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end)
  const out: (T & { lane: number; lanes: number })[] = []
  let group: (T & { lane: number; lanes: number })[] = []
  let groupEnd = -Infinity
  const flush = () => {
    const n = Math.max(1, ...group.map((g) => g.lane + 1))
    for (const g of group) g.lanes = n
    out.push(...group)
    group = []
  }
  for (const it of sorted) {
    if (it.start >= groupEnd) {
      flush()
      groupEnd = -Infinity
    }
    const used = new Set(group.filter((g) => g.end > it.start).map((g) => g.lane))
    let lane = 0
    while (used.has(lane)) lane++
    group.push({ ...it, lane, lanes: 1 })
    groupEnd = Math.max(groupEnd, it.end)
  }
  flush()
  return out
}

function icsEscape(s: string) {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n')
}
function icsDate(d: Date) {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

function exportIcs(blocks: ScheduledBlock[], weekStart: Date) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nexus Planner//EN', 'CALSCALE:GREGORIAN']
  for (const b of blocks) {
    const t = store.get('tasks', b.taskId)
    const pr = t && store.get('projects', t.projectId)
    lines.push(
      'BEGIN:VEVENT',
      `UID:${b.id}@nexus-planner`,
      `DTSTAMP:${icsDate(new Date())}`,
      `DTSTART:${icsDate(new Date(b.start))}`,
      `DTEND:${icsDate(new Date(b.end))}`,
      `SUMMARY:${icsEscape(`${t?.title ?? 'Work block'}${pr ? ` (${pr.name})` : ''}`)}`,
      'END:VEVENT',
    )
  }
  lines.push('END:VCALENDAR')
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `planner-week-${ymd(weekStart)}.ics`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

/**
 * The calendar page; `embedded` is the compact this-week version on Home and project dashboards
 * (no side panel or page heading; calendars toggle from a chip row). `projectIds` highlights those
 * projects' work and fades the rest.
 */
export function CalendarView({ embedded = false, projectIds, initialMode, compact = false }: { embedded?: boolean; projectIds?: string[]; initialMode?: Mode; /** Just the day: no planning, copying or highlight controls. */ compact?: boolean } = {}) {
  const p = usePlanner()
  const nav = useNav()
  const [mode, setMode] = useState<Mode>(() => initialMode ?? (window.innerWidth < 700 ? 'day' : 'week'))
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()))
  const [events, setEvents] = useState<CalEvent[]>([])
  const [calError, setCalError] = useState<unknown>(null)
  const [overbooked, setOverbooked] = useState<Shortfall[] | null>(null)
  const [trayFilter, setTrayFilter] = useState<'week' | 'all'>('week')
  const [resizeUpdatesEstimate, setResizeUpdatesEstimate] = useState(false)
  const [drag, setDrag] = useState<{ id: string; end: number } | null>(null)
  // Drag on empty time to chart a slot: day index + minutes since midnight.
  const [sel, setSel] = useState<{ day: number; a: number; b: number } | null>(null)
  const [slot, setSlot] = useState<SlotDraft | null>(null)
  // Click on empty time: a new entry (work block, Google event or repeating slot).
  const [entry, setEntry] = useState<EntryDraft | null>(null)
  const [routineOpen, setRoutineOpen] = useState<string | null>(null)
  // An entry being dragged to a new time: where it would land.
  const [moving, setMoving] = useState<{ key: string; day: number; startMin: number; len: number } | null>(null)
  const hover = useHoverCard()
  // Highlight one project or workstream; everything else fades.
  const [focus, setFocus] = useState<string>(() => sessionStorage.getItem('nexus.planner.calFocus') ?? '')
  const setFocusKeep = (f: string) => {
    setFocus(f)
    sessionStorage.setItem('nexus.planner.calFocus', f)
  }
  const scrollRef = useRef<HTMLDivElement>(null)
  const { state: calState, calendars } = useCalendarState()
  const [copyOpen, setCopyOpen] = useState(false)

  const weekStart = startOfWeek(anchor)
  const days = mode === 'day' ? [anchor] : Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
  const rangeStart = days[0]
  const rangeEnd = addDays(days[days.length - 1], 1)

  // On a project dashboard, the project's linked calendars (when it has any) replace the Calendar page's set.
  const homeProject = embedded && projectIds?.length ? projectIds[0] : null
  const projCals = homeProject ? calState.projectCals[homeProject] ?? [] : []
  const loadEvents = async (interactive: boolean) => {
    setCalError(null)
    try {
      setEvents(await weekEvents(weekStart, interactive, projCals.length ? projCals : undefined))
    } catch (e) {
      setCalError(e)
      setEvents([])
    }
  }
  const shownKey = `${calendars ? shownCalendarIds(calendars).join(',') : ''}|${projCals.join(',')}|${JSON.stringify(calState.colors)}`
  useEffect(() => {
    void loadEvents(false)
  }, [weekStart.getTime(), shownKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Start the view around 8am.
    if (scrollRef.current) scrollRef.current.scrollTop = ((8 * 60 - DAY_START) / 60) * HOUR_PX
  }, [mode])

  const sessions = p.list('routineSessions')
  const routineBlocks = useRoutineBlocks(days, homeProject ? [homeProject] : null)
  const sessionList = useMemo(() => sessionIntervals(sessions, weekStart), [sessions, weekStart.getTime()]) // eslint-disable-line react-hooks/exhaustive-deps
  const blocks = p
    .list('blocks')
    .filter((b) => new Date(b.start) < rangeEnd && new Date(b.end) > rangeStart)

  const showBlocks = calState.layers.blocks
  const showSlots = calState.layers.slots
  // A block copied to Google shows once: as the block while that layer is on.
  const copiedIds = new Set(p.list('blocks').map((b) => b.gcalEventId).filter(Boolean) as string[])
  const visibleEvents = showBlocks ? events.filter((e) => !copiedIds.has(e.id)) : events
  const busy: Interval[] = events.filter((e) => !e.allDay).map((e) => ({ start: +new Date(e.start), end: +new Date(e.end) }))

  // Capacity per day: (work hours ∪ project sessions) − meetings, vs booked blocks.
  const capacity = (day: Date) => {
    const s = store.settings
    const base: Interval[] = []
    if (s.workDays.includes(day.getDay())) {
      base.push({ start: +atMinutes(day, timeToMinutes(s.workStart)), end: +atMinutes(day, timeToMinutes(s.workEnd)) })
    }
    for (const x of sessionList) {
      if (x.session.projectId && startOfDay(new Date(x.start)).getTime() === day.getTime()) base.push({ start: x.start, end: x.end })
    }
    // merge
    const merged: Interval[] = []
    for (const iv of base.sort((a, b) => a.start - b.start)) {
      const last = merged[merged.length - 1]
      if (last && iv.start <= last.end) last.end = Math.max(last.end, iv.end)
      else merged.push({ ...iv })
    }
    const personal = sessionList.filter((x) => !x.session.projectId).map((x) => ({ start: x.start, end: x.end }))
    const free = subtract(merged, [...busy, ...personal])
    const available = free.reduce((s2, iv) => s2 + iv.end - iv.start, 0) / 3_600_000
    const dayEnd = +addDays(day, 1)
    const booked =
      blocks
        .filter((b) => +new Date(b.start) >= +day && +new Date(b.start) < dayEnd)
        .reduce((s2, b) => s2 + (+new Date(b.end) - +new Date(b.start)), 0) / 3_600_000
    return { available, booked }
  }

  const fitsSession = (x: RoutineSession, t: Task) =>
    x.projectId === t.projectId && (!x.workstreamId || x.workstreamId === t.workstreamId)
  const isGeneral = (b: ScheduledBlock) => {
    const t = store.get('tasks', b.taskId)
    if (!t) return false
    const s = +new Date(b.start)
    return !sessionList.some((x) => fitsSession(x.session, t) && s >= x.start && s < x.end)
  }
  const focusMatch = (projectId: string | null | undefined, workstreamId: string | null | undefined) => {
    if (!focus) return !projectIds || (!!projectId && projectIds.includes(projectId))
    if (focus.startsWith('p:')) return projectId === focus.slice(2)
    return workstreamId === focus.slice(2)
  }

  // Pointer drag on empty time → new slot dialog.
  const minuteAt = (el: HTMLElement, clientY: number) => {
    const y = clientY - el.getBoundingClientRect().top
    const m = DAY_START + Math.round(((y / HOUR_PX) * 60) / 15) * 15
    return Math.max(DAY_START, Math.min(DAY_END, m))
  }
  const startSelect = (e: React.PointerEvent<HTMLDivElement>, dayIdx: number) => {
    const t = e.target as HTMLElement
    if (e.button !== 0 || !(t === e.currentTarget || t.classList.contains('cal-slot') || t.classList.contains('cal-session'))) return
    e.preventDefault()
    const el = e.currentTarget
    const a = minuteAt(el, e.clientY)
    setSel({ day: dayIdx, a, b: a })
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => setSel({ day: dayIdx, a, b: minuteAt(el, ev.clientY) })
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      const b = minuteAt(el, ev.clientY)
      setSel(null)
      let lo = Math.min(a, b)
      let hi = Math.max(a, b)
      // A click (no drag) proposes an hour.
      if (hi - lo < 15) {
        lo = Math.floor(lo / 30) * 30
        hi = Math.min(DAY_END, lo + 60)
      }
      const target = focus && (focus.startsWith('w:') || focus.startsWith('p:')) ? focus : undefined
      setEntry({ start: atMinutes(days[dayIdx], lo), end: atMinutes(days[dayIdx], hi), target })
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }

  const dropAt = (e: React.DragEvent, day: Date) => {
    e.preventDefault()
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const y = e.clientY - rect.top
    let mins = DAY_START + Math.round(((y / HOUR_PX) * 60) / 15) * 15
    mins = Math.max(DAY_START, Math.min(DAY_END - 15, mins))
    const start = atMinutes(day, mins)
    const taskId = e.dataTransfer.getData(TASK_MIME)
    const blockId = e.dataTransfer.getData(BLOCK_MIME)
    if (taskId) {
      const t = store.get('tasks', taskId)
      if (!t) return
      const len = Math.max(15, Math.round((t.estimateHours * 60) / 15) * 15 || 30)
      store.put(
        'blocks',
        { id: newId(), updatedAt: new Date().toISOString(), taskId, start: start.toISOString(), end: new Date(+start + len * MIN).toISOString(), pinned: true },
        `Scheduled “${t.title}”`,
      )
    } else if (blockId) {
      const b = store.get('blocks', blockId)
      if (!b) return
      const len = +new Date(b.end) - +new Date(b.start)
      store.patch('blocks', blockId, { start: start.toISOString(), end: new Date(+start + len).toISOString(), pinned: true }, 'Moved work block')
    }
  }

  /**
   * Press on an entry and drag it to another time or day; a press without a
   * drag is a click. Works with a mouse, pen or finger.
   */
  const startMove = (e: React.PointerEvent, key: string, startMs: number, endMs: number, onClick: () => void, onDrop: (start: Date, end: Date) => void) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const x0 = e.clientX
    const y0 = e.clientY
    const len = Math.round((endMs - startMs) / 60_000)
    const grab = minutesOfDay(new Date(startMs))
    let grabOffset: number | null = null
    let dragging = false
    let land: { day: number; startMin: number } | null = null
    // With a finger, hold for a moment before dragging, so a swipe still scrolls the calendar.
    const touch = e.pointerType === 'touch'
    let armed = !touch
    const holdTimer = touch
      ? window.setTimeout(() => {
          armed = true
          navigator.vibrate?.(15)
        }, 350)
      : 0
    const blockScroll = (ev: TouchEvent) => {
      if (armed) ev.preventDefault()
    }
    if (touch) window.addEventListener('touchmove', blockScroll, { passive: false })
    const where = (ev: PointerEvent) => {
      const col = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('.cal-day[data-day]')
      if (!col) return null
      const m = DAY_START + ((ev.clientY - col.getBoundingClientRect().top) / HOUR_PX) * 60
      if (grabOffset === null) grabOffset = m - grab
      const startMin = Math.max(DAY_START, Math.min(DAY_END - Math.min(len, 60), Math.round((m - grabOffset) / 15) * 15))
      return { day: Number(col.dataset.day), startMin }
    }
    const move = (ev: PointerEvent) => {
      const far = Math.hypot(ev.clientX - x0, ev.clientY - y0) >= 6
      if (!armed) {
        if (far) cancel()
        return
      }
      if (!dragging && !far) return
      dragging = true
      ev.preventDefault()
      land = where(ev) ?? land
      if (land) setMoving({ key, ...land, len })
    }
    const up = () => {
      window.clearTimeout(holdTimer)
      window.removeEventListener('touchmove', blockScroll)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      setMoving(null)
      if (!dragging) return onClick()
      if (!land) return
      const start = atMinutes(days[land.day], land.startMin)
      if (+start === startMs) return
      onDrop(start, new Date(+start + len * MIN))
    }
    function cancel() {
      window.clearTimeout(holdTimer)
      window.removeEventListener('touchmove', blockScroll)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      setMoving(null)
    }
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
  }

  const moveBlock = (b: ScheduledBlock, start: Date, end: Date) =>
    store.patch('blocks', b.id, { start: start.toISOString(), end: end.toISOString(), pinned: true }, 'Moved work block')

  const moveGoogleEvent = async (ev: CalEvent, start: Date, end: Date) => {
    const cal = calendars?.find((c) => c.id === (ev.calendarId ?? 'primary'))
    if (cal && !cal.writable) return nav.toast(`“${cal.name}” is read-only, so its events can’t be moved here`)
    const when = `${start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, ${formatTime(start)}–${formatTime(end)}`
    if (!confirm(`Move “${ev.title}” to ${when} on your Google Calendar? Guests are not notified.`)) return
    const moved = { ...ev, start: start.toISOString(), end: end.toISOString() }
    setEvents((list) => list.map((x) => (x.id === ev.id ? moved : x)))
    try {
      await moveEvent(ev.calendarId ?? 'primary', ev.id, start, end)
      patchCachedEvent(moved)
      nav.toast(`Moved “${ev.title}”`)
    } catch (err) {
      setEvents((list) => list.map((x) => (x.id === ev.id ? ev : x)))
      nav.toast(`Couldn’t move it: ${errorText(err)}`)
    }
  }

  const startResize = (e: React.PointerEvent, b: ScheduledBlock) => {
    e.preventDefault()
    e.stopPropagation()
    const startY = e.clientY
    const origEnd = +new Date(b.end)
    const minEnd = +new Date(b.start) + 15 * MIN
    const move = (ev: PointerEvent) => {
      const delta = Math.round((((ev.clientY - startY) / HOUR_PX) * 60) / 15) * 15
      setDrag({ id: b.id, end: Math.max(minEnd, origEnd + delta * MIN) })
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      const delta = Math.round((((ev.clientY - startY) / HOUR_PX) * 60) / 15) * 15
      const end = Math.max(minEnd, origEnd + delta * MIN)
      setDrag(null)
      if (end === origEnd) return
      store.transact('Resized work block', () => {
        store.patch('blocks', b.id, { end: new Date(end).toISOString(), pinned: true })
        if (resizeUpdatesEstimate) {
          const t = store.get('tasks', b.taskId)
          if (t) {
            const total = store
              .list('blocks')
              .filter((x) => x.taskId === t.id)
              .reduce((s2, x) => s2 + (+new Date(x.end) - +new Date(x.start)), 0)
            store.patch('tasks', t.id, { estimateHours: Math.round((total / 3_600_000) * 4) / 4 })
          }
        }
      })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const plan = () => {
    const res = replanWeek(weekStart, events)
    setOverbooked(res.overbooked)
    nav.toast(`Planned ${res.blocks.length} blocks${res.overbooked.length ? ` · ${res.overbooked.length} didn’t fit` : ''}`)
  }

  const shift = (n: number) => {
    if (mode === 'day') setAnchor(addDays(anchor, n))
    else if (mode === 'week') setAnchor(addDays(anchor, 7 * n))
    else {
      const d = new Date(anchor)
      d.setMonth(d.getMonth() + n, 1)
      setAnchor(startOfDay(d))
    }
  }

  const weekEndStr = ymd(addDays(weekStart, 6))
  const scheduledIds = new Set(p.list('blocks').filter((b) => new Date(b.end) > new Date()).map((b) => b.taskId))
  const tray = p
    .list('tasks')
    .filter((t) => t.status !== 'done' && !scheduledIds.has(t.id))
    .filter((t) => trayFilter === 'all' || t.thisWeek || (t.dueDate && t.dueDate <= weekEndStr))
    .filter((t) => focusMatch(t.projectId, t.workstreamId))
    .sort(compareUrgency)
    .slice(0, 60)

  const title =
    mode === 'month'
      ? anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
      : mode === 'day'
        ? anchor.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
        : `${weekStart.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${addDays(weekStart, 6).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`

  const hours = Array.from({ length: (DAY_END - DAY_START) / 60 }, (_, i) => DAY_START / 60 + i)
  const now = new Date()

  return (
    <div className={embedded ? 'cal-embed' : 'view view--calendar'}>
      <div className="view__head">
        {!embedded && <h2>Calendar</h2>}
        <div className="row">
          <button className="btn btn--sm" onClick={() => shift(-1)} aria-label="Previous">
            ←
          </button>
          <button className="btn btn--sm" onClick={() => setAnchor(startOfDay(new Date()))}>
            Today
          </button>
          <button className="btn btn--sm" onClick={() => shift(1)} aria-label="Next">
            →
          </button>
          <b className="cal-title">{title}</b>
        </div>
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: 'day', label: 'Day' },
            { value: 'week', label: 'Week' },
            { value: 'month', label: 'Month' },
          ]}
        />
        {!compact && (
        <select className="cal-focus" value={focus} onChange={(e) => setFocusKeep(e.target.value)} title="Highlight one project or workstream">
          <option value="">Show everything</option>
          {sortedProjects()
            .filter((pr) => pr.status === 'active')
            .map((pr) => (
              <optgroup key={pr.id} label={pr.name}>
                <option value={`p:${pr.id}`}>{pr.name} — all</option>
                {workstreamsOf(pr.id).map((w) => (
                  <option key={w.id} value={`w:${w.id}`}>
                    {pr.name} › {w.name}
                  </option>
                ))}
              </optgroup>
            ))}
        </select>
        )}
        {!compact && (
        <button className="btn btn--primary" onClick={plan} title="Fill each workstream's time slots and project's sessions with their tasks, around your meetings">
          ✨ Plan my week
        </button>
        )}
        {!embedded && (
        <button
          className="btn btn--sm"
          title="Export this day (or the whole planner) as Excel or PDF"
          onClick={() => {
            sessionStorage.setItem(EXCHANGE_PRESET_KEY, JSON.stringify({ what: 'day', date: ymd(mode === 'day' ? anchor : (startOfDay(new Date()) >= weekStart && startOfDay(new Date()) < addDays(weekStart, 7) ? startOfDay(new Date()) : weekStart)) }))
            nav.go({ name: 'exchange' })
          }}
        >
          ⬇ Excel / PDF
        </button>
        )}
        {!compact && (
        <button className="btn btn--sm" onClick={() => setCopyOpen(true)} title="Copy planned work blocks to one of your Google calendars, after you confirm">
          📤 Copy to Google
        </button>
        )}
        {embedded ? (
          <button className="btn btn--sm" onClick={() => nav.go({ name: 'calendar' })} title="Open the full calendar with the calendar list and unscheduled tasks">
            Full calendar ↗
          </button>
        ) : (
          <button className="btn btn--sm" onClick={() => exportIcs(p.list('blocks').filter((b) => new Date(b.start) >= weekStart && new Date(b.start) < addDays(weekStart, 7)), weekStart)}>
            Export .ics
          </button>
        )}
      </div>
      {calError instanceof GoogleAuthNeeded ? (
        <p className="settings__hint">
          Google Calendar is not connected, so meetings are not shown or avoided.{' '}
          <button className="btn btn--sm btn--primary" onClick={() => loadEvents(true)}>
            Connect Calendar
          </button>
        </p>
      ) : calError ? (
        <p className="widget__error">{errorText(calError)}</p>
      ) : googleMock() && !compact ? (
        <p className="settings__hint">Showing sample meetings — add a Google Client ID in ⚙ Global settings to use your calendar.</p>
      ) : null}
      {mode !== 'month' && !embedded && (
        <p className="settings__hint">
          Click empty time to add an entry (drag down to pick its length). Drag any entry to move it. Neon outlines mark time kept for a project or workstream; click a slot’s name to change it.
        </p>
      )}

      {embedded && !compact && <CalendarChips projectId={homeProject} onConnect={() => void loadEvents(false)} />}
      <div className={`cal-layout ${embedded ? 'cal-layout--embed' : ''}`}>
        <div className="cal-main">
          {mode === 'month' ? (
            <MonthGrid anchor={anchor} projectIds={homeProject ? [homeProject] : null} onOpenRoutine={setRoutineOpen} onPickDay={(d) => {
              setAnchor(d)
              setMode('day')
            }} />
          ) : (
            <>
              <div className="cal-head" style={{ gridTemplateColumns: `60px repeat(${days.length}, 1fr)` }}>
                <div />
                {days.map((d) => {
                  const cap = capacity(d)
                  const isToday = ymd(d) === ymd(now)
                  return (
                    <div key={+d} className={`cal-dayhead ${isToday ? 'is-today' : ''}`}>
                      <div>
                        {DOW_SHORT[d.getDay()]} <b>{d.getDate()}</b>
                      </div>
                      <div className="cap" title={`${formatHours(cap.booked)} booked of ${formatHours(cap.available)} free`}>
                        <div className={`cap__fill ${cap.booked > cap.available ? 'is-over' : ''}`} style={{ width: `${cap.available ? Math.min(100, (cap.booked / cap.available) * 100) : cap.booked ? 100 : 0}%` }} />
                      </div>
                      <div className="cap__text">
                        {formatHours(cap.booked)}/{formatHours(cap.available)}
                      </div>
                      {visibleEvents
                        .filter((e) => e.allDay && ymd(new Date(e.start)) <= ymd(d) && ymd(new Date(+new Date(e.end) - 1)) >= ymd(d))
                        .map((e) => (
                          <div key={e.id} className="allday" title={e.title} style={e.color ? { borderLeftColor: e.color, ['--ec' as string]: e.color } : undefined}>
                            {e.title}
                          </div>
                        ))}
                    </div>
                  )
                })}
              </div>
              <RoutinesRow days={days} projectIds={homeProject ? [homeProject] : null} onOpen={setRoutineOpen} />
              <div className="cal-scroll" ref={scrollRef}>
                <div className="cal-grid" style={{ gridTemplateColumns: `60px repeat(${days.length}, 1fr)`, height: hours.length * HOUR_PX }}>
                  <div className="cal-hours">
                    {hours.map((h) => (
                      <div key={h} className="cal-hour" style={{ height: HOUR_PX }}>
                        {formatTime(atMinutes(new Date(), h * 60)).replace(':00', '')}
                      </div>
                    ))}
                  </div>
                  {days.map((d, dayIdx) => {
                    const dayStart = +d
                    const dayEnd = +addDays(d, 1)
                    const top = (ms: number) => ((minutesOfDay(new Date(ms)) - DAY_START) / 60) * HOUR_PX
                    const height = (s: number, e: number) => Math.max(14, ((e - s) / 3_600_000) * HOUR_PX)
                    // Overlapping time slots sit side by side, like overlapping entries.
                    const daySessions = lanes(showSlots ? sessionList.filter((x) => x.start >= dayStart && x.start < dayEnd) : [])
                    const items = lanes([
                      ...visibleEvents
                        .filter((e) => !e.allDay && +new Date(e.start) < dayEnd && +new Date(e.end) > dayStart)
                        .map((e) => ({ kind: 'event' as const, id: e.id, start: Math.max(+new Date(e.start), dayStart), end: Math.min(+new Date(e.end), dayEnd), ev: e })),
                      ...(showBlocks ? blocks : [])
                        .filter((b) => +new Date(b.start) >= dayStart && +new Date(b.start) < dayEnd)
                        .map((b) => ({ kind: 'block' as const, id: b.id, start: +new Date(b.start), end: drag?.id === b.id ? drag.end : +new Date(b.end), b })),
                    ])
                    return (
                      <div
                        key={dayStart}
                        className="cal-day"
                        data-day={dayIdx}
                        onDragOver={(e) => {
                          if (e.dataTransfer.types.includes(TASK_MIME) || e.dataTransfer.types.includes(BLOCK_MIME)) e.preventDefault()
                        }}
                        onDrop={(e) => dropAt(e, d)}
                        onPointerDown={(e) => startSelect(e, dayIdx)}
                      >
                        {hours.map((h) => (
                          <div key={h} className="cal-slot" style={{ height: HOUR_PX }} />
                        ))}
                        {daySessions.map((x, i) => {
                          const pr = x.session.projectId ? p.get('projects', x.session.projectId) : null
                          const dim = !focusMatch(x.session.projectId, x.session.workstreamId) || (focus.startsWith('w:') && !x.session.workstreamId)
                          return (
                            <div
                              key={`s${i}`}
                              className={`cal-session ${pr ? 'is-neon' : 'is-personal'} ${x.session.workstreamId ? 'is-ws' : ''} ${dim ? 'is-dim' : ''}`}
                              style={{
                                top: top(x.start),
                                height: height(x.start, x.end),
                                left: x.lanes > 1 ? `${(x.lane / x.lanes) * 100}%` : undefined,
                                width: x.lanes > 1 ? `${100 / x.lanes}%` : undefined,
                                right: x.lanes > 1 ? 'auto' : undefined,
                                ['--neon' as string]: pr ? calState.plannerColors[x.session.workstreamId ? 'slots' : 'sessions'] : undefined,
                                background: pr ? `${calState.plannerColors[x.session.workstreamId ? 'slots' : 'sessions']}${x.session.workstreamId ? '33' : '22'}` : undefined,
                                borderColor: pr ? calState.plannerColors[x.session.workstreamId ? 'slots' : 'sessions'] : undefined,
                                ['--pc' as string]: pr?.color,
                              }}
                              aria-label={`${slotName(x.session)} · ${formatTime(new Date(x.start))}–${formatTime(new Date(x.end))}`}
                              {...hover.bind(() => <SessionCard session={x.session} start={x.start} end={x.end} blocks={blocks} />, !!moving || !!sel)}
                            >
                              <button
                                className="cal-session__name"
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={() => setSlot({ sessionId: x.session.id, weekday: d.getDay(), startMin: 0, endMin: 0 })}
                              >
                                {slotName(x.session)}
                              </button>
                            </div>
                          )
                        })}
                        {showSlots &&
                          lanes(routineBlocks.filter((x) => x.start >= dayStart && x.start < dayEnd)).map((x) => {
                            const pr = x.item.projectId ? p.get('projects', x.item.projectId) : null
                            const c = calState.plannerColors.sessions
                            return (
                              <div
                                key={`r${x.item.id}`}
                                className={`cal-session is-neon is-routine ${focusMatch(x.item.projectId ?? null, x.item.workstreamId ?? null) ? '' : 'is-dim'}`}
                                style={{
                                  top: top(x.start),
                                  height: height(x.start, x.end),
                                  left: x.lanes > 1 ? `${(x.lane / x.lanes) * 100}%` : undefined,
                                  width: x.lanes > 1 ? `${100 / x.lanes}%` : undefined,
                                  right: x.lanes > 1 ? 'auto' : undefined,
                                  ['--neon' as string]: c,
                                  background: `${c}22`,
                                  borderColor: c,
                                  ['--pc' as string]: pr?.color,
                                }}
                                aria-label={`${x.item.title} (work session plan) · ${formatTime(new Date(x.start))}–${formatTime(new Date(x.end))}`}
                                {...hover.bind(() => <RoutineCard item={x.item} start={x.start} end={x.end} />, !!moving || !!sel)}
                              >
                                <button className="cal-session__name" onPointerDown={(e) => e.stopPropagation()} onClick={() => setRoutineOpen(x.item.id)}>
                                  🧱 {x.item.title}
                                </button>
                              </div>
                            )
                          })}
                        {sel && sel.day === dayIdx && (
                          <div
                            className="cal-sel"
                            style={{ top: ((Math.min(sel.a, sel.b) - DAY_START) / 60) * HOUR_PX, height: Math.max(4, (Math.abs(sel.b - sel.a) / 60) * HOUR_PX) }}
                          >
                            {formatTime(atMinutes(d, Math.min(sel.a, sel.b)))}–{formatTime(atMinutes(d, Math.max(sel.a, sel.b)))}
                          </div>
                        )}
                        {items.map((it) => {
                          const style = {
                            top: top(it.start),
                            height: height(it.start, it.end),
                            left: `calc(${(it.lane / it.lanes) * 100}% + 2px)`,
                            width: `calc(${100 / it.lanes}% - 4px)`,
                          }
                          if (it.kind === 'event') {
                            return (
                              <div
                                key={it.id}
                                className={`cal-event ${moving?.key === `e:${it.id}` ? 'is-moving' : ''}`}
                                style={it.ev.color ? { ...style, borderLeftColor: it.ev.color, background: `${it.ev.color}2e` } : style}
                                role="link"
                                tabIndex={0}
                                title={`${it.ev.title} · click to open, drag to move`}
                                onKeyDown={(e) => e.key === 'Enter' && it.ev.url && window.open(it.ev.url, '_blank', 'noopener')}
                                onPointerDown={(e) =>
                                  startMove(e, `e:${it.id}`, +new Date(it.ev.start), +new Date(it.ev.end), () => it.ev.url && window.open(it.ev.url, '_blank', 'noopener'), (s2, e2) => void moveGoogleEvent(it.ev, s2, e2))
                                }
                              >
                                <b>{formatTime(new Date(it.ev.start))}</b> {it.ev.title}
                              </div>
                            )
                          }
                          const t = p.get('tasks', it.b.taskId)
                          const pr = t && p.get('projects', t.projectId)
                          const overdue = t && t.dueDate && ymd(new Date(it.b.start)) > t.dueDate
                          const dimBlock = !focusMatch(t?.projectId, t?.workstreamId)
                          const confirmed = !!it.b.gcalEventId && it.b.gcalStart === it.b.start && it.b.gcalEnd === it.b.end
                          const byStatus = calState.blockColorBy === 'status'
                          const bg = byStatus ? calState.plannerColors[confirmed ? 'confirmed' : 'planned'] : pr?.color ?? 'var(--accent)'
                          return (
                            <div
                              key={it.id}
                              className={`cal-block ${it.lanes > 1 ? 'is-narrow' : ''} ${moving?.key === `b:${it.id}` ? 'is-moving' : ''} ${!isGeneral(it.b) ? 'is-insession' : ''} ${byStatus ? 'is-status' : ''} ${confirmed ? 'is-confirmed' : ''} ${it.end.valueOf() - it.start.valueOf() <= 45 * 60_000 ? 'is-short' : ''} ${isGeneral(it.b) ? 'is-general' : ''} ${t?.status === 'done' ? 'is-done' : ''} ${overdue ? 'is-late' : ''} ${dimBlock ? 'is-dim' : ''}`}
                              style={{ ...style, background: bg, ['--pc' as string]: pr?.color ?? 'var(--accent)' }}
                              onPointerDown={(e) => {
                                if ((e.target as HTMLElement).closest('.cal-block__x, .cal-block__resize')) return
                                startMove(e, `b:${it.id}`, +new Date(it.b.start), +new Date(it.b.end), () => t && nav.openTask(t.id), (s2, e2) => moveBlock(it.b, s2, e2))
                              }}
                              aria-label={`${t?.title ?? ''}${t ? ` · ${p.get('workstreams', t.workstreamId)?.name ?? ''}` : ''}${confirmed ? ' · on Google Calendar' : it.b.gcalEventId ? ' · moved since it was copied to Google' : ' · planned, not on Google Calendar yet'}${it.b.pinned ? ' · pinned' : ''}${isGeneral(it.b) ? ' · outside project sessions' : ''}`}
                              {...hover.bind(() => {
                                const bs = +new Date(it.b.start)
                                const inS = sessionList.find((x) => x.session.projectId && x.start <= bs && x.end > bs) ?? null
                                return <BlockCard block={it.b} blocks={blocks} session={inS} />
                              }, !!moving || !!sel)}
                            >
                              <div className="cal-block__title">
                                {it.b.gcalEventId ? (it.b.gcalStart === it.b.start && it.b.gcalEnd === it.b.end ? '✅ ' : '🔄 ') : it.b.pinned && '📌 '}
                                {t?.title ?? '(deleted task)'}
                              </div>
                              <div className="cal-block__time">
                                {formatTime(new Date(it.start))}–{formatTime(new Date(it.end))}
                              </div>
                              <button
                                className="cal-block__x"
                                onPointerDown={(e) => e.stopPropagation()}
                                title="Remove block"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  store.remove('blocks', it.b.id, 'Removed work block')
                                }}
                              >
                                ✕
                              </button>
                              <div className="cal-block__resize" onPointerDown={(e) => startResize(e, it.b)} title="Drag to change length" />
                            </div>
                          )
                        })}
                        {moving && moving.day === dayIdx && (
                          <div className="cal-ghost" style={{ top: ((moving.startMin - DAY_START) / 60) * HOUR_PX, height: Math.max(14, (moving.len / 60) * HOUR_PX) }}>
                            {formatTime(atMinutes(d, moving.startMin))}–{formatTime(atMinutes(d, moving.startMin + moving.len))}
                          </div>
                        )}
                        {ymd(d) === ymd(now) && minutesOfDay(now) >= DAY_START && (
                          <div className="cal-now" style={{ top: top(+now) }} />
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            </>
          )}
        </div>

        {!embedded && (
        <aside className="cal-side">
          <CalendarsCard onConnect={() => loadEvents(true)} />
          {overbooked && overbooked.length > 0 && (
            <Card title={`Overbooked · ${overbooked.length}`} className="overbooked">
              {overbooked.map((o) => {
                const t = p.get('tasks', o.taskId)
                if (!t) return null
                return (
                  <div key={o.taskId} className="obrow" onClick={() => nav.openTask(t.id)}>
                    <span className={o.reason === 'due' ? 'danger-text' : 'warn-text'}>{o.reason === 'due' ? '⛔' : '⚠'}</span>
                    <span className="grow">{t.title}</span>
                    <span className="small">
                      short {formatHours(o.missingHours)}
                      {o.reason === 'due' && t.dueDate ? ` before ${formatDate(t.dueDate)}` : ' this week'}
                    </span>
                  </div>
                )
              })}
              <p className="settings__hint">Add sessions on Routines, move the due date, or drag the task onto any free time.</p>
            </Card>
          )}
          <Card
            title="Unscheduled"
            actions={
              <Segmented
                value={trayFilter}
                onChange={setTrayFilter}
                options={[
                  { value: 'week', label: 'This week' },
                  { value: 'all', label: 'All' },
                ]}
              />
            }
          >
            <p className="settings__hint">Drag a task onto the calendar to book it.</p>
            {tray.map((t) => {
              const pr = p.get('projects', t.projectId)
              return (
                <div
                  key={t.id}
                  className="traytask"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(TASK_MIME, t.id)
                    e.dataTransfer.effectAllowed = 'move'
                  }}
                  onClick={() => nav.openTask(t.id)}
                >
                  <ProjectDot project={pr} />
                  <span className="grow">{t.title}</span>
                  <span className="small dim">{formatHours(t.estimateHours)}</span>
                </div>
              )
            })}
            {tray.length === 0 && <p className="settings__hint">Everything is scheduled.</p>}
          </Card>
          <label className="small row">
            <input type="checkbox" checked={resizeUpdatesEstimate} onChange={(e) => setResizeUpdatesEstimate(e.target.checked)} />
            Resizing a block updates the task’s estimate
          </label>
          <div className="legend small dim">
            <div><span className="legend__sw legend__sw--block" /> work block (📌 = placed by you, kept by “Plan my week”)</div>
            <div><span className="legend__sw legend__sw--general" /> dashed = outside its workstream’s slots</div>
            <div><span className="legend__sw legend__sw--session" /> time slot (project or workstream)</div>
            <div><span className="legend__sw legend__sw--event" /> Google Calendar event (in its calendar’s colour)</div>
            <div>✅ copied to Google · 🔄 moved since copied</div>
          </div>
        </aside>
        )}
      </div>
      {hover.card}
      {slot && <SlotDialog draft={slot} onClose={() => setSlot(null)} />}
      {routineOpen && <RoutineDialog itemId={routineOpen} onClose={() => setRoutineOpen(null)} />}
      {entry && (
        <NewEntryDialog
          draft={entry}
          calendars={calendars ?? null}
          onClose={() => setEntry(null)}
          onSlot={(s2, e2, target) => {
            setEntry(null)
            setSlot({ weekday: s2.getDay(), startMin: minutesOfDay(s2), endMin: minutesOfDay(e2), target })
          }}
          onEventAdded={(ev) => {
            patchCachedEvent(ev)
            setEvents((list) => [...list.filter((x) => x.id !== ev.id), ev])
          }}
        />
      )}
      {copyOpen && <CopyToGoogle from={rangeStart} to={rangeEnd} onClose={() => setCopyOpen(false)} />}
    </div>
  )
}

function MonthGrid({ anchor, onPickDay, projectIds, onOpenRoutine }: { anchor: Date; onPickDay: (d: Date) => void; projectIds?: string[] | null; onOpenRoutine: (id: string) => void }) {
  const p = usePlanner()
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
  const start = startOfWeek(first)
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i))
  const { byDay: routinesOn } = useRoutinesOn(cells, projectIds, 'all')
  const tasks = p.list('tasks').filter((t) => t.status !== 'done' && t.dueDate)
  const blocks = p.list('blocks')
  return (
    <div className="month">
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
        <div key={d} className="month__dow">
          {d}
        </div>
      ))}
      {cells.map((d) => {
        const key = ymd(d)
        const due = tasks.filter((t) => t.dueDate === key)
        const booked = blocks.filter((b) => ymd(new Date(b.start)) === key).reduce((s, b) => s + (+new Date(b.end) - +new Date(b.start)), 0) / 3_600_000
        return (
          <button key={key} className={`month__cell ${d.getMonth() !== anchor.getMonth() ? 'is-out' : ''} ${key === ymd(new Date()) ? 'is-today' : ''}`} onClick={() => onPickDay(d)}>
            <span className="month__num">{d.getDate()}</span>
            {booked > 0 && <span className="chip">⏱ {formatHours(booked)}</span>}
            {(routinesOn[key] ?? []).slice(0, 2).map((r) => (
              <RoutineChip key={r.item.id} r={r} onOpen={onOpenRoutine} />
            ))}
            {(routinesOn[key]?.length ?? 0) > 2 && <span className="small dim">+{routinesOn[key].length - 2} routines</span>}
            {due.slice(0, 3).map((t) => (
              <span key={t.id} className="month__task" style={{ borderLeftColor: p.get('projects', t.projectId)?.color }}>
                {t.title}
              </span>
            ))}
            {due.length > 3 && <span className="small dim">+{due.length - 3} more</span>}
          </button>
        )
      })}
    </div>
  )
}

/** Google calendars and planner layers, each with an on/off tick. */
/** Compact calendar toggles for embedded calendars: planner layers and every Google calendar as chips. */
function CalendarChips({ onConnect, projectId }: { onConnect: () => void; projectId?: string | null }) {
  const { state, calendars } = useCalendarState()
  const [err, setErr] = useState<unknown>(null)
  useEffect(() => {
    getCalendars(false).catch((e) => setErr(e))
  }, [])
  const linked = projectId ? linkedCalendars(projectId) : []
  const chip = (key: string, label: string, color: string, on: boolean, set: (v: boolean) => void, title?: string) => (
    <label key={key} className={`calchip ${on ? 'is-on' : ''}`} title={title ?? (on ? `Hide ${label}` : `Show ${label}`)}>
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      <span className="calchip__sw" style={{ background: on ? color : 'transparent', borderColor: color }} />
      {label}
    </label>
  )
  // On a project: ticking a calendar links it to this project; the dashboard then shows only linked calendars.
  const onProject = (id: string, v: boolean) => {
    if (!projectId || !calendars) return
    const base = linked.length ? linked : calendars.filter(isShown).map((c) => c.id)
    setProjectCalendars(projectId, v ? [...base, id] : base.filter((x) => x !== id))
  }
  return (
    <div className="calchips" role="group" aria-label="Calendars to show">
      {chip('blocks', 'Work blocks', state.plannerColors.planned, state.layers.blocks, (v) => setLayer('blocks', v))}
      {chip('slots', 'Time slots', state.plannerColors.slots, state.layers.slots, (v) => setLayer('slots', v))}
      {err instanceof GoogleAuthNeeded ? (
        <button className="btn btn--sm" onClick={() => void getCalendars(true, true).then(() => { setErr(null); onConnect() }, (e) => setErr(e))}>
          Connect Google Calendar
        </button>
      ) : projectId ? (
        <>
          <span className="calchips__sep small dim" title="Ticking a calendar here links it to this project. Its dashboard then shows only its linked calendars.">
            {linked.length ? '🔗 This project’s calendars:' : 'Same as the Calendar page · tick to link:'}
          </span>
          {calendars?.map((c) =>
            chip(c.id, c.name, calColor(c), linked.length ? linked.includes(c.id) : isShown(c), (v) => onProject(c.id, v), `${c.name}: ${linked.includes(c.id) ? 'linked to this project, click to unlink' : 'click to link to this project'}`),
          )}
          {linked.length > 0 && (
            <button className="btn btn--sm btn--ghost" onClick={() => setProjectCalendars(projectId, null)} title="Stop using linked calendars here">
              ↺ Same as Calendar page
            </button>
          )}
        </>
      ) : (
        calendars?.map((c) => chip(c.id, c.name, calColor(c), isShown(c), (v) => setShown(c.id, v), `${c.name}${c.writable ? '' : ' (read-only)'}`))
      )}
    </div>
  )
}

function CalendarsCard({ onConnect }: { onConnect: () => void }) {
  const { state, calendars } = useCalendarState()
  const [err, setErr] = useState<unknown>(null)
  const refresh = (interactive: boolean) =>
    getCalendars(interactive, true).then(
      () => setErr(null),
      (e) => setErr(e),
    )
  useEffect(() => {
    getCalendars(false).catch((e) => setErr(e))
  }, [])
  return (
    <Card
      title="Calendars"
      className="calcards"
      actions={
        <button className="icon-btn" title="Reload the calendar list" onClick={() => void refresh(false)}>
          ↻
        </button>
      }
    >
      <div className="calcards__group">Planner</div>
      <label className="calrow">
        <input type="checkbox" checked={state.layers.blocks} onChange={(e) => setLayer('blocks', e.target.checked)} />
        <span className="calrow__sw" style={{ background: state.plannerColors.planned }} />
        Planned work blocks
      </label>
      <label className="calrow">
        <input type="checkbox" checked={state.layers.slots} onChange={(e) => setLayer('slots', e.target.checked)} />
        <span className="calrow__sw" style={{ background: state.plannerColors.slots }} />
        Time slots &amp; sessions
      </label>
      <details className="calcolors">
        <summary className="small">🎨 Colours</summary>
        <div className="calrow small">
          Colour blocks by
          <select value={state.blockColorBy} onChange={(e) => setBlockColorBy(e.target.value as 'status' | 'project')}>
            <option value="status">Status (planned / confirmed)</option>
            <option value="project">Project</option>
          </select>
        </div>
        {(Object.keys(PLANNER_COLOR_LABELS) as PlannerColorKey[]).map((k) => (
          <label key={k} className="calrow small">
            <ColorSwatch value={state.plannerColors[k]} onChange={(v) => setPlannerColor(k, v)} label={`Colour for ${PLANNER_COLOR_LABELS[k]}`} />
            <span className="calrow__name">{PLANNER_COLOR_LABELS[k]}</span>
            {state.plannerColors[k] !== DEFAULT_PLANNER_COLORS[k] && (
              <button className="icon-btn" title="Back to the default" onClick={(e) => { e.preventDefault(); setPlannerColor(k, null) }}>
                ↺
              </button>
            )}
          </label>
        ))}
      </details>
      <div className="calcards__group">Google</div>
      {err instanceof GoogleAuthNeeded ? (
        <button
          className="btn btn--sm btn--primary"
          onClick={() => {
            void refresh(true).then(onConnect)
          }}
        >
          Connect Calendar
        </button>
      ) : err ? (
        <p className="widget__error small">{errorText(err)}</p>
      ) : !calendars ? (
        <p className="small dim">Loading…</p>
      ) : (
        calendars.map((c) => (
          <div key={c.id} className="calrow" title={c.name}>
            <input type="checkbox" checked={isShown(c)} onChange={(e) => setShown(c.id, e.target.checked)} aria-label={`Show ${c.name}`} />
            <ColorSwatch value={calColor(c)} onChange={(v) => setCalColor(c.id, v)} label={`Colour for ${c.name} (change it here only)`} />
            <span className="calrow__name">{c.name}</span>
            {state.colors[c.id] && (
              <button className="icon-btn" title="Back to Google's colour" onClick={() => setCalColor(c.id, null)}>
                ↺
              </button>
            )}
            {!c.writable && <span className="small dim" title="Read-only">🔒</span>}
            <ProjectLinkPicker calId={c.id} />
          </div>
        ))
      )}
      <p className="small dim calcards__hint">Ticked calendars are shown and “Plan my week” works around their events.</p>
    </Card>
  )
}

/** Link a calendar to projects, so their dashboards show it. */
function ProjectLinkPicker({ calId }: { calId: string }) {
  const p = usePlanner()
  const { state } = useCalendarState()
  const linkedTo = Object.entries(state.projectCals).filter(([, ids]) => ids.includes(calId)).map(([pid]) => pid)
  const [open, setOpen] = useState(false)
  const toggle = (pid: string) => {
    const cur = state.projectCals[pid] ?? []
    const next = cur.includes(calId) ? cur.filter((x) => x !== calId) : [...cur, calId]
    setProjectCalendars(pid, next.length ? next : null)
  }
  return (
    <>
      <button className="btn btn--sm btn--ghost calrow__linkbtn" onClick={() => setOpen(!open)} title="Link to projects: their dashboards show this calendar" aria-expanded={open}>
        🔗{linkedTo.length ? ` ${linkedTo.length}` : ''}
      </button>
      {open && (
        <span className="calrow__projects">
          <span className="small dim">Show on these project dashboards:</span>
          {p
            .list('projects')
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((pr) => (
              <label key={pr.id} className="small">
                <input type="checkbox" checked={linkedTo.includes(pr.id)} onChange={() => toggle(pr.id)} /> {pr.icon} {pr.name}
              </label>
            ))}
        </span>
      )}
    </>
  )
}
