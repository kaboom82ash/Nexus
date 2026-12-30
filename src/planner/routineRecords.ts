import { store } from './store'
import { localFileFromRef, overwriteLocalBytes, readLocalBytes, writeLocalBytes } from './files'
import { patchXlsx, readXlsx, writeXlsx, type CellEdit, type CellValue, type ReadSheet } from './xlsx'
import { checkFor, periodKeyLabel, setOccurrence } from './routines'
import type { FileSource, RoutineItem, TaskOutput } from './types'

/** Project folders records can be written to (folders on this computer). */
export function writableFolders(projectId: string | null | undefined): FileSource[] {
  if (!projectId) return []
  return store.list('fileSources').filter((s) => s.projectId === projectId && s.kind === 'local' && !s.ref.startsWith('path:'))
}

const folderName = (s: string) => s.replace(/[\\/:*?"<>|]/g, '-').trim() || 'Routine'

/** Where a routine's records go: its chosen folder, else "Routines/<title>" in the project's first local folder. */
export function recordFolderOf(item: RoutineItem): { src: FileSource; path: string } | null {
  const chosen = item.recordFolder ? store.get('fileSources', item.recordFolder.sourceId) : undefined
  if (chosen) return { src: chosen, path: item.recordFolder!.path }
  const src = writableFolders(item.projectId)[0]
  return src ? { src, path: `Routines/${folderName(item.title)}` } : null
}

const extOf = (name: string) => (name.match(/\.[a-z0-9]+$/i)?.[0] ?? '.xlsx').toLowerCase()

/** A file's bytes: a file on this computer or in a project folder. */
export async function templateBytes(t: TaskOutput): Promise<Uint8Array> {
  if (t.ref?.startsWith('f:')) return new Uint8Array(await (await localFileFromRef(t.ref, true)).arrayBuffer())
  const src = t.sourceId ? store.get('fileSources', t.sourceId) : undefined
  if (src?.kind === 'local' && t.ref) return readLocalBytes(src, t.ref)
  throw new Error('The template must be a file on this computer or in one of the project’s local folders (Drive and OneDrive files can’t be copied).')
}

/** A starter workbook when no template is attached: the worksheet if there is one, else a simple log sheet. */
function starterWorkbook(item: RoutineItem, period: string): Uint8Array {
  const ws = item.worksheet
  if (ws) {
    const entries = checkFor(item.id, period)?.entries ?? {}
    const sectionRows: number[] = []
    const rows: CellValue[][] = []
    ws.rows.forEach((r) => {
      if (r.kind === 'section') sectionRows.push(rows.length)
      rows.push([r.label, ...ws.columns.map((c) => (r.kind === 'section' ? null : ((c.role === 'entry' ? entries[r.id]?.[c.id] : r.values[c.id]) ?? null)))])
    })
    return writeXlsx([{ name: periodKeyLabel(period).slice(0, 31), columns: [{ header: 'Item', width: 32 }, ...ws.columns.map((c) => ({ header: c.name, width: c.type === 'text' ? 24 : 14 }))], rows, sectionRows }])
  }
  return writeXlsx([
    {
      name: periodKeyLabel(period).slice(0, 31),
      columns: [{ header: 'Field', width: 22 }, { header: 'Value', width: 60 }],
      rows: [
        ['Routine', item.title],
        ['Period', periodKeyLabel(period)],
        ['Started', new Date().toLocaleString()],
        ['Done', ''],
        ['Hours', ''],
        ['Notes', ''],
      ],
    },
  ])
}

/**
 * Make this instance's record: copy the template (or a starter workbook) into
 * the routine's folder as "<title> <period>.xlsx" and link it to the instance.
 * Only the file's reference is kept in the planner.
 */
export async function createRecord(item: RoutineItem, period: string): Promise<TaskOutput> {
  const where = recordFolderOf(item)
  if (!where) throw new Error('Connect a folder on this computer to the project first (project page → “+ Connect folder”), then records are saved there.')
  const bytes = item.templateFile ? await templateBytes(item.templateFile) : starterWorkbook(item, period)
  const ext = item.templateFile?.name ? extOf(item.templateFile.name) : '.xlsx'
  const path = await writeLocalBytes(where.src, where.path, `${item.title} ${periodKeyLabel(period)}${ext}`, bytes)
  const rec: TaskOutput = { name: path.split('/').pop()!, source: 'local', sourceId: where.src.id, ref: path, attachedAt: new Date().toISOString() }
  setOccurrence(item, period, { recordFile: rec, ...(checkFor(item.id, period) ? {} : { status: 'doing' }) }, `Made the record for ${item.title}`)
  return rec
}

/** The workbook a fill works on: this instance's record, else the template, else the starter sheet. */
export async function recordWorkbook(item: RoutineItem, period: string): Promise<{ sheets: ReadSheet[]; from: 'record' | 'template' | 'starter' }> {
  const rec = checkFor(item.id, period)?.recordFile
  const src = rec?.sourceId ? store.get('fileSources', rec.sourceId) : undefined
  if (rec?.ref && src) return { sheets: readXlsx(await readLocalBytes(src, rec.ref)), from: 'record' }
  if (item.templateFile) return { sheets: readXlsx(await templateBytes(item.templateFile)), from: 'template' }
  return { sheets: readXlsx(starterWorkbook(item, period)), from: 'starter' }
}

/** Write values into this instance's record (made first if needed), keeping the template's layout. */
export async function writeRecordCells(item: RoutineItem, period: string, edits: CellEdit[]) {
  let rec = checkFor(item.id, period)?.recordFile
  if (!rec) rec = await createRecord(item, period)
  const src = rec.sourceId ? store.get('fileSources', rec.sourceId) : undefined
  if (!src || !rec.ref) throw new Error('This record is not in a project folder.')
  const out = patchXlsx(await readLocalBytes(src, rec.ref), edits)
  if (out.written.length) await overwriteLocalBytes(src, rec.ref, out.bytes)
  return { ...out, rec }
}

/** The routine's saved websites. */
export const routineSites = (routineId: string) => store.list('bookmarks').filter((b) => b.routineId === routineId)

/**
 * A task for a browser agent (such as Claude in Chrome) that works in your own
 * browser, where you're already signed in. The planner never sees or stores a password.
 */
export function browserAgentTask(item: RoutineItem, period: string): string {
  const sites = routineSites(item.id)
  const lines = sites.map((b, i) => `${i + 1}. ${b.title || b.url}: ${b.url}${b.notes ? ` (${b.notes.replace(/\n+/g, ' ')})` : ''}`)
  return [
    `Collect the figures for my routine "${item.title}" for ${periodKeyLabel(period)}.`,
    '',
    'Sites (I am signed in already, or will sign in myself when you ask; do not type, save or share any password):',
    ...lines,
    '',
    `What I need: ${item.fillPrompt || 'every figure my record asks for (balances, totals, amounts due, dates).'}`,
    '',
    'Only read: do not pay, transfer, submit forms, change settings or download anything I did not ask for.',
    'Reply with one line per figure, as "label: value (site, date shown)", and list anything you could not find.',
  ].join('\n')
}

/** A routine whose each occurrence produces a document: a template, a document output or a worksheet. */
export function isDocRoutine(task: { output?: { url?: string | null; ref?: string | null; name?: string | null } | null }, r: { templateFile?: unknown; outputKind?: string | null; worksheet?: unknown } | undefined): boolean {
  if (!r) return false
  return !!r.templateFile || r.outputKind === 'document' || r.outputKind === 'worksheet' || !!r.worksheet || !!(task.output && (task.output.url || task.output.ref || task.output.name))
}
