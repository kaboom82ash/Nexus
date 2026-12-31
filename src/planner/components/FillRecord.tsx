import { useEffect, useState } from 'react'
import { Modal } from '../../components/Modal'
import { store, usePlanner } from '../store'
import { errorText, useNav } from '../ui'
import { periodKeyLabel } from '../routines'
import { browserAgentTask, recordWorkbook, writeRecordCells } from '../routineRecords'
import { describeWorkbook, readXlsx, type ReadSheet } from '../xlsx'
import { hasClaudeKey, runFillRecord, type FillCell, type FillMaterial, type FillOutput } from '../claude'
import type { RoutineItem } from '../types'
import { loginHelper } from '../files'

const MAX_PDF = 15 * 1024 * 1024

async function readMaterial(f: File): Promise<FillMaterial> {
  const name = f.name
  if (/\.pdf$/i.test(name)) {
    if (f.size > MAX_PDF) throw new Error(`${name} is over 15 MB`)
    const buf = new Uint8Array(await f.arrayBuffer())
    let bin = ''
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
    return { name, pdf: btoa(bin) }
  }
  if (/\.xlsx$/i.test(name)) return { name, text: describeWorkbook(readXlsx(new Uint8Array(await f.arrayBuffer())), 400, 30) }
  return { name, text: (await f.text()).slice(0, 200000) }
}

/** The label next to a cell: the nearest text to its left, else above. */
function labelFor(sheets: ReadSheet[], c: FillCell): string {
  const sh = sheets.find((s) => s.name.toLowerCase() === c.sheet.toLowerCase()) ?? sheets[0]
  const m = /^([A-Z]+)(\d+)$/.exec(c.cell)
  if (!sh || !m) return ''
  const col = m[1].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
  const row = Number(m[2]) - 1
  for (let x = col - 1; x >= 0; x--) {
    const v = sh.rows[row]?.[x]
    if (typeof v === 'string' && v.trim()) return v
  }
  for (let y = row - 1; y >= 0; y--) {
    const v = sh.rows[y]?.[col]
    if (typeof v === 'string' && v.trim()) return v
  }
  return ''
}

/** Fill one instance's record with Claude: from the routine's websites and material you add. */
export function FillRecordDialog({ item, period, onClose }: { item: RoutineItem; period: string; onClose: () => void }) {
  const p = usePlanner()
  const nav = useNav()
  const sites = p.list('bookmarks').filter((b) => b.routineId === item.id)
  const open = sites.filter((b) => !b.needsLogin)
  const locked = sites.filter((b) => b.needsLogin)
  const [sheets, setSheets] = useState<ReadSheet[] | null>(null)
  const [from, setFrom] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [pasted, setPasted] = useState('')
  const [step, setStep] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [res, setRes] = useState<FillOutput | null>(null)
  const [pick, setPick] = useState<Record<number, boolean>>({})
  const [vals, setVals] = useState<Record<number, string>>({})
  const [ctl, setCtl] = useState<AbortController | null>(null)
  const [showTask, setShowTask] = useState(false)
  const helper = loginHelper()
  const [useHelper, setUseHelper] = useState(!!helper)

  useEffect(() => {
    recordWorkbook(item, period).then(
      (w) => {
        setSheets(w.sheets)
        setFrom(w.from === 'record' ? 'this instance’s record' : w.from === 'template' ? 'the template (a record is made when you write)' : 'a simple log sheet (attach a template for your own layout)')
      },
      (e) => setErr(errorText(e)),
    )
  }, [item.id, period]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async () => {
    if (!sheets) return
    setErr(null)
    setRes(null)
    const c = new AbortController()
    setCtl(c)
    try {
      setStep('Reading your files…')
      const materials: FillMaterial[] = []
      for (const f of files) materials.push(await readMaterial(f))
      if (pasted.trim()) materials.push({ name: 'Pasted (e.g. the browser agent’s reply)', text: pasted.trim() })
      const pr = item.projectId ? store.get('projects', item.projectId) : undefined
      const out = await runFillRecord({
        usage: { feature: 'Worksheet fill', label: item.title, routineId: item.id, taskId: item.taskId ?? null, projectId: item.projectId ?? null },
        routineTitle: item.title,
        period: periodKeyLabel(period),
        projectName: pr?.name ?? null,
        instruction: [item.fillPrompt, ...open.filter((b) => b.notes).map((b) => `From ${b.title}: ${b.notes}`)].filter(Boolean).join('\n'),
        workbook: describeWorkbook(sheets),
        pages: open.map((b) => ({ url: b.url, title: b.title, notes: b.notes })),
        materials,
        ...(helper && useHelper && locked.length ? { loginSites: locked.map((b) => ({ url: b.url, title: b.title, notes: b.notes })), readSignedIn: (u: string, site: string) => helper.siteRead(u, site) } : {}),
        onStep: setStep,
        signal: c.signal,
      })
      setRes(out)
      setPick(Object.fromEntries(out.cells.map((_, i) => [i, true])))
      setVals(Object.fromEntries(out.cells.map((x, i) => [i, String(x.value)])))
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setStep(null)
      setCtl(null)
    }
  }

  const write = async () => {
    if (!res) return
    setErr(null)
    setStep('Writing to the record…')
    try {
      const edits = res.cells.map((c, i) => ({ c, i })).filter(({ i }) => pick[i]).map(({ c, i }) => ({ sheet: c.sheet, cell: c.cell, value: vals[i] ?? c.value }))
      const out = await writeRecordCells(item, period, edits)
      nav.toast(`Wrote ${out.written.length} value${out.written.length === 1 ? '' : 's'} to ${out.rec.name}${out.skipped.length ? ` · skipped ${out.skipped.map((s) => `${s.edit.cell} (${s.why})`).join(', ')}` : ''}`)
      onClose()
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setStep(null)
    }
  }

  const task = browserAgentTask(item, period)
  return (
    <Modal onClose={onClose}>
      <div className="fillrec">
        <div className="row">
          <h3 className="grow">✨ Fill the record · {item.title} · {periodKeyLabel(period)}</h3>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        <p className="small dim">Claude reads the routine’s websites and what you add here, proposes the values, and you check them before anything is written. Working from {from || '…'}.</p>

        <div className="fillrec__sec">
          <b>Websites</b>
          {!sites.length && <span className="small dim">None saved on this routine yet: add them in the routine’s window.</span>}
          {open.map((b) => (
            <div key={b.id} className="small">
              🌐 {b.title} <span className="dim">· Claude reads it</span>
            </div>
          ))}
          {locked.map((b) => (
            <div key={b.id} className="row small">
              🔒 {b.title} <span className="dim grow">· needs your login</span>
              <a className="btn btn--sm" href={b.url} target="_blank" rel="noreferrer">
                Open ↗
              </a>
            </div>
          ))}
          {locked.length > 0 && helper && (
            <label className="row small fillrec__helper">
              <input type="checkbox" checked={useHelper} onChange={(e) => setUseHelper(e.target.checked)} />
              🔑 Let the login helper sign in to {locked.length === 1 ? 'this site' : 'these sites'} and read pages for Claude (read-only; it shows its window if the site asks for a code)
            </label>
          )}
          {locked.length > 0 && !(helper && useHelper) && (
            <div className="fillrec__agent">
              <p className="small">
                {helper ? 'Without the login helper: download' : 'For sites behind a login, the planner in a web browser doesn’t sign in (the Nexus desktop app has a login helper that can). Either download'} the statement or export and add it below, or let a browser agent such as Claude in Chrome do it in your own browser, where you’re signed in: copy this task to it, then paste its reply below.
              </p>
              <div className="row">
                <button
                  className="btn btn--sm"
                  onClick={() =>
                    navigator.clipboard.writeText(task).then(
                      () => nav.toast('Task copied: paste it into your browser agent'),
                      () => setShowTask(true),
                    )
                  }
                >
                  📋 Copy browser agent task
                </button>
                <button className="btn btn--sm btn--ghost" onClick={() => setShowTask(!showTask)}>
                  {showTask ? 'Hide' : 'Show'} task
                </button>
              </div>
              {showTask && <pre className="fillrec__task">{task}</pre>}
            </div>
          )}
        </div>

        <div className="fillrec__sec">
          <b>Material</b>
          <label className="btn btn--sm fillrec__files">
            📎 Add statements or exports (PDF, CSV, Excel, text)
            <input type="file" multiple accept=".pdf,.csv,.tsv,.txt,.xlsx,.json,.md" hidden onChange={(e) => setFiles([...files, ...Array.from(e.target.files ?? [])])} />
          </label>
          {files.map((f, i) => (
            <div key={i} className="row small">
              📄 {f.name}
              <button className="icon-btn" title="Remove" onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                ✕
              </button>
            </div>
          ))}
          <textarea rows={3} placeholder="Paste figures or the browser agent’s reply here…" value={pasted} onChange={(e) => setPasted(e.target.value)} />
          <p className="small dim">Files are sent to Claude to read and aren’t kept by the planner.</p>
        </div>

        <div className="row">
          {!hasClaudeKey() && <span className="small warn-text grow">Add your Claude API key in Planner → Settings first.</span>}
          <span className="grow" />
          {ctl ? (
            <button className="btn btn--sm" onClick={() => ctl.abort()}>
              Stop
            </button>
          ) : (
            <button className="btn btn--primary" disabled={!sheets || !!step || !hasClaudeKey() || (!open.length && !files.length && !pasted.trim() && !(helper && useHelper && locked.length))} onClick={run}>
              ✨ Get the values
            </button>
          )}
        </div>
        {step && <p className="small dim">{step}</p>}
        {err && <p className="widget__error">{err}</p>}

        {res && sheets && (
          <div className="fillrec__sec">
            <b>Check the values</b>
            {res.note && <p className="small">{res.note}</p>}
            {res.cells.length ? (
              <table className="fillrec__table">
                <thead>
                  <tr>
                    <th />
                    <th>Cell</th>
                    <th>For</th>
                    <th>Value</th>
                    <th>From</th>
                  </tr>
                </thead>
                <tbody>
                  {res.cells.map((c, i) => (
                    <tr key={i}>
                      <td>
                        <input type="checkbox" checked={!!pick[i]} onChange={(e) => setPick({ ...pick, [i]: e.target.checked })} aria-label={`Write ${c.cell}`} />
                      </td>
                      <td className="small">
                        {sheets.length > 1 ? `${c.sheet}!` : ''}
                        {c.cell}
                      </td>
                      <td className="small">{labelFor(sheets, c)}</td>
                      <td>
                        <input value={vals[i] ?? ''} onChange={(e) => setVals({ ...vals, [i]: e.target.value })} aria-label={`Value for ${c.cell}`} />
                      </td>
                      <td className="small dim">{c.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="small dim">Claude found nothing to put in the record.</p>
            )}
            {res.missing.length > 0 && (
              <div className="small">
                <b>Not found:</b>
                <ul>
                  {res.missing.map((m, i) => (
                    <li key={i}>{m}</li>
                  ))}
                </ul>
              </div>
            )}
            {res.sources.some((s) => !s.ok) && <p className="small warn-text">Some pages couldn’t be read ({res.sources.filter((s) => !s.ok).map((s) => s.error).join(', ')}).</p>}
            <div className="row">
              <span className="grow" />
              <button className="btn btn--primary" disabled={!!step || !Object.values(pick).some(Boolean)} onClick={write}>
                Write {Object.values(pick).filter(Boolean).length} to the record
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
