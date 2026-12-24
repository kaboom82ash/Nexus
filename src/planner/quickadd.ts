import { parseHumanDate } from './dates'
import type { Priority, Recurrence } from './types'

/**
 * One-line task syntax:
 *   Call Miron dealer @GD /Sales ~1.5h !high ^fri +John Smith *week #weekly
 *
 *   @project   /workstream   ~estimate (15m, 1h, 1.5h, 90m)
 *   !high|!med|!low (or !1 !2 !3)   ^due date   +contact   *week   #daily|#weekly|#monthly
 *
 * Names with spaces work when they match an existing project, workstream or
 * contact (longest match wins); otherwise one word is taken.
 */

export interface ParsedTask {
  title: string
  project: string | null
  workstream: string | null
  estimateHours: number | null
  priority: Priority | null
  dueDate: string | null
  dueText: string | null
  contacts: string[]
  thisWeek: boolean
  recurrence: Recurrence | null
  /** A leading "8-20-26:" prefix (Evernote habit) becomes the due date. */
  datePrefix: boolean
}

export interface KnownNames {
  projects: string[]
  workstreams: string[]
  contacts: string[]
}

function takeName(rest: string, known: string[]): { name: string; len: number } {
  const lower = rest.toLowerCase()
  let best = ''
  for (const k of known) {
    const kl = k.toLowerCase()
    if (kl.length > best.length && lower.startsWith(kl)) {
      const next = rest[kl.length]
      if (next === undefined || /[\s,]/.test(next)) best = k
    }
  }
  if (best) return { name: best, len: best.length }
  const m = rest.match(/^"([^"]+)"/) ?? rest.match(/^(\S+)/)
  if (!m) return { name: '', len: 0 }
  return { name: m[1].replace(/_/g, ' '), len: m[0].length }
}

export function parseEstimate(s: string): number | null {
  const m = s.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)?$/)
  if (!m) return null
  const n = Number(m[1])
  const unit = m[2] ?? 'h'
  return unit.startsWith('m') ? Math.round((n / 60) * 100) / 100 : n
}

export function parseQuickAdd(input: string, known: KnownNames, now = new Date()): ParsedTask {
  const out: ParsedTask = {
    title: '',
    project: null,
    workstream: null,
    estimateHours: null,
    priority: null,
    dueDate: null,
    dueText: null,
    contacts: [],
    thisWeek: false,
    recurrence: null,
    datePrefix: false,
  }
  let s = input
  const prefix = s.match(/^\s*(\d{1,2}-\d{1,2}-\d{2,4})\s*:\s*/)
  if (prefix) {
    const d = parseHumanDate(prefix[1], now)
    if (d) {
      out.dueDate = d
      out.dueText = prefix[1]
      out.datePrefix = true
      s = s.slice(prefix[0].length)
    }
  }

  const words: string[] = []
  let i = 0
  while (i < s.length) {
    const ch = s[i]
    const atWordStart = i === 0 || /\s/.test(s[i - 1])
    if (atWordStart && '@/+~!^*#'.includes(ch) && i + 1 < s.length && !/\s/.test(s[i + 1])) {
      const rest = s.slice(i + 1)
      if (ch === '@' || ch === '/' || ch === '+') {
        const list = ch === '@' ? known.projects : ch === '/' ? known.workstreams : known.contacts
        const { name, len } = takeName(rest, list)
        if (ch === '@') out.project = name
        else if (ch === '/') out.workstream = name
        else out.contacts.push(name)
        i += 1 + len
        continue
      }
      const tok = rest.match(/^(\S+)/)![1]
      let used = false
      if (ch === '~') {
        const est = parseEstimate(tok)
        if (est !== null) {
          out.estimateHours = est
          used = true
        }
      } else if (ch === '!') {
        const t = tok.toLowerCase()
        const p: Priority | null =
          t === 'high' || t === 'h' || t === '1' || t === '!' ? 'high'
            : t === 'med' || t === 'medium' || t === 'm' || t === '2' ? 'med'
              : t === 'low' || t === 'l' || t === '3' ? 'low'
                : null
        if (p) {
          out.priority = p
          used = true
        }
      } else if (ch === '^') {
        // allow "^next week"
        const two = rest.match(/^(next\s+week)/i)
        const text = two ? two[1] : tok
        const d = parseHumanDate(text, now)
        if (d) {
          out.dueDate = d
          out.dueText = text
          i += 1 + text.length
          continue
        }
      } else if (ch === '*') {
        if (/^(week|w|thisweek)$/i.test(tok)) {
          out.thisWeek = true
          used = true
        }
      } else if (ch === '#') {
        const t = tok.toLowerCase()
        if (t === 'daily' || t === 'weekly' || t === 'monthly' || t === 'quarterly' || t === 'yearly') {
          out.recurrence = t
          used = true
        }
      }
      if (used) {
        i += 1 + tok.length
        continue
      }
    }
    // ordinary text
    const m = s.slice(i).match(/^(\s+|\S+)/)!
    words.push(m[1])
    i += m[1].length
  }
  out.title = words.join('').replace(/\s+/g, ' ').trim()
  return out
}

/** Split pasted text into task lines (bullets, checkboxes and numbering removed). */
export function splitPastedLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) =>
      l
        .replace(/^\s*(?:[-*•◦▪]|\d+[.)]|\[[ xX]?\])\s*/, '')
        .replace(/^\s*\[\s*\]\s*/, '')
        .trim(),
    )
    .filter((l) => l && !/^-{3,}/.test(l))
}
