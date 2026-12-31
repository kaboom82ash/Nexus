import { useState, type ReactNode } from 'react'
import { markdownToDocx } from '../docx'

/** Bold, italics, code and links inside one line, as React nodes (no HTML is injected). */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^)\s]+)\)|\*[^*\s][^*]*\*|_[^_\s][^_]*_|https?:\/\/[^\s)]+)/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const t = m[0]
    const k = `${key}-${i++}`
    if (t.startsWith('**') || t.startsWith('__')) out.push(<strong key={k}>{t.slice(2, -2)}</strong>)
    else if (t.startsWith('`')) out.push(<code key={k}>{t.slice(1, -1)}</code>)
    else if (t.startsWith('[')) {
      const label = t.slice(1, t.indexOf(']('))
      out.push(
        <a key={k} href={m[2]} target="_blank" rel="noreferrer">
          {label}
        </a>,
      )
    } else if (t.startsWith('http'))
      out.push(
        <a key={k} href={t} target="_blank" rel="noreferrer">
          {t}
        </a>,
      )
    else out.push(<em key={k}>{t.slice(1, -1)}</em>)
    last = m.index + t.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** A small, safe Markdown view: headings, lists, quotes, code blocks, tables as text, paragraphs. */
export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const l = lines[i]
    const k = `b${i}`
    if (/^```/.test(l)) {
      const body: string[] = []
      i++
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++])
      i++
      blocks.push(<pre key={k}>{body.join('\n')}</pre>)
      continue
    }
    const h = l.match(/^(#{1,6})\s+(.*)$/)
    if (h) {
      const level = Math.min(4, h[1].length + 1)
      const Tag = `h${level}` as 'h2' | 'h3' | 'h4'
      blocks.push(<Tag key={k}>{inline(h[2], k)}</Tag>)
      i++
      continue
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) {
      const ordered = /^\s*\d+[.)]/.test(l)
      const items: ReactNode[] = []
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
        const it = lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, '')
        const box = it.match(/^\[([ xX])\]\s+(.*)$/)
        items.push(<li key={`${k}-${items.length}`}>{box ? <>{box[1] === ' ' ? '☐' : '☑'} {inline(box[2], `${k}l${items.length}`)}</> : inline(it, `${k}l${items.length}`)}</li>)
        i++
      }
      blocks.push(ordered ? <ol key={k}>{items}</ol> : <ul key={k}>{items}</ul>)
      continue
    }
    if (/^>\s?/.test(l)) {
      const q: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''))
      blocks.push(<blockquote key={k}>{inline(q.join(' '), k)}</blockquote>)
      continue
    }
    if (/^\s*(---|\*\*\*)\s*$/.test(l)) {
      blocks.push(<hr key={k} />)
      i++
      continue
    }
    if (/^\s*\|/.test(l)) {
      const rows: string[][] = []
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells)
        i++
      }
      blocks.push(
        <table key={k}>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri}>{r.map((c, ci) => (ri === 0 ? <th key={ci}>{inline(c, `${k}${ri}${ci}`)}</th> : <td key={ci}>{inline(c, `${k}${ri}${ci}`)}</td>))}</tr>
            ))}
          </tbody>
        </table>,
      )
      continue
    }
    if (!l.trim()) {
      i++
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>|\s*([-*+]|\d+[.)])\s+|\s*\|)/.test(lines[i])) para.push(lines[i++])
    blocks.push(<p key={k}>{inline(para.join(' '), k)}</p>)
  }
  return <div className="md">{blocks}</div>
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'result'

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

/**
 * An AI result shown as an attachment: a file card (name, size, when, model)
 * that opens into a formatted view, with download as Markdown or Word, copy,
 * and copy into the notes. The text itself stays in this browser.
 */
export function ResultAttachment({ title, text, meta, onToNotes, onRemove, defaultOpen = true }: { title: string; text: string; meta?: string; onToNotes?: () => void; onRemove?: () => void; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  const [copied, setCopied] = useState(false)
  const name = `${safeName(title)}.md`
  const size = new Blob([text]).size
  return (
    <div className="ratt">
      <div className="ratt__card">
        <span className="ratt__icon" aria-hidden>
          📄
        </span>
        <button className="ratt__name" onClick={() => setOpen(!open)} aria-expanded={open} title={open ? 'Hide the result' : 'Show the result'}>
          <b>{name}</b>
          <span className="small dim">
            {size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KB`}
            {meta ? ` · ${meta}` : ''}
          </span>
        </button>
        <span className="grow" />
        <button className="icon-btn" title="Download as Markdown (.md)" aria-label="Download as Markdown" onClick={() => download(name, text, 'text/markdown')}>
          ⬇
        </button>
        <button className="icon-btn" title="Download as Word (.docx)" aria-label="Download as Word" onClick={() => download(name.replace(/\.md$/, '.docx'), markdownToDocx(text, title) as BlobPart, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')}>
          W
        </button>
        <button
          className="icon-btn"
          title={copied ? 'Copied' : 'Copy the text'}
          aria-label="Copy the text"
          onClick={() => {
            void navigator.clipboard?.writeText(text)
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
        >
          {copied ? '✓' : '⧉'}
        </button>
        {onToNotes && (
          <button className="icon-btn" title="Copy into the notes" aria-label="Copy into the notes" onClick={onToNotes}>
            ↧
          </button>
        )}
        {onRemove && (
          <button className="icon-btn" title="Remove this result" aria-label="Remove this result" onClick={onRemove}>
            ✕
          </button>
        )}
      </div>
      {open && (
        <div className="ratt__view">
          <Markdown text={text} />
        </div>
      )}
    </div>
  )
}
