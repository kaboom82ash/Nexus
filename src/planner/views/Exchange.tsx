import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { usePlanner } from '../store'
import { sortedProjects } from '../actions'
import { parseYmd, todayStr, ymd } from '../dates'
import { analyzeWorkbook, applyImport, exportDayXlsx, exportPlannerXlsx, printDay, printPlanner, type ImportChange, type ImportResult } from '../exchange'
import { Card, errorText, useNav } from '../ui'

type What = 'day' | 'planner'
type Format = 'xlsx' | 'pdf'

/** Calendar's "Export day" button sets this so the page opens on that day. */
export const EXCHANGE_PRESET_KEY = 'nexus.planner.exchangePreset'

function loadPreset(): { what?: What; date?: string; tab?: 'export' | 'import' } {
  try {
    return JSON.parse(sessionStorage.getItem(EXCHANGE_PRESET_KEY) ?? '{}')
  } catch {
    return {}
  }
}

export function Exchange() {
  const preset = useMemo(loadPreset, [])
  useEffect(() => {
    // Consume it after mount (not during render, which React may repeat).
    sessionStorage.removeItem(EXCHANGE_PRESET_KEY)
  }, [])
  const [tab, setTab] = useState<'export' | 'import'>(preset.tab ?? 'export')
  return (
    <div className="view">
      <div className="view__head">
        <h2>Export &amp; import</h2>
        <span className="dim">Take your plan to Excel or PDF, and bring edits back after you review them.</span>
      </div>
      <div className="xbig-tabs">
        <button className={`xbig-tab ${tab === 'export' ? 'is-on' : ''}`} onClick={() => setTab('export')}>
          <span className="xbig-tab__icon">📤</span>
          <span>
            <b>Export</b>
            <small>A day, or the whole planner</small>
          </span>
        </button>
        <button className={`xbig-tab ${tab === 'import' ? 'is-on' : ''}`} onClick={() => setTab('import')}>
          <span className="xbig-tab__icon">📥</span>
          <span>
            <b>Import updates</b>
            <small>Merge an edited Excel file</small>
          </span>
        </button>
      </div>
      {tab === 'export' ? <ExportPane preset={preset} /> : <ImportPane />}
    </div>
  )
}

function ProjectPicker({ selected, setSelected }: { selected: Set<string>; setSelected: (s: Set<string>) => void }) {
  const p = usePlanner()
  void p
  const projects = sortedProjects()
  const active = projects.filter((x) => x.status === 'active')
  const toggle = (id: string) => {
    const n = new Set(selected)
    n.has(id) ? n.delete(id) : n.add(id)
    setSelected(n)
  }
  return (
    <div>
      <div className="xpick__bar">
        <button className="btn btn--sm" onClick={() => setSelected(new Set(active.map((x) => x.id)))}>
          All active ({active.length})
        </button>
        <button className="btn btn--sm" onClick={() => setSelected(new Set(projects.map((x) => x.id)))}>
          Everything
        </button>
        <button className="btn btn--sm btn--ghost" onClick={() => setSelected(new Set())}>
          Clear
        </button>
        <span className="dim small">{selected.size} selected</span>
      </div>
      <div className="xpick">
        {projects.map((pr) => (
          <button
            key={pr.id}
            className={`xpick__chip ${selected.has(pr.id) ? 'is-on' : ''} ${pr.status !== 'active' ? 'is-paused' : ''}`}
            style={{ '--pc': pr.color } as CSSProperties}
            onClick={() => toggle(pr.id)}
            aria-pressed={selected.has(pr.id)}
          >
            <span className="xpick__tick">{selected.has(pr.id) ? '✓' : ''}</span>
            <span>{pr.icon}</span> {pr.name}
            {pr.status !== 'active' && <span className="small dim"> · {pr.status}</span>}
          </button>
        ))}
      </div>
    </div>
  )
}

function ExportPane({ preset }: { preset: { what?: What; date?: string } }) {
  const nav = useNav()
  const [what, setWhat] = useState<What>(preset.what ?? 'planner')
  const [format, setFormat] = useState<Format>('xlsx')
  const [date, setDate] = useState(preset.date ?? todayStr())
  const [includeDone, setIncludeDone] = useState(false)
  const [weeks, setWeeks] = useState(4)
  const [selected, setSelected] = useState<Set<string>>(() => new Set(sortedProjects().filter((x) => x.status === 'active').map((x) => x.id)))
  const ids = [...selected]

  const run = () => {
    if (!ids.length) return
    try {
      if (what === 'day') {
        const d = parseYmd(date)
        if (format === 'xlsx') {
          exportDayXlsx(d, ids)
          nav.toast(`Downloaded day-${ymd(d)}.xlsx`)
        } else {
          printDay(d, ids)
          nav.toast('Print dialog opened: choose “Save as PDF”')
        }
      } else if (format === 'xlsx') {
        const r = exportPlannerXlsx(ids, { includeDone, weeks })
        nav.toast(`Downloaded planner with ${r.tasks} tasks`)
      } else {
        printPlanner(ids, { includeDone })
        nav.toast('Print dialog opened: choose “Save as PDF”')
      }
    } catch (e) {
      nav.toast(`Export failed: ${errorText(e)}`)
    }
  }

  return (
    <div className="xsteps">
      <Card title="1 · What do you want to export?">
        <div className="xtiles">
          <button className={`xtile ${what === 'day' ? 'is-on' : ''}`} onClick={() => setWhat('day')}>
            <span className="xtile__icon">📅</span>
            <b>One day</b>
            <small>Time-by-time schedule, due tasks and today's routine</small>
          </button>
          <button className={`xtile ${what === 'planner' ? 'is-on' : ''}`} onClick={() => setWhat('planner')}>
            <span className="xtile__icon">🗂</span>
            <b>Full planner</b>
            <small>Every task by project and workstream, schedule, time slots, routines</small>
          </button>
        </div>
        {what === 'day' ? (
          <div className="xopts">
            <label>
              Day
              <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
            </label>
            <button className="btn btn--sm" onClick={() => setDate(todayStr())}>
              Today
            </button>
            <button className="btn btn--sm" onClick={() => setDate(ymd(new Date(parseYmd(date).getTime() + 86400000)))}>
              Next day →
            </button>
          </div>
        ) : (
          <div className="xopts">
            <label className="row">
              <input type="checkbox" checked={includeDone} onChange={(e) => setIncludeDone(e.target.checked)} /> Include done tasks
            </label>
            {format === 'xlsx' && (
              <label>
                Schedule for
                <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
                  <option value={1}>this week</option>
                  <option value={2}>2 weeks</option>
                  <option value={4}>4 weeks</option>
                  <option value={8}>8 weeks</option>
                </select>
              </label>
            )}
          </div>
        )}
      </Card>

      <Card title="2 · Which projects?">
        <ProjectPicker selected={selected} setSelected={setSelected} />
      </Card>

      <Card title="3 · Format">
        <div className="xtiles">
          <button className={`xtile ${format === 'xlsx' ? 'is-on' : ''}`} onClick={() => setFormat('xlsx')}>
            <span className="xtile__icon">📊</span>
            <b>Excel (.xlsx)</b>
            <small>{what === 'planner' ? 'Edit it, then bring changes back with Import updates' : 'Opens in Excel, Numbers or Google Sheets'}</small>
          </button>
          <button className={`xtile ${format === 'pdf' ? 'is-on' : ''}`} onClick={() => setFormat('pdf')}>
            <span className="xtile__icon">📄</span>
            <b>PDF</b>
            <small>A clean printable page: choose “Save as PDF” in the print dialog</small>
          </button>
        </div>
        <div className="xgo">
          <button className="btn btn--primary btn--lg" disabled={!ids.length} onClick={run}>
            {format === 'xlsx' ? '⬇ Download Excel' : '🖨 Make PDF'}
          </button>
          {!ids.length && <span className="warn-text small">Pick at least one project.</span>}
        </div>
      </Card>
    </div>
  )
}

function ImportPane() {
  const nav = useNav()
  const fileRef = useRef<HTMLInputElement>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [drag, setDrag] = useState(false)
  const [done, setDone] = useState<{ created: number; updated: number } | null>(null)

  const load = async (f: File | undefined) => {
    if (!f) return
    setBusy(true)
    setError(null)
    setDone(null)
    setConfirming(false)
    try {
      const r = await analyzeWorkbook(f)
      setResult(r)
      // Pre-tick everything except updates that clash with newer edits in the planner.
      setPicked(new Set(r.changes.filter((c) => !(c.kind === 'update' && c.stale)).map((c) => c.key)))
    } catch (e) {
      setResult(null)
      setError(errorText(e))
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const chosen = result?.changes.filter((c) => picked.has(c.key)) ?? []
  const creates = result?.changes.filter((c) => c.kind === 'create') ?? []
  const updates = result?.changes.filter((c) => c.kind === 'update') ?? []
  const stale = updates.filter((c) => c.kind === 'update' && c.stale)
  const newProjects = [...new Set(chosen.flatMap((c) => (c.kind === 'create' && c.newProject ? [c.projectName] : [])))]

  const merge = () => {
    const r = applyImport(chosen)
    setDone(r)
    setResult(null)
    setConfirming(false)
    nav.toast(`Merged: ${r.updated} updated, ${r.created} added. Undo is available.`)
  }

  const togg = (key: string) => {
    const n = new Set(picked)
    n.has(key) ? n.delete(key) : n.add(key)
    setPicked(n)
  }

  return (
    <div className="xsteps">
      <Card title="1 · Choose the edited workbook">
        <div
          className={`xdrop ${drag ? 'is-drag' : ''}`}
          onDragOver={(e) => {
            e.preventDefault()
            setDrag(true)
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDrag(false)
            void load(e.dataTransfer.files[0])
          }}
          onClick={() => fileRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileRef.current?.click()}
        >
          <span className="xdrop__icon">{busy ? '⏳' : '📥'}</span>
          <b>{busy ? 'Reading…' : 'Drop your .xlsx here, or click to choose'}</b>
          <small>Use a workbook from “Full planner → Excel”. Nothing changes until you confirm.</small>
          <input ref={fileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => void load(e.target.files?.[0])} />
        </div>
        {error && <p className="warn-text">{error}</p>}
        {done && (
          <div className="xdone">
            <span className="xdone__tick">✓</span>
            <div>
              <b>
                Merged {done.updated} update{done.updated === 1 ? '' : 's'} and {done.created} new task{done.created === 1 ? '' : 's'}.
              </b>
              <div className="small dim">Changed your mind? Use Undo on the message at the bottom, or Ctrl/Cmd+Z.</div>
            </div>
          </div>
        )}
      </Card>

      {result && (
        <Card
          title={`2 · Review changes from ${result.fileName}`}
          actions={
            result.changes.length > 0 && (
              <div className="row">
                <button className="btn btn--sm" onClick={() => setPicked(new Set(result.changes.map((c) => c.key)))}>
                  Select all
                </button>
                <button className="btn btn--sm btn--ghost" onClick={() => setPicked(new Set())}>
                  None
                </button>
              </div>
            )
          }
        >
          <div className="xsum">
            <div className="xsum__stat is-upd">
              <b>{updates.length}</b>changed
            </div>
            <div className="xsum__stat is-new">
              <b>{creates.length}</b>new
            </div>
            <div className="xsum__stat">
              <b>{result.unchanged}</b>unchanged
            </div>
            <div className={`xsum__stat ${result.skipped.length ? 'is-skip' : ''}`}>
              <b>{result.skipped.length}</b>skipped
            </div>
          </div>
          {result.exportedAt && (
            <p className="settings__hint">
              Exported {new Date(result.exportedAt).toLocaleString()}.
              {stale.length > 0 &&
                ` ${stale.length} of these task${stale.length === 1 ? ' was' : 's were'} also edited in the planner since then; ${stale.length === 1 ? 'it is' : 'they are'} left unticked so you can choose which version wins.`}
            </p>
          )}
          {result.changes.length === 0 && <p className="settings__hint">Nothing to merge: the file matches your planner.</p>}
          <div className="xchanges">
            {result.changes.map((c) => (
              <ChangeRow key={c.key} c={c} on={picked.has(c.key)} toggle={() => togg(c.key)} />
            ))}
          </div>
          {result.skipped.length > 0 && (
            <details className="xskipped">
              <summary>{result.skipped.length} row{result.skipped.length === 1 ? '' : 's'} skipped</summary>
              <ul>
                {result.skipped.map((s) => (
                  <li key={s.row}>
                    Row {s.row}: {s.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {result.changes.length > 0 && !confirming && (
            <div className="xgo">
              <button className="btn btn--primary btn--lg" disabled={!chosen.length} onClick={() => setConfirming(true)}>
                Review &amp; merge {chosen.length} change{chosen.length === 1 ? '' : 's'}
              </button>
              <button className="btn btn--lg" onClick={() => setResult(null)}>
                Cancel
              </button>
            </div>
          )}
          {confirming && (
            <div className="xconfirm" role="alertdialog" aria-label="Confirm merge">
              <div className="xconfirm__icon">⚠️</div>
              <div className="xconfirm__body">
                <b>
                  Merge {chosen.length} change{chosen.length === 1 ? '' : 's'} into your planner?
                </b>
                <ul>
                  <li>
                    {chosen.filter((c) => c.kind === 'update').length} task{chosen.filter((c) => c.kind === 'update').length === 1 ? '' : 's'} updated
                  </li>
                  <li>
                    {chosen.filter((c) => c.kind === 'create').length} new task{chosen.filter((c) => c.kind === 'create').length === 1 ? '' : 's'} added
                  </li>
                  {newProjects.length > 0 && <li>New project{newProjects.length === 1 ? '' : 's'}: {newProjects.join(', ')}</li>}
                  {chosen.some((c) => c.kind === 'update' && c.stale) && <li className="warn-text">Some ticked rows overwrite edits made in the planner after export.</li>}
                </ul>
                <div className="small dim">It is one step you can undo. Nothing is deleted.</div>
              </div>
              <div className="xconfirm__btns">
                <button className="btn btn--primary btn--lg" onClick={merge}>
                  Yes, merge
                </button>
                <button className="btn btn--lg" onClick={() => setConfirming(false)}>
                  Back
                </button>
              </div>
            </div>
          )}
        </Card>
      )}
    </div>
  )
}

function ChangeRow({ c, on, toggle }: { c: ImportChange; on: boolean; toggle: () => void }) {
  return (
    <label className={`xchange ${on ? 'is-on' : ''} ${c.kind === 'create' ? 'is-new' : ''} ${c.kind === 'update' && c.stale ? 'is-stale' : ''}`}>
      <input type="checkbox" checked={on} onChange={toggle} />
      <div className="xchange__main">
        <div className="xchange__title">
          <span className={`xbadge ${c.kind === 'create' ? 'xbadge--new' : 'xbadge--upd'}`}>{c.kind === 'create' ? 'New' : 'Changed'}</span>
          <b>{c.title}</b>
          <span className="small dim">
            {' '}
            · {c.projectName} › {c.workstreamName} · row {c.row}
          </span>
          {c.kind === 'create' && c.newProject && <span className="xbadge xbadge--warn">creates project</span>}
          {c.kind === 'create' && !c.newProject && c.newWorkstream && <span className="xbadge xbadge--warn">creates workstream</span>}
          {c.kind === 'update' && c.stale && <span className="xbadge xbadge--warn">also edited in planner</span>}
        </div>
        {c.fields.length > 0 && (
          <div className="xdiffs">
            {c.fields.map((f) => (
              <span key={f.field} className="xdiff">
                <span className="xdiff__label">{f.label}</span>
                {c.kind === 'update' && <span className="xdiff__from">{f.from || '—'}</span>}
                {c.kind === 'update' && <span className="xdiff__arrow">→</span>}
                <span className="xdiff__to">{f.to || '—'}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </label>
  )
}
