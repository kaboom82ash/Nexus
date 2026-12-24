import { parseHumanDate, ymd } from './dates'
import type { Cadence } from './types'

/**
 * Import an Evernote "Master Task List" HTML export.
 *
 * Layout it understands:
 *  - <task> elements (Evernote Tasks) → tasks in an "Inbox" project, keeping
 *    open/completed, flag and due date.
 *  - The big table:
 *      header row        → MONTHLY / WEEKLY / DAILY / … column names
 *      the PLANNING row  → routine items (Monthly / Weekly / Daily, with a
 *                          "CORE" label switching to the Core section)
 *      a row whose first cell has a heading (e.g. "Work", "Home"…) starts
 *      a project; following rows with an empty heading belong to it.
 *      Inside a cell, a short line followed by checklist items is a
 *      workstream name; checklist lines are tasks.
 *  - "8-20-26: Mailchimp" → due date 2026-08-20, title "Mailchimp".
 */

export interface ImportedTask {
  title: string
  done: boolean
  dueDate: string | null
  starred: boolean
}

export interface ImportedWorkstream {
  name: string
  tasks: ImportedTask[]
}

export interface ImportedProject {
  name: string
  workstreams: ImportedWorkstream[]
}

export interface ImportedRoutineItem {
  cadence: Cadence
  section: 'planning' | 'core'
  title: string
}

export interface ImportResult {
  projects: ImportedProject[]
  routine: ImportedRoutineItem[]
}

const SKIP_LABELS = new Set(['this week', 'core', 'planning', ''])

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
}

function isNoise(text: string): boolean {
  // "-----", "[ ]", ".'" and other separators
  return !/[a-z0-9$]/i.test(text.replace(/\[\s*\]/g, ''))
}

/** Turn a line into a task, pulling out a leading "M-D-YY:" date. */
export function toTask(text: string, done = false, starred = false): ImportedTask | null {
  let title = clean(text).replace(/^\[\s*[xX]?\s*\]\s*/, '')
  if (!title || isNoise(title)) return null
  let dueDate: string | null = null
  const m = title.match(/^(\d{1,2}-\d{1,2}-\d{2,4})\s*:\s*(.*)$/)
  if (m) {
    dueDate = parseHumanDate(m[1])
    title = m[2].trim() || title
  }
  return { title, done, dueDate, starred }
}

type Entry = { kind: 'label' | 'item'; text: string; done: boolean }

/** Flatten a table cell into labels and items, in document order. */
function walkCell(cell: Element): Entry[] {
  const out: Entry[] = []
  const visit = (el: Element) => {
    const tag = el.tagName.toLowerCase()
    if (tag === 'li') {
      const text = clean(el.textContent)
      if (text) out.push({ kind: 'item', text, done: el.getAttribute('data-checked') === 'true' })
      return
    }
    if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
      const text = clean(el.textContent)
      if (text && !isNoise(text)) out.push({ kind: 'label', text, done: false })
      return
    }
    if (tag === 'hr' || tag === 'img' || tag === 'svg') return
    // A div whose children are only inline content is one standalone line.
    const blockChild = Array.from(el.children).some((c) =>
      ['div', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'hr', 'table', 'p'].includes(c.tagName.toLowerCase()),
    )
    if ((tag === 'div' || tag === 'p') && !blockChild) {
      const text = clean(el.textContent)
      // Divider lines ("-----  .'") separate groups but name nothing.
      if (text && !isNoise(text)) out.push({ kind: 'label', text, done: false })
      return
    }
    for (const c of Array.from(el.children)) visit(c)
  }
  for (const c of Array.from(cell.children)) visit(c)

  // A standalone line is a heading only if checklist items follow it;
  // otherwise it is a task of its own.
  for (let i = 0; i < out.length; i++) {
    if (out[i].kind !== 'label') continue
    const next = out[i + 1]
    if (!next || next.kind !== 'item') out[i].kind = 'item'
  }
  return out
}

function evernoteDate(s: string | null | undefined): string | null {
  // 20261201T045959Z
  const m = s?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/)
  if (!m) return null
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]))
  return ymd(d)
}

export function parseEvernoteHtml(html: string): ImportResult {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const projects = new Map<string, ImportedProject>()
  const routine: ImportedRoutineItem[] = []

  const projectNamed = (name: string) => {
    const key = name.toLowerCase()
    let p = projects.get(key)
    if (!p) {
      p = { name, workstreams: [] }
      projects.set(key, p)
    }
    return p
  }
  const wsNamed = (p: ImportedProject, name: string) => {
    let w = p.workstreams.find((x) => x.name.toLowerCase() === name.toLowerCase())
    if (!w) {
      w = { name, tasks: [] }
      p.workstreams.push(w)
    }
    return w
  }

  // 1. Evernote Tasks
  const taskEls = Array.from(doc.querySelectorAll('task'))
  if (taskEls.length) {
    const inbox = projectNamed('Inbox')
    const ws = wsNamed(inbox, 'Evernote tasks')
    for (const el of taskEls) {
      const meta = (name: string) =>
        el.querySelector(`:scope > meta[itemprop="${name}"]`)?.getAttribute('content') ?? null
      const t = toTask(meta('title') ?? '', meta('taskStatus') === 'completed', meta('taskFlag') === 'true')
      if (!t) continue
      t.dueDate = t.dueDate ?? evernoteDate(meta('dueDate'))
      ws.tasks.push(t)
    }
  }

  // 2. The master table
  const table = doc.querySelector('table')
  if (table) {
    const rows = Array.from(table.querySelectorAll(':scope > tbody > tr, :scope > tr'))
    const header = rows[0] ? Array.from(rows[0].children).map((c) => clean(c.textContent)) : []
    const cadenceOf = (i: number): Cadence | null => {
      const h = (header[i] ?? '').toLowerCase()
      if (h.startsWith('quarter')) return 'quarterly'
      if (h.startsWith('month')) return 'monthly'
      if (h.startsWith('year') || h.startsWith('annual')) return 'yearly'
      if (h.startsWith('week')) return 'weekly'
      if (h.startsWith('dai')) return 'daily'
      return null
    }
    let current: ImportedProject | null = null
    const sectionCount = new Map<ImportedProject, number>()

    for (let r = 1; r < rows.length; r++) {
      const cells = Array.from(rows[r].children)
      if (!cells.length) continue
      const first = cells[0]
      const heading = clean(first.querySelector('h1, h2, h3')?.textContent)
      const firstText = clean(first.textContent)

      // Routine grid row (e.g. "PLANNING").
      if (!current && /^planning$/i.test(firstText)) {
        for (let c = 1; c < cells.length; c++) {
          const cadence = cadenceOf(c)
          const entries = walkCell(cells[c])
          if (!cadence) {
            if (entries.length) {
              const p = projectNamed('Unsorted')
              const w = wsNamed(p, header[c] || 'General')
              for (const e of entries) {
                const t = toTask(e.text, e.done)
                if (t) w.tasks.push(t)
              }
            }
            continue
          }
          let section: 'planning' | 'core' = 'planning'
          for (const e of walkCell(cells[c])) {
            if (/^core$/i.test(e.text)) {
              section = 'core'
              continue
            }
            const title = clean(e.text)
            if (!SKIP_LABELS.has(title.toLowerCase()) && !isNoise(title)) {
              routine.push({ cadence, section, title })
            }
          }
        }
        continue
      }

      if (heading) current = projectNamed(heading)
      const proj = current ?? projectNamed('Unsorted')

      // Per row: find named groups and unnamed items in each cell.
      const cellEntries = cells.slice(1).map((c) => walkCell(c))
      const loneLabels = cellEntries
        .filter((e) => e.length === 1 && e[0].kind === 'item' && !e[0].done)
        .map((e) => e[0].text)
      const hasUnnamed = cellEntries.some((e) => e.length > 1 && e[0].kind === 'item')
      // A cell holding one short word next to a list in another cell names that list.
      let rowLabel: string | null = null
      if (loneLabels.length === 1 && hasUnnamed && loneLabels[0].length <= 24 && !/^\d/.test(loneLabels[0])) {
        rowLabel = loneLabels[0]
      }

      for (const entries of cellEntries) {
        if (!entries.length) continue
        if (rowLabel && entries.length === 1 && entries[0].text === rowLabel) continue
        let ws: ImportedWorkstream | null = null
        for (const e of entries) {
          if (e.kind === 'label') {
            if (SKIP_LABELS.has(e.text.toLowerCase())) continue
            ws = wsNamed(proj, e.text.replace(/:$/, ''))
            continue
          }
          if (SKIP_LABELS.has(e.text.toLowerCase())) continue
          if (!ws) {
            if (rowLabel) ws = wsNamed(proj, rowLabel)
            else {
              const n = (sectionCount.get(proj) ?? 0) + 1
              sectionCount.set(proj, n)
              ws = wsNamed(proj, n === 1 ? 'General' : `Section ${n}`)
            }
          }
          const t = toTask(e.text, e.done)
          if (t) ws.tasks.push(t)
        }
      }
    }
  }

  // Drop empty workstreams / projects.
  const list = Array.from(projects.values())
    .map((p) => ({ ...p, workstreams: p.workstreams.filter((w) => w.tasks.length) }))
    .filter((p) => p.workstreams.length)
  return { projects: list, routine }
}
