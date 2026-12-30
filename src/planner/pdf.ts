/**
 * PDF output for routine steps, with pdf-lib (loaded only when used):
 * a simple PDF built from Markdown, and filling a PDF form's fields.
 */
import type { PDFFont } from 'pdf-lib'

const lib = () => import('pdf-lib')

/** The fillable fields of a PDF form, by name. Empty when the PDF has no form. */
export type PdfField = { name: string; type: 'text' | 'check' | 'choice' | 'radio'; options?: string[] }
export async function pdfFields(bytes: Uint8Array): Promise<PdfField[]> {
  const { PDFDocument, PDFTextField, PDFCheckBox, PDFDropdown, PDFOptionList, PDFRadioGroup } = await lib()
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true })
  return doc
    .getForm()
    .getFields()
    .flatMap((f): PdfField[] => {
      const name = f.getName()
      if (f instanceof PDFTextField) return [{ name, type: 'text' }]
      if (f instanceof PDFCheckBox) return [{ name, type: 'check' }]
      if (f instanceof PDFDropdown || f instanceof PDFOptionList) return [{ name, type: 'choice', options: f.getOptions() }]
      if (f instanceof PDFRadioGroup) return [{ name, type: 'radio', options: f.getOptions() }]
      return []
    })
}

const YES = /^(y|yes|true|x|1|✓|checked|on)$/i

/** A copy of the PDF with its form fields filled. The fields stay editable. */
export async function fillPdf(bytes: Uint8Array, values: Record<string, string>): Promise<Uint8Array> {
  const { PDFDocument, PDFTextField, PDFCheckBox, PDFDropdown, PDFOptionList, PDFRadioGroup, StandardFonts } = await lib()
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true })
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const form = doc.getForm()
  for (const f of form.getFields()) {
    const v = values[f.getName()]
    if (v == null || v === '') continue
    try {
      if (f instanceof PDFTextField) f.setText(safeText(font, v))
      else if (f instanceof PDFCheckBox) (YES.test(v.trim()) ? f.check() : f.uncheck())
      else if (f instanceof PDFDropdown || f instanceof PDFOptionList) {
        const opt = f.getOptions().find((o) => o.toLowerCase() === v.trim().toLowerCase())
        if (opt) f.select(opt)
      } else if (f instanceof PDFRadioGroup) {
        const opt = f.getOptions().find((o) => o.toLowerCase() === v.trim().toLowerCase())
        if (opt) f.select(opt)
      }
    } catch {
      // A field that won't take the value is left as it was.
    }
  }
  form.updateFieldAppearances(font)
  return doc.save()
}

/** Characters the standard fonts can't draw are swapped for close ones, or dropped. */
const SWAPS: Record<string, string> = { '→': '->', '←': '<-', '✓': 'v', '✔': 'v', '✗': 'x', '✕': 'x', '≥': '>=', '≤': '<=', '≠': '!=', '−': '-', '☐': '[ ]', '☑': '[x]', '\t': '    ' }
function safeText(font: PDFFont, s: string): string {
  let out = ''
  for (const ch of s) {
    const c = SWAPS[ch] ?? ch
    try {
      font.encodeText(c)
      out += c
    } catch {
      // not in the font: drop it (emoji and the like)
    }
  }
  return out
}

type Run = { text: string; bold: boolean }
/** **bold** spans of a line. */
function runs(line: string): Run[] {
  const out: Run[] = []
  const parts = line.split(/(\*\*[^*]+\*\*)/g)
  for (const p of parts) if (p) out.push(p.startsWith('**') && p.endsWith('**') ? { text: p.slice(2, -2), bold: true } : { text: p.replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|$)/g, '$1$2').replace(/`([^`]+)`/g, '$1'), bold: false })
  return out
}

/** A simple A4 PDF from Markdown: headings, paragraphs, bullets, numbered lists, bold, tables and rules. */
export async function markdownToPdf(md: string, title?: string): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await lib()
  const doc = await PDFDocument.create()
  if (title) doc.setTitle(title)
  doc.setCreator('Nexus planner')
  const reg = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const W = 595.28
  const H = 841.89
  const M = 56
  const maxW = W - M * 2
  let page = doc.addPage([W, H])
  let y = H - M
  const ensure = (h: number) => {
    if (y - h < M) {
      page = doc.addPage([W, H])
      y = H - M
    }
  }

  /** Lay out runs with word wrap from x, at size; returns nothing, moves y. */
  const write = (rs: Run[], size: number, x = M, width = maxW, forceBold = false, color = rgb(0.1, 0.1, 0.12)) => {
    const lh = size * 1.35
    const words: { w: string; font: PDFFont }[] = []
    for (const r of rs) {
      const font = forceBold || r.bold ? bold : reg
      for (const w of safeText(font, r.text).split(/(\s+)/)) if (w) words.push({ w, font })
    }
    let line: typeof words = []
    let lineW = 0
    const flush = () => {
      ensure(lh)
      let cx = x
      for (const p of line) {
        page.drawText(p.w, { x: cx, y: y - size, size, font: p.font, color })
        cx += p.font.widthOfTextAtSize(p.w, size)
      }
      y -= lh
      line = []
      lineW = 0
    }
    for (const p of words) {
      const pw = p.font.widthOfTextAtSize(p.w, size)
      if (/^\s+$/.test(p.w)) {
        if (line.length) {
          line.push({ w: ' ', font: p.font })
          lineW += p.font.widthOfTextAtSize(' ', size)
        }
        continue
      }
      if (lineW + pw > width && line.length) {
        while (line.length && line[line.length - 1].w === ' ') line.pop()
        flush()
      }
      // A word longer than the line is cut.
      let w = p.w
      while (p.font.widthOfTextAtSize(w, size) > width) {
        let n = w.length - 1
        while (n > 1 && p.font.widthOfTextAtSize(w.slice(0, n), size) > width) n--
        line.push({ w: w.slice(0, n), font: p.font })
        flush()
        w = w.slice(n)
      }
      line.push({ w, font: p.font })
      lineW += p.font.widthOfTextAtSize(w, size)
    }
    if (line.length) flush()
  }

  if (title) {
    write([{ text: title, bold: true }], 18)
    y -= 6
  }
  const lines = md.replace(/\r/g, '').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const t = raw.trim()
    if (!t) {
      y -= 6
      continue
    }
    const h = t.match(/^(#{1,6})\s+(.*)$/)
    if (h) {
      y -= 6
      write(runs(h[2]), [16, 14, 12.5, 11.5, 11, 11][h[1].length - 1], M, maxW, true)
      y -= 2
      continue
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
      ensure(12)
      page.drawLine({ start: { x: M, y: y - 6 }, end: { x: W - M, y: y - 6 }, thickness: 0.6, color: rgb(0.75, 0.75, 0.78) })
      y -= 12
      continue
    }
    if (t.startsWith('|')) {
      // A table: gather its rows, skip the --- divider, split the width evenly.
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells)
        i++
      }
      i--
      const cols = Math.max(...rows.map((r) => r.length))
      const cw = maxW / cols
      rows.forEach((r, ri) => {
        const top = y
        let low = y
        for (let c = 0; c < cols; c++) {
          y = top
          write(runs(r[c] ?? ''), 9.5, M + c * cw + 3, cw - 6, ri === 0)
          low = Math.min(low, y)
        }
        y = low - 2
        page.drawLine({ start: { x: M, y: y + 1 }, end: { x: W - M, y: y + 1 }, thickness: 0.4, color: rgb(0.82, 0.82, 0.85) })
      })
      y -= 6
      continue
    }
    const b = raw.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/)
    if (b) {
      const indent = Math.min(3, Math.floor(b[1].length / 2))
      const x = M + 14 + indent * 14
      const mark = /\d/.test(b[2]) ? b[2].replace(')', '.') : '•'
      ensure(14)
      page.drawText(mark, { x: x - 12, y: y - 11, size: 11, font: reg, color: rgb(0.1, 0.1, 0.12) })
      write(runs(b[3].replace(/^\[( |x)\]\s*/i, (m) => (/x/i.test(m) ? '[x] ' : '[ ] '))), 11, x, maxW - (x - M))
      continue
    }
    if (t.startsWith('>')) {
      write(runs(t.replace(/^>\s?/, '')), 11, M + 12, maxW - 12, false, rgb(0.35, 0.35, 0.4))
      continue
    }
    write(runs(t), 11)
  }
  return doc.save()
}
