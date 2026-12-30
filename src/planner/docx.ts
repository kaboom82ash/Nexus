/**
 * Word files for automated routine steps: read a .docx's text and its
 * {placeholders}, fill a template (docxtemplater), or build a plain document
 * from Markdown. Everything runs in the browser; nothing is uploaded.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

const decodeXml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The document's text, one line per paragraph. */
export function docxText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: (f) => f.name === 'word/document.xml' })
  const xml = files['word/document.xml']
  if (!xml) throw new Error('This is not a Word (.docx) file.')
  return strFromU8(xml)
    .split(/<\/w:p>/)
    .map((p) =>
      decodeXml(
        (p.match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>|<w:tab\/>|<w:br\/>/g) ?? [])
          .map((t) => (t === '<w:tab/>' ? '\t' : t === '<w:br/>' ? '\n' : t.replace(/<[^>]+>/g, '')))
          .join(''),
      ),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** The template's {placeholders}, in order, without repeats. */
export function docxTags(bytes: Uint8Array): string[] {
  const seen = new Set<string>()
  for (const m of docxText(bytes).matchAll(/\{([^{}\n]{1,80})\}/g)) {
    const t = m[1].trim()
    if (t && !/^[#/^]/.test(t)) seen.add(t)
  }
  return [...seen]
}

/** Fill a Word template's placeholders. Missing values are left blank. */
export async function fillDocx(bytes: Uint8Array, values: Record<string, string>): Promise<Uint8Array> {
  const [{ default: PizZip }, { default: Docxtemplater }] = await Promise.all([import('pizzip'), import('docxtemplater')])
  const doc = new Docxtemplater(new PizZip(bytes), { paragraphLoop: true, linebreaks: true, nullGetter: () => '' })
  doc.render(values)
  return doc.getZip().generate({ type: 'uint8array' }) as Uint8Array
}

/** **bold** spans as Word runs. */
function runs(text: string, base = ''): string {
  return text
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part) => {
      const bold = /^\*\*[^*]+\*\*$/.test(part)
      const t = bold ? part.slice(2, -2) : part
      return `<w:r>${bold || base ? `<w:rPr>${bold ? '<w:b/>' : ''}${base}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`
    })
    .join('')
}

/** A plain Word document from Markdown: headings, bullets, numbered lines, bold, tables as tab-separated rows. */
export function markdownToDocx(md: string, title?: string): Uint8Array {
  const body: string[] = []
  if (title) body.push(`<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr>${runs(title)}</w:p>`)
  for (const raw of md.replace(/\r/g, '').split('\n')) {
    const line = raw.trimEnd()
    if (/^\s*\|?\s*:?-{3,}/.test(line)) continue
    const h = /^(#{1,3})\s+(.*)$/.exec(line)
    if (h) {
      body.push(`<w:p><w:pPr><w:pStyle w:val="Heading${h[1].length}"/></w:pPr>${runs(h[2])}</w:p>`)
      continue
    }
    const b = /^\s*[-*•]\s+(.*)$/.exec(line)
    if (b) {
      body.push(`<w:p><w:pPr><w:ind w:left="360" w:hanging="240"/></w:pPr>${runs(`• ${b[1]}`)}</w:p>`)
      continue
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
      body.push(`<w:p>${cells.map((c, i) => (i ? '<w:r><w:tab/></w:r>' : '') + runs(c)).join('')}</w:p>`)
      continue
    }
    body.push(line ? `<w:p>${runs(line)}</w:p>` : '<w:p/>')
  }
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
  const style = (id: string, name: string, size: number, bold = true) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="80"/></w:pPr><w:rPr>${bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/></w:rPr></w:style>`
  return zipSync({
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    'word/_rels/document.xml.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    ),
    'word/styles.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${style('Title', 'Title', 40)}${style('Heading1', 'heading 1', 32)}${style('Heading2', 'heading 2', 28)}${style('Heading3', 'heading 3', 24)}</w:styles>`,
    ),
    'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1200" w:right="1200" w:bottom="1200" w:left="1200" w:header="600" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>`),
  })
}
