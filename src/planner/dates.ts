/** Small local-time date helpers. Dates are "YYYY-MM-DD" strings. */

export function pad(n: number): string {
  return String(n).padStart(2, '0')
}

export function ymd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function todayStr(): string {
  return ymd(new Date())
}

export function parseYmd(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/** Monday of the week containing `d`. */
export function startOfWeek(d: Date): Date {
  const x = startOfDay(d)
  const dow = (x.getDay() + 6) % 7
  return addDays(x, -dow)
}

export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
  return `${t.getUTCFullYear()}-W${pad(week)}`
}

export function periodKey(cadence: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly', d = new Date()): string {
  if (cadence === 'daily') return ymd(d)
  if (cadence === 'weekly') return isoWeek(d)
  if (cadence === 'yearly') return String(d.getFullYear())
  if (cadence === 'quarterly') return `${d.getFullYear()}-Q${Math.floor(d.getMonth() / 3) + 1}`
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

/** First day of the period containing d. */
export function periodStart(cadence: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly', d: Date): Date {
  if (cadence === 'daily') return startOfDay(d)
  if (cadence === 'weekly') return startOfWeek(d)
  if (cadence === 'monthly') return new Date(d.getFullYear(), d.getMonth(), 1)
  if (cadence === 'quarterly') return new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1)
  return new Date(d.getFullYear(), 0, 1)
}

/** Same point one period later (months clamp to the month's last day). */
export function stepPeriod(cadence: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly', d: Date, n = 1): Date {
  if (cadence === 'daily') return addDays(d, n)
  if (cadence === 'weekly') return addDays(d, 7 * n)
  const months = cadence === 'monthly' ? n : cadence === 'quarterly' ? 3 * n : 12 * n
  const x = new Date(d.getFullYear(), d.getMonth() + months, 1)
  const last = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate()
  x.setDate(Math.min(d.getDate(), last))
  return x
}

export function timeToMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + (m || 0)
}

export function atMinutes(day: Date, minutes: number): Date {
  const x = startOfDay(day)
  x.setMinutes(minutes)
  return x
}

const DOW = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
export const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/**
 * Parse a human date: today, tomorrow, mon…sun, "next week", 8/20, 8/20/26,
 * 2026-08-20, in 3d / in 2w. Returns YYYY-MM-DD or null.
 */
export function parseHumanDate(input: string, now = new Date()): string | null {
  const s = input.trim().toLowerCase()
  if (!s) return null
  const base = startOfDay(now)
  if (s === 'today' || s === 'tod') return ymd(base)
  if (s === 'tomorrow' || s === 'tom' || s === 'tmr') return ymd(addDays(base, 1))
  if (s === 'nextweek' || s === 'next week' || s === 'nw') {
    return ymd(addDays(startOfWeek(base), 7))
  }
  if (s === 'eow' || s === 'endofweek') return ymd(addDays(startOfWeek(base), 4))
  const inMatch = s.match(/^in\s*(\d+)\s*([dw])$/)
  if (inMatch) {
    const n = Number(inMatch[1]) * (inMatch[2] === 'w' ? 7 : 1)
    return ymd(addDays(base, n))
  }
  const FULL = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
  const dowIdx = DOW.findIndex(
    (d, i) => s.length >= 3 && s.startsWith(d) && FULL[i].startsWith(s),
  )
  if (dowIdx >= 0) {
    let diff = (dowIdx - base.getDay() + 7) % 7
    if (diff === 0) diff = 7
    return ymd(addDays(base, diff))
  }
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (iso) return ymd(new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])))
  const md = s.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/)
  if (md) {
    const m = Number(md[1])
    const d = Number(md[2])
    if (m < 1 || m > 12 || d < 1 || d > 31) return null
    let y = md[3] ? Number(md[3]) : base.getFullYear()
    if (y < 100) y += 2000
    let dt = new Date(y, m - 1, d)
    // No year given and the date already passed: assume next year.
    if (!md[3] && dt < addDays(base, -30)) dt = new Date(y + 1, m - 1, d)
    return ymd(dt)
  }
  return null
}

export function formatDate(s: string | null): string {
  if (!s) return ''
  const d = parseYmd(s)
  const today = startOfDay(new Date())
  const diff = Math.round((d.getTime() - today.getTime()) / 86400000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  if (diff > 1 && diff < 7) return DOW_SHORT[d.getDay()]
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function formatTime(d: Date): string {
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

export function formatHours(h: number): string {
  if (!h) return '0h'
  if (h < 1) return `${Math.round(h * 60)}m`
  return `${Math.round(h * 10) / 10}h`
}
