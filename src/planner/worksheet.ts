/**
 * Worksheet routines: turn a spreadsheet into a form that is filled in each
 * period. The template (rows, sections and the columns that stay the same)
 * lives on the routine; each period's entries live on that period's check.
 */
import { newId } from './store'
import type { ReadSheet } from './xlsx'
import type { Worksheet, WorksheetColType, WorksheetColumn, WorksheetEntries, WorksheetRow, WorksheetValue } from './types'

export type Cell = string | number | boolean | null

/** What to do with a spreadsheet column when importing. */
export type ColumnPlan = { use: 'label' | 'template' | 'entry' | 'skip'; type: WorksheetColType; name: string }

/** How each data row comes in. */
export type RowPlan = 'item' | 'section' | 'skip'

const isNum = (v: Cell): v is number => typeof v === 'number' && Number.isFinite(v)
const text = (v: Cell) => (v === null || v === undefined ? '' : String(v).trim())

/** A small CSV reader: quotes, doubled quotes, commas or semicolons. */
export function readCsv(src: string): ReadSheet {
  const sep = (src.split('\n')[0].match(/;/g)?.length ?? 0) > (src.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ','
  const rows: Cell[][] = []
  let row: Cell[] = []
  let cur = ''
  let q = false
  const push = () => {
    const t = cur.trim()
    const n = Number(t.replace(/[$,£€\s]/g, ''))
    row.push(t === '' ? null : /^[-$£€\d.,\s]+$/.test(t) && Number.isFinite(n) && /\d/.test(t) ? n : cur)
    cur = ''
  }
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (q) {
      if (ch === '"' && src[i + 1] === '"') {
        cur += '"'
        i++
      } else if (ch === '"') q = false
      else cur += ch
    } else if (ch === '"') q = true
    else if (ch === sep) push()
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      push()
      rows.push(row)
      row = []
    } else cur += ch
  }
  if (cur || row.length) {
    push()
    rows.push(row)
  }
  return { name: 'CSV', rows }
}

/**
 * The header row: among the first rows with two or more text cells, the one
 * whose text cells sit over the most data (side notes like "PHASE I" lose).
 */
export function guessHeaderRow(rows: Cell[][]): number {
  let best = 0
  let bestScore = -1
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const row = rows[r] ?? []
    const textCols = row.map((v, c) => (typeof v === 'string' && text(v) ? c : -1)).filter((c) => c >= 0)
    if (textCols.length < 2) continue
    const score = textCols.reduce((s, c) => s + rows.slice(r + 1).filter((x) => x?.[c] !== null && x?.[c] !== undefined && x?.[c] !== '').length, 0)
    if (score > bestScore) {
      best = r
      bestScore = score
    }
  }
  return best
}

const ENTRY_WORDS = /actual|paid|spent|done|status|confirm|complete|check|date paid|amount paid|balance now|notes?$|result/i

/** Columns that carry something below the header row. */
export function usedColumns(rows: Cell[][], header: number): number[] {
  const width = Math.max(0, ...rows.map((r) => r?.length ?? 0))
  const out: number[] = []
  for (let c = 0; c < width; c++) {
    const filled = rows.slice(header + 1).filter((r) => r?.[c] !== null && r?.[c] !== undefined && r?.[c] !== '').length
    if (filled > 0 || text(rows[header]?.[c] ?? null)) out.push(c)
  }
  return out
}

/** A first guess for every used column: the most texty one is the item name. */
export function guessColumns(rows: Cell[][], header: number): Record<number, ColumnPlan> {
  const body = rows.slice(header + 1)
  const cols = usedColumns(rows, header)
  const textCount = (c: number) => body.filter((r) => typeof r?.[c] === 'string' && text(r[c] ?? null)).length
  const numCount = (c: number) => body.filter((r) => isNum(r?.[c] ?? null)).length
  const label = [...cols].sort((a, b) => textCount(b) - textCount(a))[0]
  const plan: Record<number, ColumnPlan> = {}
  for (const c of cols) {
    const name = text(rows[header]?.[c] ?? null)
    const nums = numCount(c)
    const texts = textCount(c)
    const moneyName = /budget|amount|actual|cost|price|spent|balance|total|payment|due|\$|£|€/i
    let type: WorksheetColType = 'text'
    if (nums > texts) type = 'money'
    else if (nums === 0 && texts === 0) {
      // Empty column: go by its heading.
      if (/date|paid on|when|\bon$/i.test(name)) type = 'date'
      else if (/^(done|paid\??|complete|ok|✓)$/i.test(name)) type = 'check'
      else if (moneyName.test(name)) type = 'money'
    }
    if (type === 'money' && !moneyName.test(name) && /count|qty|quantity|number|#/i.test(name)) type = 'number'
    // Side notes (a few cells off to the right) are left out unless asked for.
    const sparse = nums + texts < textCount(label) * 0.25
    const use: ColumnPlan['use'] = c === label ? 'label' : !name ? 'skip' : ENTRY_WORDS.test(name) ? 'entry' : sparse || /^#/.test(name) ? 'skip' : 'template'
    plan[c] = { use, type, name: name || (c === label ? 'Item' : `Column ${c + 1}`) }
  }
  return plan
}

/**
 * Section rows: a label with nothing else, or a row whose number equals the
 * sum of the rows under it (a subtotal line in a budget).
 */
export function guessRows(rows: Cell[][], header: number, labelCol: number, bold?: boolean[][]): Record<number, RowPlan> {
  const out: Record<number, RowPlan> = {}
  // When the sheet sets some labels in bold, those are its section rows.
  const boldLabel = (r: number) => !!bold?.[r]?.[labelCol] && !!text(rows[r]?.[labelCol] ?? null)
  const bolds = rows.map((_, r) => r > header && boldLabel(r)).filter(Boolean).length
  const items = rows.filter((x, r) => r > header && text(x?.[labelCol] ?? null)).length
  if (bolds >= 2 && bolds < items * 0.6) {
    for (let r = header + 1; r < rows.length; r++) out[r] = !text(rows[r]?.[labelCol] ?? null) ? 'skip' : boldLabel(r) ? 'section' : 'item'
    return out
  }
  for (let r = header + 1; r < rows.length; r++) {
    const row = rows[r] ?? []
    const label = text(row[labelCol] ?? null)
    if (!label) {
      out[r] = 'skip'
      continue
    }
    const others = row.filter((v, i) => i !== labelCol && v !== null && v !== '')
    const numAt = row.map((v, i) => (i !== labelCol && isNum(v) ? v : null))
    const nums = numAt.filter((v): v is number => v !== null)
    let section = others.length === 0 && text(rows[r + 1]?.[labelCol] ?? null) !== ''
    if (!section && nums.length) {
      const width = Math.max(...rows.slice(r + 1, r + 40).map((x) => x?.length ?? 0), 0)
      for (let c = 0; c < width && !section; c++) {
        let sum = 0
        for (let k = 1; k <= 40; k++) {
          const next = rows[r + k]
          if (!next || !text(next[labelCol] ?? null)) break
          const v = next[c]
          if (isNum(v)) sum += v
          // A subtotal sits in the same column as what it adds up, or the one beside it.
          const near = [numAt[c - 1], numAt[c], numAt[c + 1]].filter((n): n is number => typeof n === 'number')
          if (k >= 2 && sum !== 0 && near.some((n) => Math.abs(n - sum) < 0.01)) {
            section = true
            break
          }
        }
      }
    }
    out[r] = section ? 'section' : 'item'
  }
  return out
}

/** Build the worksheet from the import choices. */
export function buildWorksheet(rows: Cell[][], header: number, cols: Record<number, ColumnPlan>, rowPlan: Record<number, RowPlan>, source: string | null): Worksheet {
  const labelCol = Number(Object.keys(cols).find((c) => cols[Number(c)].use === 'label'))
  const kept = Object.entries(cols)
    .filter(([, p]) => p.use === 'template' || p.use === 'entry')
    .map(([c, p]) => ({ c: Number(c), col: { id: newId(), name: p.name, type: p.type, role: p.use as 'template' | 'entry' } as WorksheetColumn }))
  const out: WorksheetRow[] = []
  for (let r = header + 1; r < rows.length; r++) {
    const plan = rowPlan[r] ?? 'skip'
    if (plan === 'skip') continue
    const row = rows[r] ?? []
    const values: Record<string, WorksheetValue> = {}
    if (plan === 'item')
      for (const { c, col } of kept) {
        if (col.role !== 'template') continue
        const v = row[c]
        if (v === null || v === undefined || v === '') continue
        values[col.id] = col.type === 'check' ? !!v : (col.type === 'money' || col.type === 'number') && isNum(v) ? Math.round(v * 100) / 100 : text(v)
      }
    out.push({ id: newId(), kind: plan, label: text(row[labelCol] ?? null), values })
  }
  // A sheet with nothing to fill in still needs one: a tick per row.
  const columns = kept.map((k) => k.col)
  if (!columns.some((c) => c.role === 'entry')) columns.push({ id: newId(), name: 'Done', type: 'check', role: 'entry' })
  return { columns, rows: out, source }
}

/** A plain checklist from lines of text; a line ending in ":" starts a section. */
export function checklistFromText(src: string): Worksheet {
  const rows: WorksheetRow[] = src
    .split('\n')
    .map((l) => l.trim().replace(/^[-*•☐□]\s*/, ''))
    .filter(Boolean)
    .map((l) => (l.endsWith(':') ? { id: newId(), kind: 'section' as const, label: l.slice(0, -1).trim(), values: {} } : { id: newId(), kind: 'item' as const, label: l, values: {} }))
  return { columns: [{ id: newId(), name: 'Done', type: 'check', role: 'entry' }], rows }
}

export const isFilled = (v: WorksheetValue | undefined) => v !== null && v !== undefined && v !== '' && v !== false

/** Items with every fill-in column filled. */
export function worksheetProgress(ws: Worksheet, entries: WorksheetEntries | null | undefined): { filled: number; of: number } {
  const entryCols = ws.columns.filter((c) => c.role === 'entry')
  const items = ws.rows.filter((r) => r.kind === 'item')
  const filled = items.filter((r) => entryCols.length > 0 && entryCols.every((c) => isFilled(entries?.[r.id]?.[c.id]))).length
  return { filled, of: items.length }
}

/** Sums of number and money columns, per section and overall. */
export function worksheetTotals(ws: Worksheet, entries: WorksheetEntries | null | undefined) {
  const numeric = ws.columns.filter((c) => c.type === 'money' || c.type === 'number')
  const value = (r: WorksheetRow, c: WorksheetColumn) => {
    const v = c.role === 'entry' ? entries?.[r.id]?.[c.id] : r.values[c.id]
    return typeof v === 'number' ? v : 0
  }
  const sections = new Map<string, Record<string, number>>()
  const grand: Record<string, number> = {}
  let current: string | null = null
  for (const r of ws.rows) {
    if (r.kind === 'section') {
      current = r.id
      sections.set(r.id, {})
      continue
    }
    for (const c of numeric) {
      const v = value(r, c)
      grand[c.id] = (grand[c.id] ?? 0) + v
      if (current) {
        const s = sections.get(current)!
        s[c.id] = (s[c.id] ?? 0) + v
      }
    }
  }
  return { numeric, sections, grand }
}

export function formatMoney(n: number): string {
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
