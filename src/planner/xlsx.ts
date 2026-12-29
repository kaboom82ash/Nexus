/**
 * A small .xlsx writer and reader: just enough SpreadsheetML for the planner's
 * export (bold header row, column widths, frozen header, filters) and for
 * reading back a workbook someone edited in Excel, Numbers or Google Sheets.
 * Zip handling is fflate; XML is built and parsed by hand / DOMParser.
 */
import { strToU8, strFromU8, unzipSync, zipSync } from 'fflate'

export type CellValue = string | number | boolean | null | undefined

export interface SheetSpec {
  name: string
  columns: { header: string; width?: number }[]
  rows: CellValue[][]
  /** Rows (0-based, data rows only) to draw in the "section" style. */
  sectionRows?: number[]
  /** Free text sheets (read-me) have no header styling or filter. */
  plain?: boolean
}

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // XML 1.0 forbids most control characters.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')

function colName(i: number): string {
  let s = ''
  i++
  while (i > 0) {
    const m = (i - 1) % 26
    s = String.fromCharCode(65 + m) + s
    i = Math.floor((i - 1) / 26)
  }
  return s
}

function colIndex(letters: string): number {
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

function cellXml(ref: string, v: CellValue, style: number): string {
  const s = style ? ` s="${style}"` : ''
  if (v === null || v === undefined || v === '') return style ? `<c r="${ref}"${s}/>` : ''
  if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`
  if (typeof v === 'boolean') return `<c r="${ref}" t="inlineStr"${s}><is><t>${v ? 'Yes' : 'No'}</t></is></c>`
  return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`
}

// Styles: 0 default · 1 header (bold, white on violet) · 2 wrapped text · 3 section row (bold, tinted)
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF6A46FF"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFECE8FF"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

function sheetXml(sh: SheetSpec): string {
  const ncol = Math.max(sh.columns.length, ...sh.rows.map((r) => r.length), 1)
  const cols = sh.columns
    .map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? 14}" customWidth="1"/>`)
    .join('')
  const section = new Set(sh.sectionRows ?? [])
  const rows: string[] = []
  const headerOffset = sh.plain ? 0 : 1
  if (!sh.plain) {
    rows.push(`<row r="1">${sh.columns.map((c, i) => cellXml(`${colName(i)}1`, c.header, 1)).join('')}</row>`)
  }
  sh.rows.forEach((r, ri) => {
    const rn = ri + 1 + headerOffset
    const isSec = section.has(ri)
    const cells: string[] = []
    for (let ci = 0; ci < ncol; ci++) {
      const v = r[ci]
      const style = isSec ? 3 : typeof v === 'string' && v.length > 40 ? 2 : 0
      cells.push(cellXml(`${colName(ci)}${rn}`, v, style))
    }
    rows.push(`<row r="${rn}">${cells.join('')}</row>`)
  })
  const last = `${colName(ncol - 1)}${sh.rows.length + headerOffset}`
  const views = sh.plain
    ? '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
  const filter = sh.plain || sh.rows.length === 0 ? '' : `<autoFilter ref="A1:${last}"/>`
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${views}<sheetFormatPr defaultRowHeight="15"/>${cols ? `<cols>${cols}</cols>` : ''}<sheetData>${rows.join('')}</sheetData>${filter}</worksheet>`
}

/** Excel sheet names: ≤31 chars, none of : \ / ? * [ ], unique. */
function safeSheetNames(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((n) => {
    let base = n.replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || 'Sheet'
    let name = base
    let i = 2
    while (used.has(name.toLowerCase())) name = `${base.slice(0, 28)} ${i++}`
    used.add(name.toLowerCase())
    return name
  })
}

export function writeXlsx(sheets: SheetSpec[]): Uint8Array {
  const names = safeSheetNames(sheets.map((s) => s.name))
  const files: Record<string, Uint8Array> = {}
  files['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join('')}</Types>`)
  files['_rels/.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
  files['xl/workbook.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
    .map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join('')}</sheets></workbook>`)
  files['xl/_rels/workbook.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`)
  files['xl/styles.xml'] = strToU8(STYLES)
  sheets.forEach((s, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s))))
  return zipSync(files, { level: 6 })
}

// ---------------------------------------------------------------------------
// Reading

export interface ReadSheet {
  name: string
  /** rows[r][c]; empty cells are null. Row 0 is the first row of the sheet. */
  rows: (string | number | boolean | null)[][]
  /** bold[r][c] is true where the cell's font is bold (headings, section rows). */
  bold?: boolean[][]
}

const MAX_UNZIPPED = 40 * 1024 * 1024

function xml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('This file is not a readable Excel workbook.')
  return doc
}
const byTag = (el: Document | Element, tag: string) => Array.from(el.getElementsByTagNameNS('*', tag))
const textOf = (el: Element) => byTag(el, 't').map((t) => t.textContent ?? '').join('')

export function readXlsx(data: Uint8Array): ReadSheet[] {
  let total = 0
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(data, {
      // Only the parts we read, and refuse zip bombs.
      filter: (f) => {
        const want = /^(xl\/workbook\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/sharedStrings\.xml|xl\/styles\.xml|xl\/worksheets\/[^/]+\.xml)$/.test(f.name)
        if (want) {
          total += f.originalSize
          if (total > MAX_UNZIPPED) throw new Error('This workbook is too large to import.')
        }
        return want
      },
    })
  } catch (e) {
    if (e instanceof Error && e.message.includes('too large')) throw e
    throw new Error('This file is not an .xlsx workbook. In Excel use File → Save As → Excel Workbook (.xlsx).')
  }
  const wb = files['xl/workbook.xml']
  if (!wb) throw new Error('This file is not an .xlsx workbook.')
  const shared = files['xl/sharedStrings.xml'] ? byTag(xml(strFromU8(files['xl/sharedStrings.xml'])), 'si').map(textOf) : []
  // Which cell styles use a bold font.
  let boldXf: boolean[] = []
  if (files['xl/styles.xml']) {
    const st = xml(strFromU8(files['xl/styles.xml']))
    const fontsEl = byTag(st, 'fonts')[0]
    const fonts = fontsEl ? byTag(fontsEl, 'font').map((f) => byTag(f, 'b').some((b) => b.getAttribute('val') !== '0' && b.getAttribute('val') !== 'false')) : []
    const xfsEl = byTag(st, 'cellXfs')[0]
    boldXf = xfsEl ? byTag(xfsEl, 'xf').map((x) => !!fonts[Number(x.getAttribute('fontId') ?? 0)]) : []
  }
  const rels = new Map<string, string>()
  if (files['xl/_rels/workbook.xml.rels']) {
    for (const r of byTag(xml(strFromU8(files['xl/_rels/workbook.xml.rels'])), 'Relationship')) {
      const target = (r.getAttribute('Target') ?? '').replace(/^\/?xl\//, '').replace(/^\//, '')
      rels.set(r.getAttribute('Id') ?? '', `xl/${target}`)
    }
  }
  const out: ReadSheet[] = []
  byTag(xml(strFromU8(wb)), 'sheet').forEach((s, i) => {
    const rid = s.getAttribute('r:id') ?? s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? ''
    const path = rels.get(rid) ?? `xl/worksheets/sheet${i + 1}.xml`
    const bytes = files[path]
    if (!bytes) return
    const rows: ReadSheet['rows'] = []
    const bold: boolean[][] = []
    for (const row of byTag(xml(strFromU8(bytes)), 'row')) {
      const rn = Number(row.getAttribute('r')) - 1
      if (!(rn >= 0) || rn > 100000) continue
      const cells: ReadSheet['rows'][number] = []
      let next = 0
      for (const c of byTag(row, 'c')) {
        const ref = c.getAttribute('r') ?? ''
        const m = /^([A-Z]+)/.exec(ref)
        const ci = m ? colIndex(m[1]) : next
        next = ci + 1
        if (ci > 200) continue
        const t = c.getAttribute('t')
        const v = byTag(c, 'v')[0]?.textContent ?? null
        let val: string | number | boolean | null = null
        if (t === 's') val = v === null ? null : (shared[Number(v)] ?? '')
        else if (t === 'inlineStr') val = textOf(c)
        else if (t === 'str' || t === 'e') val = v
        else if (t === 'b') val = v === '1'
        else if (v !== null && v !== '') val = Number(v)
        while (cells.length < ci) cells.push(null)
        cells[ci] = val
        if (boldXf[Number(c.getAttribute('s') ?? 0)]) (bold[rn] ??= [])[ci] = true
      }
      while (rows.length < rn) rows.push([])
      rows[rn] = cells
    }
    out.push({ name: s.getAttribute('name') ?? `Sheet${i + 1}`, rows, bold })
  })
  return out
}

/** Excel stores dates as days since 1899-12-30. */
export function excelSerialToYmd(n: number): string | null {
  if (!(n > 20000 && n < 80000)) return null
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000)
  return d.toISOString().slice(0, 10)
}

export function downloadBytes(bytes: Uint8Array, filename: string, mime: string) {
  const blob = new Blob([bytes as BlobPart], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

// ---------------------------------------------------------------------------
// Filling in an existing workbook

export interface CellEdit {
  sheet: string
  /** A1-style reference, e.g. "B4". */
  cell: string
  value: string | number
}

export const colLetters = (i: number): string => (i >= 26 ? colLetters(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26))

/** The workbook as a grid Claude can read: row numbers, column letters, cell values. */
export function describeWorkbook(sheets: ReadSheet[], maxRows = 80, maxCols = 16): string {
  return sheets
    .map((sh) => {
      const rows = sh.rows.slice(0, maxRows)
      const cols = Math.min(maxCols, Math.max(1, ...rows.map((r) => r.length)))
      const head = ['', ...Array.from({ length: cols }, (_, i) => colLetters(i))].join('\t')
      const body = rows.map((r, i) => [String(i + 1), ...Array.from({ length: cols }, (_, c) => (r[c] == null ? '' : String(r[c]).replace(/\s+/g, ' ').slice(0, 60)))].join('\t'))
      return `Sheet "${sh.name}":\n${head}\n${body.join('\n')}${sh.rows.length > maxRows ? `\n(… ${sh.rows.length - maxRows} more rows)` : ''}`
    })
    .join('\n\n')
}

const SKIP_BEFORE_CALC = ['oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes', 'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst']

/**
 * Write values into cells of an existing .xlsx, keeping everything else
 * (styles, formulas, other sheets) as it is. Cells holding a formula are left
 * alone and reported. Excel recalculates formulas when the file is opened.
 */
export function patchXlsx(data: Uint8Array, edits: CellEdit[]): { bytes: Uint8Array; written: CellEdit[]; skipped: { edit: CellEdit; why: string }[] } {
  const files = unzipSync(data)
  const wbPath = 'xl/workbook.xml'
  if (!files[wbPath]) throw new Error('This file is not an .xlsx workbook.')
  const ser = new XMLSerializer()
  const rels = new Map<string, string>()
  if (files['xl/_rels/workbook.xml.rels']) {
    for (const r of byTag(xml(strFromU8(files['xl/_rels/workbook.xml.rels'])), 'Relationship')) {
      const target = (r.getAttribute('Target') ?? '').replace(/^\/?xl\//, '').replace(/^\//, '')
      rels.set(r.getAttribute('Id') ?? '', `xl/${target}`)
    }
  }
  const wb = xml(strFromU8(files[wbPath]))
  const sheetPath = new Map<string, string>()
  byTag(wb, 'sheet').forEach((s, i) => {
    const rid = s.getAttribute('r:id') ?? s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? ''
    sheetPath.set((s.getAttribute('name') ?? '').toLowerCase(), rels.get(rid) ?? `xl/worksheets/sheet${i + 1}.xml`)
  })
  const firstSheet = [...sheetPath.values()][0]
  const docs = new Map<string, Document>()
  const written: CellEdit[] = []
  const skipped: { edit: CellEdit; why: string }[] = []
  for (const e of edits) {
    const ref = e.cell.toUpperCase().replace(/\$/g, '')
    const m = /^([A-Z]{1,3})(\d{1,7})$/.exec(ref)
    if (!m) {
      skipped.push({ edit: e, why: 'not a cell reference' })
      continue
    }
    const path = sheetPath.get(e.sheet.toLowerCase()) ?? (sheetPath.size === 1 ? firstSheet : undefined)
    if (!path || !files[path]) {
      skipped.push({ edit: e, why: `no sheet "${e.sheet}"` })
      continue
    }
    let doc = docs.get(path)
    if (!doc) docs.set(path, (doc = xml(strFromU8(files[path]))))
    const data0 = byTag(doc, 'sheetData')[0]
    if (!data0) {
      skipped.push({ edit: e, why: 'sheet has no cells' })
      continue
    }
    const ns = data0.namespaceURI
    const rn = Number(m[2])
    const ci = colIndex(m[1])
    let row = byTag(data0, 'row').find((r) => Number(r.getAttribute('r')) === rn)
    if (!row) {
      row = doc.createElementNS(ns, 'row')
      row.setAttribute('r', String(rn))
      const after = byTag(data0, 'row').find((r) => Number(r.getAttribute('r')) > rn)
      data0.insertBefore(row, after ?? null)
    }
    let cell = byTag(row, 'c').find((c) => (c.getAttribute('r') ?? '').toUpperCase() === ref)
    if (cell && byTag(cell, 'f').length) {
      skipped.push({ edit: e, why: 'holds a formula' })
      continue
    }
    if (!cell) {
      cell = doc.createElementNS(ns, 'c')
      cell.setAttribute('r', ref)
      const after = byTag(row, 'c').find((c) => colIndex(/^([A-Z]+)/.exec((c.getAttribute('r') ?? '').toUpperCase())?.[1] ?? 'A') > ci)
      row.insertBefore(cell, after ?? null)
    }
    while (cell.firstChild) cell.removeChild(cell.firstChild)
    const num = typeof e.value === 'number' ? e.value : /^-?\d+(\.\d+)?$/.test(String(e.value).trim()) ? Number(String(e.value).trim()) : null
    if (num !== null && Number.isFinite(num)) {
      cell.removeAttribute('t')
      const v = doc.createElementNS(ns, 'v')
      v.textContent = String(num)
      cell.appendChild(v)
    } else {
      cell.setAttribute('t', 'inlineStr')
      const is = doc.createElementNS(ns, 'is')
      const t = doc.createElementNS(ns, 't')
      t.setAttribute('xml:space', 'preserve')
      t.textContent = String(e.value)
      is.appendChild(t)
      cell.appendChild(is)
    }
    written.push(e)
  }
  for (const [path, doc] of docs) files[path] = strToU8(ser.serializeToString(doc))
  if (written.length) {
    // Ask Excel to recalculate formulas that depend on the new values.
    const root = wb.documentElement
    let calc = byTag(wb, 'calcPr')[0]
    if (!calc) {
      calc = wb.createElementNS(root.namespaceURI, 'calcPr')
      const before = Array.from(root.children).find((c) => SKIP_BEFORE_CALC.includes(c.localName))
      root.insertBefore(calc, before ?? null)
    }
    calc.setAttribute('fullCalcOnLoad', '1')
    files[wbPath] = strToU8(ser.serializeToString(wb))
  }
  return { bytes: zipSync(files, { level: 6 }), written, skipped }
}
