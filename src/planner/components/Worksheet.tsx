import { useMemo, useState } from 'react'
import { Modal } from '../../components/Modal'
import { newId, store, usePlanner } from '../store'
import { checkFor, recentOccurrences, setOccurrence, completeOccurrence } from '../routines'
import { readXlsx, writeXlsx, downloadBytes, XLSX_MIME, excelSerialToYmd, type ReadSheet, type CellValue } from '../xlsx'
import {
  buildWorksheet,
  checklistFromText,
  formatMoney,
  guessColumns,
  guessHeaderRow,
  guessRows,
  isFilled,
  readCsv,
  usedColumns,
  worksheetProgress,
  worksheetTotals,
  type Cell,
  type ColumnPlan,
  type RowPlan,
} from '../worksheet'
import { Segmented } from '../ui'
import type { RoutineItem, Worksheet, WorksheetColType, WorksheetColumn, WorksheetEntries, WorksheetRow, WorksheetValue } from '../types'

const TYPE_LABEL: Record<WorksheetColType, string> = { text: 'Text', number: 'Number', money: 'Money', check: 'Tick box', date: 'Date' }
const USE_LABEL: Record<ColumnPlan['use'], string> = {
  label: 'Item name',
  template: 'Keep (same each time)',
  entry: 'Fill in each time',
  skip: 'Leave out',
}
const ROW_NEXT: Record<RowPlan, RowPlan> = { item: 'section', section: 'skip', skip: 'item' }

function showCell(v: Cell): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : formatMoney(v)
  return String(v)
}

/** Set up a routine's worksheet: import a spreadsheet, or type a checklist. */
export function WorksheetSetup({ item, onClose }: { item: RoutineItem; onClose: () => void }) {
  const [mode, setMode] = useState<'import' | 'checklist'>('import')
  const [sheets, setSheets] = useState<ReadSheet[] | null>(null)
  const [fileName, setFileName] = useState('')
  const [sheetIdx, setSheetIdx] = useState(0)
  const [header, setHeader] = useState(0)
  const [cols, setCols] = useState<Record<number, ColumnPlan>>({})
  const [rowPlan, setRowPlan] = useState<Record<number, RowPlan>>({})
  const [err, setErr] = useState('')
  const [lines, setLines] = useState(() => (item.worksheet ? item.worksheet.rows.map((r) => (r.kind === 'section' ? `${r.label}:` : r.label)).join('\n') : ''))
  const rows: Cell[][] = sheets?.[sheetIdx]?.rows ?? []

  const plan = (rs: Cell[][], h: number, bold?: boolean[][]) => {
    const c = guessColumns(rs, h)
    setCols(c)
    const label = Number(Object.keys(c).find((k) => c[Number(k)].use === 'label') ?? 0)
    setRowPlan(guessRows(rs, h, label, bold))
  }
  const load = async (f: File) => {
    setErr('')
    try {
      const read = /\.csv$/i.test(f.name) ? [readCsv(await f.text())] : readXlsx(new Uint8Array(await f.arrayBuffer()))
      const usable = read.filter((s) => s.rows.some((r) => r?.some((v) => v !== null && v !== '')))
      if (!usable.length) throw new Error('That file has no filled-in sheet.')
      setSheets(usable)
      setFileName(f.name)
      setSheetIdx(0)
      const h = guessHeaderRow(usable[0].rows)
      setHeader(h)
      plan(usable[0].rows, h, usable[0].bold)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not read that file.')
    }
  }
  const shown = usedColumns(rows, header).filter((c) => cols[c])
  const labelCol = shown.find((c) => cols[c].use === 'label')
  const counts = useMemo(() => {
    const v = Object.values(rowPlan)
    return { items: v.filter((x) => x === 'item').length, sections: v.filter((x) => x === 'section').length }
  }, [rowPlan])

  const save = (ws: Worksheet) => {
    if (item.worksheet && !confirm('Replace this routine’s worksheet? Entries already made stay with their periods but only show for rows that still exist.')) return
    store.patch('routineItems', item.id, { worksheet: ws, outputKind: 'worksheet' }, 'Set up worksheet')
    onClose()
  }

  return (
    <Modal onClose={onClose}>
      <div className="wsheet wsheet--setup">
        <div className="rprompt__head">
          <span className="rprompt__icon">🧾</span>
          <div>
            <h3>Worksheet for “{item.title}”</h3>
            <div className="small dim">A form filled in every {item.cadence === 'daily' ? 'day' : item.cadence.replace(/ly$/, '')}. Each period’s entries are kept with that period.</div>
          </div>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        <Segmented
          value={mode}
          onChange={(m) => setMode(m as 'import' | 'checklist')}
          options={[
            { value: 'import', label: '📥 Import a spreadsheet' },
            { value: 'checklist', label: '☑ Type a checklist' },
          ]}
        />
        {mode === 'checklist' ? (
          <>
            <p className="small dim">One item per line. End a line with “:” to start a section.</p>
            <textarea className="wsheet__lines" rows={10} value={lines} onChange={(e) => setLines(e.target.value)} placeholder={'Bills:\nPay power bill\nPay internet\nSavings:\nMove money to savings'} />
            <div className="row">
              <span className="grow" />
              <button className="btn btn--primary" disabled={!lines.trim()} onClick={() => save(checklistFromText(lines))}>
                Save checklist
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="btn wsheet__file">
              📂 {fileName ? `Change file (${fileName})` : 'Choose an Excel (.xlsx) or CSV file'}
              <input type="file" accept=".xlsx,.csv" hidden onChange={(e) => e.target.files?.[0] && void load(e.target.files[0])} />
            </label>
            {err && <div className="danger-text small">{err}</div>}
            {sheets && (
              <>
                <div className="row wsheet__opts">
                  {sheets.length > 1 && (
                    <label className="small">
                      Sheet{' '}
                      <select
                        value={sheetIdx}
                        onChange={(e) => {
                          const i = Number(e.target.value)
                          setSheetIdx(i)
                          const h = guessHeaderRow(sheets[i].rows)
                          setHeader(h)
                          plan(sheets[i].rows, h, sheets[i].bold)
                        }}
                      >
                        {sheets.map((s, i) => (
                          <option key={i} value={i}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="small">
                    Headings are on row{' '}
                    <input
                      className="num-sm"
                      type="number"
                      min={1}
                      max={rows.length}
                      value={header + 1}
                      onChange={(e) => {
                        const h = Math.max(0, Math.min(rows.length - 1, Number(e.target.value) - 1 || 0))
                        setHeader(h)
                        plan(rows, h, sheets[sheetIdx]?.bold)
                      }}
                    />
                  </label>
                  <span className="small dim">
                    {counts.items} items in {counts.sections} sections · click a row’s tag to switch Item / Section / Skip
                  </span>
                </div>
                <div className="wsheet__scroll">
                  <table className="wsheet__table wsheet__table--preview">
                    <thead>
                      <tr>
                        <th />
                        {shown.map((c) => (
                          <th key={c} className={`is-${cols[c].use}`}>
                            <input
                              className="wsheet__colname"
                              value={cols[c].name}
                              aria-label="Column name"
                              onChange={(e) => setCols({ ...cols, [c]: { ...cols[c], name: e.target.value } })}
                            />
                            <select
                              value={cols[c].use}
                              aria-label={`Use of ${cols[c].name}`}
                              onChange={(e) => {
                                const use = e.target.value as ColumnPlan['use']
                                const next = { ...cols }
                                // Only one item-name column.
                                if (use === 'label') for (const k of Object.keys(next)) if (next[Number(k)].use === 'label') next[Number(k)] = { ...next[Number(k)], use: 'skip' }
                                next[c] = { ...cols[c], use }
                                setCols(next)
                                if (use === 'label') setRowPlan(guessRows(rows, header, c, sheets[sheetIdx]?.bold))
                              }}
                            >
                              {(Object.keys(USE_LABEL) as ColumnPlan['use'][]).map((u) => (
                                <option key={u} value={u}>
                                  {USE_LABEL[u]}
                                </option>
                              ))}
                            </select>
                            {(cols[c].use === 'template' || cols[c].use === 'entry') && (
                              <select value={cols[c].type} aria-label={`Type of ${cols[c].name}`} onChange={(e) => setCols({ ...cols, [c]: { ...cols[c], type: e.target.value as WorksheetColType } })}>
                                {(Object.keys(TYPE_LABEL) as WorksheetColType[]).map((t) => (
                                  <option key={t} value={t}>
                                    {TYPE_LABEL[t]}
                                  </option>
                                ))}
                              </select>
                            )}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(header + 1, header + 301).map((r, i) => {
                        const ri = header + 1 + i
                        const rp = rowPlan[ri] ?? 'skip'
                        if (labelCol === undefined) return null
                        return (
                          <tr key={ri} className={`is-${rp}`}>
                            <td>
                              <button className={`wsheet__tag wsheet__tag--${rp}`} onClick={() => setRowPlan({ ...rowPlan, [ri]: ROW_NEXT[rp] })} title="Switch Item / Section / Skip">
                                {rp === 'item' ? 'Item' : rp === 'section' ? 'Section' : 'Skip'}
                              </button>
                            </td>
                            {shown.map((c) => (
                              <td key={c} className={`is-${cols[c].use}`}>
                                {cols[c].use === 'entry' ? rp === 'item' && <span className="wsheet__blank">fill in</span> : showCell(r?.[c] ?? null)}
                              </td>
                            ))}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="small dim">
                  The rows, and the columns you keep, are saved with the routine (and to Supabase when sync is on). Columns you leave out are not saved. Formulas come in as
                  their last calculated values.
                </p>
                <div className="row">
                  <span className="grow" />
                  <button
                    className="btn btn--primary"
                    disabled={labelCol === undefined || counts.items === 0}
                    onClick={() => save(buildWorksheet(rows, header, cols, rowPlan, fileName))}
                  >
                    Create worksheet
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

function parseValue(col: WorksheetColumn, raw: string | boolean): WorksheetValue {
  if (typeof raw === 'boolean') return raw
  const t = raw.trim()
  if (!t) return null
  if (col.type === 'money' || col.type === 'number') {
    const n = Number(t.replace(/[$,£€\s]/g, ''))
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
  }
  return t
}

function EntryInput({ col, value, onChange, label }: { col: WorksheetColumn; value: WorksheetValue | undefined; onChange: (v: WorksheetValue) => void; label: string }) {
  if (col.type === 'check')
    return <input type="checkbox" className="wsheet__check" checked={value === true} onChange={(e) => onChange(e.target.checked)} aria-label={`${col.name}: ${label}`} />
  return (
    <input
      className={`wsheet__in wsheet__in--${col.type}`}
      type={col.type === 'date' ? 'date' : 'text'}
      inputMode={col.type === 'money' || col.type === 'number' ? 'decimal' : undefined}
      defaultValue={value === null || value === undefined ? '' : typeof value === 'number' && col.type === 'money' ? value.toFixed(2) : String(value)}
      key={String(value ?? '')}
      aria-label={`${col.name}: ${label}`}
      onBlur={(e) => {
        const v = parseValue(col, e.target.value)
        if (v !== (value ?? null)) onChange(v)
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  )
}

function shownValue(col: WorksheetColumn, v: WorksheetValue | undefined): string {
  if (v === null || v === undefined || v === '') return ''
  if (col.type === 'check') return v ? '✓' : ''
  if (col.type === 'money' && typeof v === 'number') return formatMoney(v)
  if (col.type === 'date' && typeof v === 'number') return excelSerialToYmd(v) ?? String(v)
  return String(v)
}

/** Fill in one period of a worksheet routine. */
export function WorksheetForm({ item, period: initial, onClose }: { item: RoutineItem; period: string; onClose: () => void }) {
  const p = usePlanner()
  const live = p.get('routineItems', item.id) ?? item
  const ws = live.worksheet
  const [period, setPeriod] = useState(initial)
  const [editing, setEditing] = useState(false)
  const periods = recentOccurrences(live, 13)
  if (!periods.some((o) => o.period === period)) periods.push({ period, date: new Date(), label: period, current: false, state: 'todo' })
  const check = checkFor(live.id, period)
  const entries: WorksheetEntries = check?.entries ?? {}
  if (!ws) return null
  const occ = periods.find((o) => o.period === period)!
  const done = !!check && (!check.status || check.status === 'done')

  const setEntry = (rowId: string, colId: string, v: WorksheetValue) => {
    const next: WorksheetEntries = { ...entries, [rowId]: { ...(entries[rowId] ?? {}), [colId]: v } }
    setOccurrence(live, period, { entries: next, ...(check ? {} : { status: 'doing' }) }, `Filled in ${live.title}`)
  }
  const setTemplate = (next: Worksheet, label: string) => store.patch('routineItems', live.id, { worksheet: next }, label)
  const prevPeriod = periods.find((o) => o.period < period && checkFor(live.id, o.period)?.entries)
  const prog = worksheetProgress(ws, entries)
  const totals = worksheetTotals(ws, entries)

  const exportXlsx = () => {
    const header = [{ header: 'Item', width: 32 }, ...ws.columns.map((c) => ({ header: c.name, width: c.type === 'text' ? 24 : 14 }))]
    const sectionRows: number[] = []
    const out: CellValue[][] = []
    ws.rows.forEach((r) => {
      if (r.kind === 'section') sectionRows.push(out.length)
      out.push([r.label, ...ws.columns.map((c) => (r.kind === 'section' ? null : ((c.role === 'entry' ? entries[r.id]?.[c.id] : r.values[c.id]) ?? null)))])
    })
    out.push(['Total', ...ws.columns.map((c) => (totals.numeric.includes(c) ? Math.round((totals.grand[c.id] ?? 0) * 100) / 100 : null))])
    sectionRows.push(out.length - 1)
    downloadBytes(writeXlsx([{ name: occ.label.slice(0, 31), columns: header, rows: out, sectionRows }]), `${live.title} ${period}.xlsx`, XLSX_MIME)
  }

  let section: string | null = null
  return (
    <Modal onClose={onClose}>
      <div className="wsheet wsheet--form">
        <div className="rprompt__head">
          <span className="rprompt__icon">🧾</span>
          <div className="grow">
            <h3>{live.title}</h3>
            <div className="row small">
              <select value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Period">
                {periods.map((o) => (
                  <option key={o.period} value={o.period}>
                    {o.label}
                    {checkFor(live.id, o.period)?.entries ? ' ✎' : ''}
                  </option>
                ))}
              </select>
              <span className={`occ__state occ__state--${occ.state}`}>{done ? 'Done' : check ? 'In progress' : 'To do'}</span>
              <span className="dim">
                {prog.filled}/{prog.of} filled in
              </span>
            </div>
          </div>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="wsheet__progress">
          <span style={{ width: `${prog.of ? (prog.filled / prog.of) * 100 : 0}%` }} />
        </div>
        <div className="wsheet__scroll">
          <table className="wsheet__table">
            <thead>
              <tr>
                <th>Item</th>
                {ws.columns.map((c) => (
                  <th key={c.id} className={`is-${c.role} is-${c.type}`} title={c.role === 'entry' ? 'Filled in each time' : 'The same each time'}>
                    {c.name}
                    {c.role === 'entry' && <span className="wsheet__pen"> ✎</span>}
                  </th>
                ))}
                {editing && <th />}
              </tr>
            </thead>
            <tbody>
              {ws.rows.map((r) => {
                if (r.kind === 'section') {
                  section = r.id
                  const sums = totals.sections.get(r.id) ?? {}
                  return (
                    <tr key={r.id} className="is-section">
                      <th scope="row">{editing ? <RowLabel ws={ws} row={r} save={setTemplate} /> : r.label}</th>
                      {ws.columns.map((c) => (
                        <td key={c.id} className={`is-${c.type}`}>
                          {totals.numeric.includes(c) && sums[c.id] ? formatMoney(sums[c.id]) : ''}
                        </td>
                      ))}
                      {editing && <RowTools ws={ws} row={r} save={setTemplate} />}
                    </tr>
                  )
                }
                const full = ws.columns.filter((c) => c.role === 'entry').every((c) => isFilled(entries[r.id]?.[c.id]))
                return (
                  <tr key={r.id} className={`is-item ${full ? 'is-full' : ''} ${section ? 'in-section' : ''}`}>
                    <th scope="row">{editing ? <RowLabel ws={ws} row={r} save={setTemplate} /> : r.label}</th>
                    {ws.columns.map((c) => (
                      <td key={c.id} className={`is-${c.role} is-${c.type}`}>
                        {c.role === 'entry' ? (
                          <EntryInput col={c} value={entries[r.id]?.[c.id]} label={r.label} onChange={(v) => setEntry(r.id, c.id, v)} />
                        ) : editing ? (
                          <EntryInput
                            col={c}
                            value={r.values[c.id]}
                            label={r.label}
                            onChange={(v) => setTemplate({ ...ws, rows: ws.rows.map((x) => (x.id === r.id ? { ...x, values: { ...x.values, [c.id]: v } } : x)) }, 'Edited worksheet')}
                          />
                        ) : (
                          shownValue(c, r.values[c.id])
                        )}
                      </td>
                    ))}
                    {editing && <RowTools ws={ws} row={r} save={setTemplate} />}
                  </tr>
                )
              })}
            </tbody>
            {totals.numeric.length > 0 && (
              <tfoot>
                <tr>
                  <th scope="row">Total</th>
                  {ws.columns.map((c) => (
                    <td key={c.id} className={`is-${c.type}`}>
                      {totals.numeric.includes(c) ? formatMoney(totals.grand[c.id] ?? 0) : ''}
                    </td>
                  ))}
                  {editing && <td />}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {editing && (
          <div className="row">
            <button
              className="btn btn--sm"
              onClick={() => setTemplate({ ...ws, rows: [...ws.rows, { id: newId(), kind: 'item', label: 'New item', values: {} }] }, 'Added worksheet row')}
            >
              + Row
            </button>
            <button
              className="btn btn--sm"
              onClick={() => setTemplate({ ...ws, rows: [...ws.rows, { id: newId(), kind: 'section', label: 'New section', values: {} }] }, 'Added worksheet section')}
            >
              + Section
            </button>
            <button
              className="btn btn--sm"
              onClick={() => {
                const name = prompt('Name of the new fill-in column (e.g. Paid on)')
                if (name?.trim()) setTemplate({ ...ws, columns: [...ws.columns, { id: newId(), name: name.trim(), type: 'text', role: 'entry' }] }, 'Added worksheet column')
              }}
            >
              + Fill-in column
            </button>
          </div>
        )}
        <div className="row wsheet__foot">
          <button className={`btn btn--sm ${editing ? 'btn--primary' : 'btn--ghost'}`} onClick={() => setEditing(!editing)}>
            {editing ? 'Done editing' : '✏️ Edit rows'}
          </button>
          {prevPeriod && Object.keys(entries).length === 0 && (
            <button
              className="btn btn--sm"
              title="Start from what was entered last time"
              onClick={() => setOccurrence(live, period, { entries: structuredClone(checkFor(live.id, prevPeriod.period)?.entries ?? {}), status: 'doing' }, `Copied ${prevPeriod.label}`)}
            >
              ⧉ Copy {prevPeriod.label}
            </button>
          )}
          <button className="btn btn--sm" onClick={exportXlsx}>
            ⬇ Excel
          </button>
          <span className="grow" />
          {done ? (
            <button className="btn btn--sm btn--ghost" onClick={() => setOccurrence(live, period, { status: 'doing' })}>
              Reopen
            </button>
          ) : (
            <button className="btn btn--primary" onClick={() => completeOccurrence(live, period)}>
              ✓ Mark {occ.label} done
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}

function RowLabel({ ws, row, save }: { ws: Worksheet; row: WorksheetRow; save: (w: Worksheet, label: string) => void }) {
  return (
    <input
      className="wsheet__in wsheet__in--label"
      defaultValue={row.label}
      aria-label="Row name"
      onBlur={(e) => {
        const v = e.target.value.trim()
        if (v && v !== row.label) save({ ...ws, rows: ws.rows.map((x) => (x.id === row.id ? { ...x, label: v } : x)) }, 'Renamed worksheet row')
      }}
    />
  )
}

function RowTools({ ws, row, save }: { ws: Worksheet; row: WorksheetRow; save: (w: Worksheet, label: string) => void }) {
  const i = ws.rows.findIndex((x) => x.id === row.id)
  const move = (d: number) => {
    const rows = [...ws.rows]
    const j = i + d
    if (j < 0 || j >= rows.length) return
    ;[rows[i], rows[j]] = [rows[j], rows[i]]
    save({ ...ws, rows }, 'Moved worksheet row')
  }
  return (
    <td className="wsheet__tools">
      <button className="icon-btn" aria-label="Move up" onClick={() => move(-1)}>
        ↑
      </button>
      <button className="icon-btn" aria-label="Move down" onClick={() => move(1)}>
        ↓
      </button>
      <button className="icon-btn" aria-label={`Remove ${row.label}`} onClick={() => save({ ...ws, rows: ws.rows.filter((x) => x.id !== row.id) }, 'Removed worksheet row')}>
        ✕
      </button>
    </td>
  )
}

/** Progress line and buttons for a worksheet routine inside an occurrence card. */
export function WorksheetSummary({ item, period, onOpen }: { item: RoutineItem; period: string; onOpen: () => void }) {
  usePlanner()
  if (!item.worksheet) return null
  const prog = worksheetProgress(item.worksheet, checkFor(item.id, period)?.entries)
  return (
    <div className="wsheet__sum">
      <span className="wsheet__bar">
        <span style={{ width: `${prog.of ? (prog.filled / prog.of) * 100 : 0}%` }} />
      </span>
      <span className="small dim">
        {prog.filled}/{prog.of} filled in
      </span>
      <button className="btn btn--sm btn--primary" onClick={onOpen}>
        🧾 Fill in worksheet
      </button>
    </div>
  )
}
