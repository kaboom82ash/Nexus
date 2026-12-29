import { store } from './store'
import { addDays, ymd } from './dates'
import type { RoutineItem, RoutineWhen } from './types'

const lastDay = (y: number, m: number) => new Date(y, m + 1, 0).getDate()
const dayOf = (y: number, m: number, day: number) => new Date(y, m, day === -1 ? lastDay(y, m) : Math.min(day, lastDay(y, m)))
const isWork = (d: Date) => store.settings.workDays.includes(d.getDay())
function firstWork(d: Date, step: 1 | -1) {
  for (let i = 0; i < 10 && !isWork(d); i++) d = addDays(d, step)
  return d
}

/** The days of month `m` (0-based) of year `y` a routine falls on. */
function inMonth(item: RoutineItem, w: RoutineWhen, y: number, m: number): Date[] {
  const out: Date[] = []
  switch (item.cadence) {
    case 'daily':
      for (let d = 1; d <= lastDay(y, m); d++) {
        const x = new Date(y, m, d)
        if ((w.weekdays?.length ? w.weekdays : store.settings.workDays).includes(x.getDay())) out.push(x)
      }
      break
    case 'weekly':
      for (let d = 1; d <= lastDay(y, m); d++) {
        const x = new Date(y, m, d)
        if ((w.weekdays ?? []).includes(x.getDay())) out.push(x)
      }
      break
    case 'monthly':
      if (w.monthMode === 'nth' && w.weekday != null) {
        if ((w.ordinal ?? 1) === -1) {
          let x = new Date(y, m, lastDay(y, m))
          while (x.getDay() !== w.weekday) x = addDays(x, -1)
          out.push(x)
        } else {
          let x = new Date(y, m, 1)
          while (x.getDay() !== w.weekday) x = addDays(x, 1)
          x = addDays(x, 7 * ((w.ordinal ?? 1) - 1))
          if (x.getMonth() === m) out.push(x)
        }
      } else for (const d of new Set(w.monthDays ?? [])) out.push(dayOf(y, m, d))
      break
    case 'quarterly': {
      const inQ = m % 3
      if (w.quarterPos === 'start' && inQ === 0) out.push(firstWork(new Date(y, m, 1), 1))
      else if (w.quarterPos === 'end' && inQ === 2) out.push(firstWork(new Date(y, m, lastDay(y, m)), -1))
      else if (w.quarterPos === 'day' && inQ === (w.quarterMonth ?? 1) - 1 && w.day) out.push(dayOf(y, m, w.day))
      break
    }
    case 'yearly':
      if (w.month && w.day && m === w.month - 1) out.push(dayOf(y, m, w.day))
      break
  }
  return out
}

/** Whether a routine has days set. */
export function hasWhen(item: RoutineItem): boolean {
  const w = item.days
  if (!w) return false
  switch (item.cadence) {
    case 'daily':
      return true
    case 'weekly':
      return !!w.weekdays?.length
    case 'monthly':
      return w.monthMode === 'nth' ? w.weekday != null : !!w.monthDays?.length
    case 'quarterly':
      return !!w.quarterPos && (w.quarterPos !== 'day' || !!w.day)
    case 'yearly':
      return !!(w.month && w.day)
  }
}

/** The YYYY-MM-DD days from `from` to `to` (inclusive) a routine falls on. */
export function routineDays(item: RoutineItem, from: Date, to: Date): string[] {
  if (!hasWhen(item)) return []
  const out = new Set<string>()
  const a = ymd(from)
  const b = ymd(to)
  for (let y = from.getFullYear(), m = from.getMonth(); y < to.getFullYear() || (y === to.getFullYear() && m <= to.getMonth()); m === 11 ? (y++, (m = 0)) : m++) {
    for (const d of inMonth(item, item.days!, y, m)) {
      const k = ymd(d)
      if (k >= a && k <= b && (!item.startDate || k >= item.startDate)) out.add(k)
    }
  }
  return [...out].sort()
}

const DAY = (d: number) => new Date(2024, 0, 7 + d).toLocaleDateString(undefined, { weekday: 'short' })
const NTH = (n: number) => (n === -1 ? 'last day' : `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`)

/** "Mon, Thu", "1st and 15th", "last day of the quarter"… */
export function describeWhen(item: RoutineItem): string {
  if (!hasWhen(item)) return ''
  const w = item.days!
  const at = w.time ? ` at ${new Date(`2024-01-01T${w.time}`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : ''
  switch (item.cadence) {
    case 'daily':
      return `${w.weekdays?.length ? [1, 2, 3, 4, 5, 6, 0].filter((d) => w.weekdays!.includes(d)).map(DAY).join(', ') : 'Work days'}${at}`
    case 'weekly':
      return `${[1, 2, 3, 4, 5, 6, 0].filter((d) => w.weekdays!.includes(d)).map(DAY).join(', ')}${at}`
    case 'monthly':
      if (w.monthMode === 'nth') return `${(w.ordinal ?? 1) === -1 ? 'Last' : NTH(w.ordinal ?? 1)} ${new Date(2024, 0, 7 + (w.weekday ?? 1)).toLocaleDateString(undefined, { weekday: 'long' })} of the month${at}`
      return `${[...w.monthDays!].sort((x, y) => (x === -1 ? 99 : x) - (y === -1 ? 99 : y)).map(NTH).join(', ')} of the month${at}`
    case 'quarterly':
      return `${w.quarterPos === 'start' ? 'First work day of the quarter' : w.quarterPos === 'end' ? 'Last work day of the quarter' : `${NTH(w.day!)} of the quarter’s ${['first', 'second', 'third'][(w.quarterMonth ?? 1) - 1]} month`}${at}`
    case 'yearly':
      return `${w.day === -1 ? `Last day of ${new Date(2024, w.month! - 1, 1).toLocaleDateString(undefined, { month: 'long' })}` : new Date(2024, w.month! - 1, w.day!).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}${at}`
  }
}
