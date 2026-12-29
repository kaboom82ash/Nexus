import { store } from './store'
import { localFileFromRef, readLocalBytes, writeLocalBytes } from './files'
import { writeXlsx, type CellValue } from './xlsx'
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

/** The template's bytes: a file on this computer or in a project folder. */
async function templateBytes(t: TaskOutput): Promise<Uint8Array> {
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
