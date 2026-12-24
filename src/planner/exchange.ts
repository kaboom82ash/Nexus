import { isDone } from './routines'
/**
 * Export the planner (or one day of it) as Excel or a printable PDF page, and
 * read an edited workbook back as a list of proposed changes that the user
 * reviews before anything is merged.
 */
import { store } from './store'
import { createTask, logActivity, ensureProject, ensureWorkstream, findProjectByName, findWorkstream, sortedProjects, workstreamsOf } from './actions'
import { DOW_SHORT, addDays, formatHours, formatTime, parseHumanDate, periodKey, startOfDay, startOfWeek, timeToMinutes, ymd } from './dates'
import { sessionIntervals } from './scheduler'
import { cachedWeekEvents } from './scheduleOps'
import { downloadBytes, excelSerialToYmd, readXlsx, writeXlsx, XLSX_MIME, type CellValue, type SheetSpec } from './xlsx'
import type { Priority, Task, TaskStatus } from './types'

// ---------------------------------------------------------------------------
// Shared lookups

const STATUS_LABEL: Record<TaskStatus, string> = { todo: 'To do', doing: 'Doing', waiting: 'Waiting', done: 'Done' }
const PRIORITY_LABEL: Record<Priority, string> = { high: 'High', med: 'Normal', low: 'Low' }

function projectName(id: string | null | undefined) {
  return (id && store.get('projects', id)?.name) || ''
}
function wsName(id: string | null | undefined) {
  return (id && store.get('workstreams', id)?.name) || ''
}
function sessionName(s: { projectId: string | null; workstreamId?: string | null; label: string }) {
  if (!s.projectId) return s.label || 'Personal time'
  return [projectName(s.projectId), wsName(s.workstreamId)].filter(Boolean).join(' › ')
}
const fmtClock = (ms: number) => formatTime(new Date(ms))
const hoursBetween = (a: number, b: number) => Math.round(((b - a) / 3600000) * 100) / 100

/** Tasks of the chosen projects in board order: project, workstream column, position. */
function orderedTasks(projectIds: Set<string>, includeDone: boolean): Task[] {
  const out: Task[] = []
  for (const pr of sortedProjects()) {
    if (!projectIds.has(pr.id)) continue
    for (const w of workstreamsOf(pr.id)) {
      out.push(
        ...store
          .list('tasks')
          .filter((t) => t.workstreamId === w.id && (includeDone || t.status !== 'done'))
          .sort((a, b) => a.sortOrder - b.sortOrder),
      )
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Day agenda (used by both Excel and PDF)

export interface AgendaRow {
  start: number
  end: number
  kind: 'Meeting' | 'Work block' | 'Time slot' | 'Personal'
  project: string
  workstream: string
  title: string
  hours: number
  done?: boolean
  color?: string
}

export function dayAgenda(date: Date, projectIds: Set<string>): AgendaRow[] {
  const d0 = startOfDay(date).getTime()
  const d1 = addDays(startOfDay(date), 1).getTime()
  const rows: AgendaRow[] = []
  for (const e of cachedWeekEvents(startOfWeek(date))) {
    if (e.allDay) continue
    const s = new Date(e.start).getTime()
    const en = new Date(e.end).getTime()
    if (en <= d0 || s >= d1) continue
    rows.push({ start: s, end: en, kind: 'Meeting', project: '', workstream: '', title: e.title, hours: hoursBetween(s, en) })
  }
  for (const b of store.list('blocks')) {
    const s = new Date(b.start).getTime()
    if (s < d0 || s >= d1) continue
    const t = store.get('tasks', b.taskId)
    if (!t || !projectIds.has(t.projectId)) continue
    const en = new Date(b.end).getTime()
    rows.push({
      start: s,
      end: en,
      kind: 'Work block',
      project: projectName(t.projectId),
      workstream: wsName(t.workstreamId),
      title: t.title,
      hours: hoursBetween(s, en),
      done: t.status === 'done',
      color: store.get('projects', t.projectId)?.color,
    })
  }
  for (const x of sessionIntervals(store.list('routineSessions'), startOfDay(date), 1)) {
    const s = x.session
    if (s.projectId && !projectIds.has(s.projectId)) continue
    rows.push({
      start: x.start,
      end: x.end,
      kind: s.projectId ? 'Time slot' : 'Personal',
      project: projectName(s.projectId),
      workstream: wsName(s.workstreamId),
      title: s.projectId ? `${sessionName(s)} time` : s.label || 'Personal time',
      hours: hoursBetween(x.start, x.end),
      color: s.projectId ? store.get('projects', s.projectId)?.color : undefined,
    })
  }
  const kindOrder = { 'Time slot': 0, Personal: 0, Meeting: 1, 'Work block': 2 }
  return rows.sort((a, b) => a.start - b.start || kindOrder[a.kind] - kindOrder[b.kind])
}

function dueOn(date: Date, projectIds: Set<string>) {
  const key = ymd(date)
  return store
    .list('tasks')
    .filter((t) => t.status !== 'done' && projectIds.has(t.projectId) && t.dueDate && t.dueDate <= key)
    .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''))
}

function dailyRoutines(date: Date, projectIds: Set<string>) {
  const period = periodKey('daily', date)
  const ticked = new Set(store.list('routineChecks').filter((c) => c.period === period && isDone(c)).map((c) => c.itemId))
  return store
    .list('routineItems')
    .filter((i) => i.cadence === 'daily' && (!i.projectId || projectIds.has(i.projectId)))
    .sort((a, b) => (a.projectId ? 1 : 0) - (b.projectId ? 1 : 0) || a.sortOrder - b.sortOrder)
    .map((i) => ({ title: i.title, project: projectName(i.projectId), done: ticked.has(i.id) }))
}

// ---------------------------------------------------------------------------
// Excel export

const TASK_COLUMNS = [
  { header: 'Project', width: 20 },
  { header: 'Workstream', width: 22 },
  { header: 'Task', width: 48 },
  { header: 'Status', width: 10 },
  { header: 'Priority', width: 10 },
  { header: 'Estimate (h)', width: 12 },
  { header: 'Due', width: 12 },
  { header: 'Follow-up', width: 12 },
  { header: 'This week', width: 10 },
  { header: 'Notes', width: 40 },
  { header: 'ID (leave as is)', width: 38 },
]

function readMe(title: string, lines: string[]): SheetSpec {
  return {
    name: 'Read me',
    plain: true,
    columns: [{ header: '', width: 110 }],
    rows: [[title], [`Exported at: ${new Date().toISOString()}`], [''], ...lines.map((l) => [l])],
  }
}

export function exportPlannerXlsx(projectIds: string[], opts: { includeDone: boolean; weeks: number }) {
  const ids = new Set(projectIds)
  const tasks = orderedTasks(ids, opts.includeDone)
  const taskRows: CellValue[][] = tasks.map((t) => [
    projectName(t.projectId),
    wsName(t.workstreamId),
    t.title,
    STATUS_LABEL[t.status],
    PRIORITY_LABEL[t.priority],
    t.estimateHours,
    t.dueDate ?? '',
    t.followUpDate ?? '',
    t.thisWeek ? 'Yes' : '',
    t.notes,
    t.id,
  ])

  const from = startOfWeek(new Date())
  const to = addDays(from, 7 * opts.weeks)
  const schedRows: CellValue[][] = store
    .list('blocks')
    .filter((b) => new Date(b.start) >= from && new Date(b.start) < to)
    .map((b) => ({ b, t: store.get('tasks', b.taskId) }))
    .filter((x) => x.t && ids.has(x.t.projectId))
    .sort((a, b) => a.b.start.localeCompare(b.b.start))
    .map(({ b, t }) => {
      const s = new Date(b.start)
      const e = new Date(b.end)
      return [ymd(s), DOW_SHORT[s.getDay()], formatTime(s), formatTime(e), hoursBetween(s.getTime(), e.getTime()), projectName(t!.projectId), wsName(t!.workstreamId), t!.title, t!.status === 'done' ? 'Yes' : '']
    })

  const slotRows: CellValue[][] = store
    .list('routineSessions')
    .filter((s) => !s.projectId || ids.has(s.projectId))
    .sort((a, b) => sessionName(a).localeCompare(sessionName(b)))
    .map((s) => {
      const startM = timeToMinutes(s.startTime)
      const end = `${String(Math.floor((startM + s.minutes) / 60) % 24).padStart(2, '0')}:${String((startM + s.minutes) % 60).padStart(2, '0')}`
      return [
        s.projectId ? projectName(s.projectId) : 'Personal',
        s.projectId ? wsName(s.workstreamId) || 'Whole project' : s.label,
        [...s.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DOW_SHORT[d]).join(' '),
        s.startTime,
        end,
        Math.round(((s.minutes * s.weekdays.length) / 60) * 100) / 100,
      ]
    })

  const routineRows: CellValue[][] = store
    .list('routineItems')
    .filter((i) => !i.projectId || ids.has(i.projectId))
    .sort((a, b) => projectName(a.projectId).localeCompare(projectName(b.projectId)) || a.cadence.localeCompare(b.cadence) || a.sortOrder - b.sortOrder)
    .map((i) => {
      const done = store.list('routineChecks').some((c) => c.itemId === i.id && c.period === periodKey(i.cadence) && isDone(c))
      return [i.projectId ? projectName(i.projectId) : 'Personal', i.cadence[0].toUpperCase() + i.cadence.slice(1), i.title, done ? 'Yes' : '']
    })

  const projectRows: CellValue[][] = sortedProjects()
    .filter((p) => ids.has(p.id))
    .map((p) => {
      const all = store.list('tasks').filter((t) => t.projectId === p.id)
      const open = all.filter((t) => t.status !== 'done')
      return [p.name, p.status, workstreamsOf(p.id).length, open.length, all.length - open.length, Math.round(open.reduce((s, t) => s + t.estimateHours, 0) * 10) / 10, p.weeklyHours, p.goal]
    })

  const bytes = writeXlsx([
    readMe('Nexus Planner export', [
      'Edit the Tasks sheet, save as .xlsx, then use Planner → Export & import → Import updates.',
      'You will see every change before anything is merged, and can untick the ones you do not want.',
      '',
      'What you can change on the Tasks sheet:',
      '• Task, Status (To do / Doing / Waiting / Done), Priority (High / Normal / Low), Estimate (h), Due, Follow-up, This week (Yes/blank), Notes.',
      '• Project or Workstream: moves the task. A new name creates that project or workstream.',
      '• Add a task: add a row with a Project and a Task and leave the ID blank.',
      '• Leave the ID column as it is: it is how rows are matched back to tasks.',
      '• Deleting a row does not delete the task (mark it Done instead).',
      '',
      'Dates: 2026-12-18, 12/18/2026, “friday” and Excel dates all work.',
      'The other sheets (Schedule, Time slots, Routines, Projects) are for reference and are not imported.',
    ]),
    { name: 'Tasks', columns: TASK_COLUMNS, rows: taskRows },
    {
      name: 'Schedule',
      columns: [
        { header: 'Date', width: 12 },
        { header: 'Day', width: 6 },
        { header: 'Start', width: 9 },
        { header: 'End', width: 9 },
        { header: 'Hours', width: 7 },
        { header: 'Project', width: 20 },
        { header: 'Workstream', width: 22 },
        { header: 'Task', width: 48 },
        { header: 'Done', width: 6 },
      ],
      rows: schedRows,
    },
    {
      name: 'Time slots',
      columns: [
        { header: 'Project', width: 20 },
        { header: 'Workstream', width: 24 },
        { header: 'Days', width: 22 },
        { header: 'From', width: 8 },
        { header: 'To', width: 8 },
        { header: 'Hours / week', width: 12 },
      ],
      rows: slotRows,
    },
    {
      name: 'Routines',
      columns: [
        { header: 'Project', width: 20 },
        { header: 'Cadence', width: 10 },
        { header: 'Routine', width: 50 },
        { header: 'Done this period', width: 16 },
      ],
      rows: routineRows,
    },
    {
      name: 'Projects',
      columns: [
        { header: 'Project', width: 22 },
        { header: 'Status', width: 9 },
        { header: 'Workstreams', width: 12 },
        { header: 'Open tasks', width: 11 },
        { header: 'Done tasks', width: 11 },
        { header: 'Open hours', width: 11 },
        { header: 'Budget h/wk', width: 11 },
        { header: 'Goal', width: 50 },
      ],
      rows: projectRows,
    },
  ])
  downloadBytes(bytes, `planner-${ymd(new Date())}.xlsx`, XLSX_MIME)
  return { tasks: taskRows.length }
}

export function exportDayXlsx(date: Date, projectIds: string[]) {
  const ids = new Set(projectIds)
  const agenda = dayAgenda(date, ids)
  const due = dueOn(date, ids)
  const routines = dailyRoutines(date, ids)
  const rows: CellValue[][] = []
  const sections: number[] = []
  sections.push(rows.length)
  rows.push(['Schedule'])
  for (const r of agenda) rows.push([fmtClock(r.start), fmtClock(r.end), r.kind, r.project, r.workstream, r.title, r.hours, r.done ? 'Yes' : ''])
  if (agenda.length === 0) rows.push(['', '', '', '', '', 'Nothing scheduled. Use “Plan my week” on the calendar.'])
  if (due.length) {
    rows.push([])
    sections.push(rows.length)
    rows.push(['Due or overdue'])
    for (const t of due) rows.push(['', '', t.dueDate === ymd(date) ? 'Due today' : `Overdue (${t.dueDate})`, projectName(t.projectId), wsName(t.workstreamId), t.title, t.estimateHours, ''])
  }
  if (routines.length) {
    rows.push([])
    sections.push(rows.length)
    rows.push(['Daily routine'])
    for (const r of routines) rows.push(['', '', 'Routine', r.project || 'Personal', '', r.title, '', r.done ? 'Yes' : ''])
  }
  const label = date.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
  const bytes = writeXlsx([
    {
      name: ymd(date),
      columns: [
        { header: 'Start', width: 9 },
        { header: 'End', width: 9 },
        { header: 'Type', width: 18 },
        { header: 'Project', width: 20 },
        { header: 'Workstream', width: 22 },
        { header: 'What', width: 50 },
        { header: 'Hours', width: 7 },
        { header: 'Done', width: 6 },
      ],
      rows,
      sectionRows: sections,
    },
    readMe(`Day plan · ${label}`, [
      `Booked work: ${formatHours(agenda.filter((r) => r.kind === 'Work block').reduce((s, r) => s + r.hours, 0))}`,
      'To send changes back, export the full planner instead: only its Tasks sheet can be imported.',
    ]),
  ])
  downloadBytes(bytes, `day-${ymd(date)}.xlsx`, XLSX_MIME)
}

// ---------------------------------------------------------------------------
// PDF: a print-ready page in a hidden frame; the browser's print dialog saves it as PDF.

const h = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const PRINT_CSS = `
@page { size: A4; margin: 14mm 12mm; }
* { box-sizing: border-box; }
body { font: 11px/1.45 -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #141726; margin: 0; }
h1 { font-size: 22px; margin: 0 0 2px; }
h2 { font-size: 15px; margin: 18px 0 6px; padding: 6px 10px; border-radius: 8px; color: #fff; background: linear-gradient(135deg,#6a46ff,#0ea5c6); }
h3 { font-size: 12px; margin: 10px 0 4px; color: #4a5170; text-transform: uppercase; letter-spacing: .04em; }
.sub { color: #7d84a0; margin-bottom: 12px; }
table { width: 100%; border-collapse: collapse; margin-bottom: 6px; }
th { text-align: left; font-size: 10px; color: #7d84a0; font-weight: 600; border-bottom: 1.5px solid #d9dcea; padding: 4px 6px; }
td { border-bottom: 1px solid #eceef7; padding: 5px 6px; vertical-align: top; }
tr { break-inside: avoid; }
.time { white-space: nowrap; font-weight: 600; width: 92px; }
.kind { white-space: nowrap; color: #4a5170; width: 80px; }
.box { display: inline-block; width: 11px; height: 11px; border: 1.5px solid #8a90aa; border-radius: 3px; margin-right: 6px; vertical-align: -2px; }
.box.on { background: #2dd4bf; border-color: #2dd4bf; }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; }
.pill { display: inline-block; padding: 0 6px; border-radius: 999px; background: #eceef7; color: #4a5170; font-size: 10px; margin-left: 4px; }
.late { background: #ffe1e7; color: #c0264a; }
.high { background: #fff0d6; color: #9a5b00; }
.stats { display: flex; gap: 10px; margin: 6px 0 8px; }
.stat { border: 1px solid #e3e5f0; border-radius: 8px; padding: 6px 10px; }
.stat b { font-size: 15px; display: block; }
.section { break-inside: avoid-page; }
.muted { color: #9aa0b8; }
`

function printHtml(title: string, body: string) {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  document.body.appendChild(frame)
  const doc = frame.contentDocument!
  doc.open()
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${h(title)}</title><style>${PRINT_CSS}</style></head><body>${body}</body></html>`)
  doc.close()
  const go = () => {
    frame.contentWindow!.focus()
    frame.contentWindow!.print()
    setTimeout(() => frame.remove(), 60000)
  }
  // Let fonts/layout settle first.
  setTimeout(go, 250)
}

export function dayHtml(date: Date, projectIds: string[]): string {
  const ids = new Set(projectIds)
  const agenda = dayAgenda(date, ids)
  const due = dueOn(date, ids)
  const routines = dailyRoutines(date, ids)
  const label = date.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
  const work = agenda.filter((r) => r.kind === 'Work block').reduce((s, r) => s + r.hours, 0)
  const meet = agenda.filter((r) => r.kind === 'Meeting').reduce((s, r) => s + r.hours, 0)
  const today = ymd(date)
  return `<h1>${h(label)}</h1><div class="sub">Day plan · printed ${h(new Date().toLocaleString())}</div>
<div class="stats"><div class="stat"><b>${h(formatHours(work))}</b>work booked</div><div class="stat"><b>${h(formatHours(meet))}</b>meetings</div><div class="stat"><b>${due.length}</b>due or overdue</div></div>
<h2>Schedule</h2>
${
  agenda.length
    ? `<table><tr><th>Time</th><th>Type</th><th>What</th><th>Project</th></tr>${agenda
        .map(
          (r) =>
            `<tr><td class="time">${h(fmtClock(r.start))}–${h(fmtClock(r.end))}</td><td class="kind">${h(r.kind)}</td><td>${r.kind === 'Work block' ? `<span class="box ${r.done ? 'on' : ''}"></span>` : ''}${h(r.title)}</td><td>${r.color ? `<span class="dot" style="background:${h(r.color)}"></span>` : ''}${h([r.project, r.workstream].filter(Boolean).join(' › '))}</td></tr>`,
        )
        .join('')}</table>`
    : '<p class="muted">Nothing scheduled. Use “Plan my week” on the calendar.</p>'
}
${
  due.length
    ? `<h2>Due or overdue</h2><table>${due
        .map(
          (t) =>
            `<tr><td><span class="box"></span>${h(t.title)}${t.dueDate! < today ? `<span class="pill late">overdue ${h(t.dueDate!)}</span>` : '<span class="pill">today</span>'}${t.priority === 'high' ? '<span class="pill high">high</span>' : ''}</td><td>${h([projectName(t.projectId), wsName(t.workstreamId)].join(' › '))}</td><td class="time">${h(formatHours(t.estimateHours))}</td></tr>`,
        )
        .join('')}</table>`
    : ''
}
${routines.length ? `<h2>Daily routine</h2><table>${routines.map((r) => `<tr><td><span class="box ${r.done ? 'on' : ''}"></span>${h(r.title)}</td><td>${h(r.project || 'Personal')}</td></tr>`).join('')}</table>` : ''}
<h2>Notes</h2><div style="height:120px;border:1px dashed #d9dcea;border-radius:8px"></div>`
}

export function plannerHtml(projectIds: string[], opts: { includeDone: boolean }): string {
  const ids = new Set(projectIds)
  const today = ymd(new Date())
  const weekStart = startOfWeek(new Date())
  const parts: string[] = [
    `<h1>Planner</h1><div class="sub">${projectIds.length} project${projectIds.length === 1 ? '' : 's'} · printed ${h(new Date().toLocaleString())}</div>`,
  ]
  for (const pr of sortedProjects()) {
    if (!ids.has(pr.id)) continue
    const all = store.list('tasks').filter((t) => t.projectId === pr.id)
    const open = all.filter((t) => t.status !== 'done')
    const slots = store.list('routineSessions').filter((s) => s.projectId === pr.id)
    const routines = store.list('routineItems').filter((i) => i.projectId === pr.id)
    const weekBlocks = store
      .list('blocks')
      .filter((b) => new Date(b.start) >= weekStart && new Date(b.start) < addDays(weekStart, 7))
      .map((b) => ({ b, t: store.get('tasks', b.taskId) }))
      .filter((x) => x.t?.projectId === pr.id)
      .sort((a, b) => a.b.start.localeCompare(b.b.start))
    parts.push(`<div class="section"><h2 style="background:${h(pr.color)}">${h(pr.icon)} ${h(pr.name)}</h2>`)
    if (pr.goal) parts.push(`<div class="sub">${h(pr.goal)}</div>`)
    parts.push(
      `<div class="stats"><div class="stat"><b>${open.length}</b>open</div><div class="stat"><b>${all.length - open.length}</b>done</div><div class="stat"><b>${h(formatHours(open.reduce((s, t) => s + t.estimateHours, 0)))}</b>left</div><div class="stat"><b>${weekBlocks.length}</b>blocks this week</div></div>`,
    )
    if (slots.length) {
      parts.push(
        `<h3>Time slots</h3><table>${slots
          .map((s) => `<tr><td>${h(sessionName(s))}</td><td>${h(s.weekdays.map((d) => DOW_SHORT[d]).join(' '))}</td><td class="time">${h(s.startTime)} · ${h(formatHours(s.minutes / 60))}</td></tr>`)
          .join('')}</table>`,
      )
    }
    for (const w of workstreamsOf(pr.id)) {
      const ts = all
        .filter((t) => t.workstreamId === w.id && (opts.includeDone || t.status !== 'done'))
        .sort((a, b) => a.sortOrder - b.sortOrder)
      if (!ts.length) continue
      parts.push(
        `<h3>${h(w.name)}</h3><table>${ts
          .map(
            (t) =>
              `<tr><td><span class="box ${t.status === 'done' ? 'on' : ''}"></span>${h(t.title)}${t.priority === 'high' ? '<span class="pill high">high</span>' : ''}${t.thisWeek ? '<span class="pill">this week</span>' : ''}</td><td class="kind">${t.dueDate ? `<span class="pill ${t.dueDate < today && t.status !== 'done' ? 'late' : ''}">${h(t.dueDate)}</span>` : ''}</td><td class="time">${h(formatHours(t.estimateHours))}</td></tr>`,
          )
          .join('')}</table>`,
      )
    }
    if (weekBlocks.length) {
      parts.push(
        `<h3>This week's plan</h3><table>${weekBlocks
          .map(({ b, t }) => {
            const s = new Date(b.start)
            return `<tr><td class="time">${h(DOW_SHORT[s.getDay()])} ${h(formatTime(s))}–${h(formatTime(new Date(b.end)))}</td><td>${h(t!.title)}</td><td>${h(wsName(t!.workstreamId))}</td></tr>`
          })
          .join('')}</table>`,
      )
    }
    if (routines.length) {
      parts.push(`<h3>Routines</h3><table>${routines.map((r) => `<tr><td><span class="box"></span>${h(r.title)}</td><td class="kind">${h(r.cadence)}</td></tr>`).join('')}</table>`)
    }
    parts.push('</div>')
  }
  return parts.join('\n')
}

export function printDay(date: Date, projectIds: string[]) {
  printHtml(`Day plan ${ymd(date)}`, dayHtml(date, projectIds))
}
export function printPlanner(projectIds: string[], opts: { includeDone: boolean }) {
  printHtml(`Planner ${ymd(new Date())}`, plannerHtml(projectIds, opts))
}

// ---------------------------------------------------------------------------
// Import: read an edited workbook and work out what would change.

export interface FieldChange {
  field: string
  label: string
  from: string
  to: string
}

export type ImportChange =
  | {
      kind: 'update'
      key: string
      row: number
      taskId: string
      title: string
      projectName: string
      workstreamName: string
      fields: FieldChange[]
      patch: Partial<Task>
      move?: { project: string; workstream: string }
      /** Changed in the planner after the file was exported. */
      stale: boolean
    }
  | {
      kind: 'create'
      key: string
      row: number
      title: string
      projectName: string
      workstreamName: string
      newProject: boolean
      newWorkstream: boolean
      values: Partial<Task>
      fields: FieldChange[]
    }

export interface ImportResult {
  fileName: string
  exportedAt: string | null
  changes: ImportChange[]
  unchanged: number
  skipped: { row: number; reason: string }[]
}

const norm = (s: unknown) => String(s ?? '').trim()
const lower = (s: unknown) => norm(s).toLowerCase()

function parseStatus(v: unknown): TaskStatus | null {
  const s = lower(v).replace(/[^a-z]/g, '')
  if (!s) return null
  if (['todo', 'open', 'notstarted', 'new'].includes(s)) return 'todo'
  if (['doing', 'inprogress', 'started', 'active', 'wip'].includes(s)) return 'doing'
  if (['waiting', 'blocked', 'onhold', 'waitingon'].includes(s)) return 'waiting'
  if (['done', 'complete', 'completed', 'finished', 'closed', 'yes', 'x'].includes(s) || norm(v) === '✓') return 'done'
  return null
}
function parsePriority(v: unknown): Priority | null {
  const s = lower(v)
  if (!s) return null
  if (['high', 'h', 'urgent', '1', '!high', 'p1'].includes(s)) return 'high'
  if (['normal', 'med', 'medium', 'm', '2', 'p2'].includes(s)) return 'med'
  if (['low', 'l', '3', 'p3'].includes(s)) return 'low'
  return null
}
function parseEstimate(v: unknown): number | null {
  if (typeof v === 'number') return v >= 0 && v < 1000 ? Math.round(v * 100) / 100 : null
  const s = lower(v)
  if (!s) return null
  const m = /^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)?$/.exec(s)
  if (!m) return null
  const n = Number(m[1])
  return m[2] && m[2].startsWith('m') ? Math.round((n / 60) * 100) / 100 : n
}
/** undefined = unreadable; null = cleared. */
function parseDate(v: unknown): string | null | undefined {
  if (v === null || v === undefined || norm(v) === '') return null
  if (typeof v === 'number') return excelSerialToYmd(v) ?? undefined
  const s = norm(v)
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s)
  if (us) {
    const y = us[3].length === 2 ? 2000 + Number(us[3]) : Number(us[3])
    return ymd(new Date(y, Number(us[1]) - 1, Number(us[2])))
  }
  return parseHumanDate(s) ?? undefined
}
function parseBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v
  return ['yes', 'y', 'true', '1', 'x', '✓', 'week'].includes(lower(v))
}

const HEADER_ALIASES: Record<string, string[]> = {
  project: ['project'],
  workstream: ['workstream', 'work stream', 'section', 'list'],
  title: ['task', 'title', 'name'],
  status: ['status'],
  priority: ['priority'],
  estimate: ['estimate (h)', 'estimate', 'hours', 'est'],
  due: ['due', 'due date'],
  followUp: ['follow-up', 'follow up', 'followup'],
  thisWeek: ['this week'],
  notes: ['notes', 'note'],
  id: ['id (leave as is)', 'id'],
}

export async function analyzeWorkbook(file: File): Promise<ImportResult> {
  if (file.size > 15 * 1024 * 1024) throw new Error('That file is over 15 MB, too large to import.')
  const sheets = readXlsx(new Uint8Array(await file.arrayBuffer()))
  const readme = sheets.find((s) => s.name.toLowerCase() === 'read me')
  let exportedAt: string | null = null
  for (const r of readme?.rows ?? []) {
    const m = /^Exported at:\s*(\S+)/.exec(norm(r?.[0]))
    if (m && !Number.isNaN(Date.parse(m[1]))) exportedAt = m[1]
  }
  const sheet = sheets.find((s) => s.name.toLowerCase() === 'tasks') ?? sheets.find((s) => (s.rows[0] ?? []).some((c) => lower(c) === 'task'))
  if (!sheet) throw new Error('No “Tasks” sheet found. Import a workbook made with “Export full planner → Excel”.')
  const header = (sheet.rows[0] ?? []).map(lower)
  const col: Record<string, number> = {}
  for (const [key, names] of Object.entries(HEADER_ALIASES)) {
    const i = header.findIndex((hd) => names.includes(hd))
    if (i >= 0) col[key] = i
  }
  if (col.title === undefined) throw new Error('The Tasks sheet needs a “Task” column.')
  const has = (k: string) => col[k] !== undefined

  const changes: ImportChange[] = []
  const skipped: ImportResult['skipped'] = []
  let unchanged = 0
  const seen = new Set<string>()
  const exportMs = exportedAt ? Date.parse(exportedAt) : null

  sheet.rows.slice(1).forEach((r, i) => {
    const rowNo = i + 2
    if (!r || r.every((c) => norm(c) === '')) return
    const get = (k: string) => (has(k) ? r[col[k]] : undefined)
    const title = norm(get('title'))
    const id = norm(get('id'))
    const errors: string[] = []

    const status = has('status') ? parseStatus(get('status')) : null
    if (has('status') && norm(get('status')) && !status) errors.push(`status “${norm(get('status'))}”`)
    const priority = has('priority') ? parsePriority(get('priority')) : null
    if (has('priority') && norm(get('priority')) && !priority) errors.push(`priority “${norm(get('priority'))}”`)
    const estimate = has('estimate') ? parseEstimate(get('estimate')) : null
    if (has('estimate') && norm(get('estimate')) && estimate === null) errors.push(`estimate “${norm(get('estimate'))}”`)
    const due = has('due') ? parseDate(get('due')) : undefined
    if (has('due') && due === undefined) errors.push(`due date “${norm(get('due'))}”`)
    const fup = has('followUp') ? parseDate(get('followUp')) : undefined
    if (has('followUp') && fup === undefined) errors.push(`follow-up date “${norm(get('followUp'))}”`)

    const prName0 = norm(get('project'))
    // A row without an ID that matches a task by title in the same project is that
    // task (so importing the same file twice doesn't add it twice).
    const byTitle =
      !id && title && prName0
        ? store.list('tasks').find((t) => t.title.trim().toLowerCase() === title.toLowerCase() && projectName(t.projectId).toLowerCase() === prName0.toLowerCase())
        : undefined
    const task = id ? store.get('tasks', id) : byTitle
    if (id && !task) {
      skipped.push({ row: rowNo, reason: `${title || 'Row'}: its ID doesn't match a task here (deleted, or from another planner).` })
      return
    }
    if (id && seen.has(id)) {
      skipped.push({ row: rowNo, reason: `${title || 'Row'}: the same ID appears twice; only the first row is used.` })
      return
    }
    if (id) seen.add(id)
    if (byTitle) {
      if (seen.has(byTitle.id)) return
      seen.add(byTitle.id)
    }
    if (errors.length) {
      skipped.push({ row: rowNo, reason: `${title || 'Row'}: couldn't read ${errors.join(', ')}.` })
      return
    }

    const prName = norm(get('project'))
    const wName = norm(get('workstream'))

    if (!task) {
      if (!title) return
      if (!prName) {
        skipped.push({ row: rowNo, reason: `${title}: new rows need a Project.` })
        return
      }
      const pr = findProjectByName(prName)
      const ws = pr && wName ? findWorkstream(pr.id, wName) : undefined
      const values: Partial<Task> = { title }
      const fields: FieldChange[] = []
      if (status) (values.status = status), fields.push({ field: 'status', label: 'Status', from: '', to: STATUS_LABEL[status] })
      if (priority) (values.priority = priority), fields.push({ field: 'priority', label: 'Priority', from: '', to: PRIORITY_LABEL[priority] })
      if (estimate !== null) (values.estimateHours = estimate), fields.push({ field: 'estimateHours', label: 'Estimate', from: '', to: formatHours(estimate) })
      if (due) (values.dueDate = due), fields.push({ field: 'dueDate', label: 'Due', from: '', to: due })
      if (fup) (values.followUpDate = fup), fields.push({ field: 'followUpDate', label: 'Follow-up', from: '', to: fup })
      if (has('thisWeek') && parseBool(get('thisWeek'))) (values.thisWeek = true), fields.push({ field: 'thisWeek', label: 'This week', from: '', to: 'Yes' })
      if (norm(get('notes'))) (values.notes = norm(get('notes'))), fields.push({ field: 'notes', label: 'Notes', from: '', to: norm(get('notes')) })
      changes.push({
        kind: 'create',
        key: `c${rowNo}`,
        row: rowNo,
        title,
        projectName: pr?.name ?? prName,
        workstreamName: ws?.name ?? (wName || 'General'),
        newProject: !pr,
        newWorkstream: !!wName && !ws,
        values,
        fields,
      })
      return
    }

    // Existing task: compare field by field. A column that isn't in the sheet is left alone.
    const fields: FieldChange[] = []
    const patch: Partial<Task> = {}
    const cmp = <K extends keyof Task>(field: K, label: string, next: Task[K], show: (v: Task[K]) => string) => {
      if (JSON.stringify(task[field] ?? null) === JSON.stringify(next ?? null)) return
      patch[field] = next
      fields.push({ field: field as string, label, from: show(task[field]), to: show(next) })
    }
    if (title) cmp('title', 'Task', title, (v) => String(v))
    if (status) cmp('status', 'Status', status, (v) => STATUS_LABEL[v as TaskStatus])
    if (priority) cmp('priority', 'Priority', priority, (v) => PRIORITY_LABEL[v as Priority])
    if (estimate !== null) cmp('estimateHours', 'Estimate', estimate, (v) => formatHours(Number(v)))
    if (has('due')) cmp('dueDate', 'Due', due ?? null, (v) => (v as string) || '—')
    if (has('followUp')) cmp('followUpDate', 'Follow-up', fup ?? null, (v) => (v as string) || '—')
    if (has('thisWeek')) cmp('thisWeek', 'This week', parseBool(get('thisWeek')), (v) => (v ? 'Yes' : 'No'))
    if (has('notes')) cmp('notes', 'Notes', norm(get('notes')), (v) => (v as string) || '—')

    let move: { project: string; workstream: string } | undefined
    const curPr = projectName(task.projectId)
    const curWs = wsName(task.workstreamId)
    const prChanged = prName && prName.toLowerCase() !== curPr.toLowerCase()
    const wsChanged = wName && wName.toLowerCase() !== curWs.toLowerCase()
    if (prChanged || wsChanged) {
      move = { project: prChanged ? prName : curPr, workstream: wName || (prChanged ? 'General' : curWs) }
      fields.push({ field: 'move', label: 'Moved to', from: `${curPr} › ${curWs}`, to: `${move.project} › ${move.workstream}` })
    }

    if (!fields.length) {
      unchanged++
      return
    }
    changes.push({
      kind: 'update',
      key: `u${task.id}`,
      row: rowNo,
      taskId: task.id,
      title: task.title,
      projectName: curPr,
      workstreamName: curWs,
      fields,
      patch,
      move,
      stale: exportMs !== null && Date.parse(task.updatedAt) > exportMs + 1000,
    })
  })

  return { fileName: file.name, exportedAt, changes, unchanged, skipped }
}

/** Apply the chosen changes as one undoable step. */
export function applyImport(changes: ImportChange[]): { created: number; updated: number } {
  let created = 0
  let updated = 0
  store.transact(`Merged ${changes.length} change${changes.length === 1 ? '' : 's'} from a spreadsheet`, () => {
    for (const c of changes) {
      if (c.kind === 'create') {
        const pr = ensureProject(c.projectName)
        const ws = ensureWorkstream(pr.id, c.workstreamName)
        createTask({
          title: c.title,
          projectId: pr.id,
          workstreamId: ws.id,
          estimateHours: c.values.estimateHours,
          priority: c.values.priority,
          dueDate: c.values.dueDate,
          followUpDate: c.values.followUpDate,
          thisWeek: c.values.thisWeek,
          notes: c.values.notes,
          status: c.values.status,
          completedAt: c.values.status === 'done' ? new Date().toISOString() : null,
        })
        created++
        continue
      }
      const task = store.get('tasks', c.taskId)
      if (!task) continue
      const patch: Partial<Task> = { ...c.patch }
      if (patch.status && patch.status !== task.status) {
        patch.completedAt = patch.status === 'done' ? new Date().toISOString() : null
        if (patch.status === 'done') {
          const nowIso = new Date().toISOString()
          for (const b of store.list('blocks')) if (b.taskId === task.id && b.start > nowIso) store.remove('blocks', b.id)
        }
      }
      if (c.move) {
        const pr = ensureProject(c.move.project)
        const ws = ensureWorkstream(pr.id, c.move.workstream)
        patch.projectId = pr.id
        patch.workstreamId = ws.id
      }
      store.patch('tasks', task.id, patch)
      logActivity(patch.projectId ?? task.projectId, task.id, `Updated from spreadsheet: ${c.fields.map((f) => f.label.toLowerCase()).join(', ')}`)
      updated++
    }
  })
  return { created, updated }
}

