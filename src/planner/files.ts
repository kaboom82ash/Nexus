import {
  PublicClientApplication,
  InteractionRequiredAuthError,
  type AccountInfo,
} from '@azure/msal-browser'
import { driveListFolder, googleMock, type DriveFile } from './google'
import { accountOf } from './mailAccounts'
import type { FileSource } from './types'

/**
 * Project file sources: a folder on this computer, a OneDrive folder and a
 * Google Drive folder, merged into one list. Only references are stored —
 * file contents never leave the computer or go to Supabase.
 */

export interface FileEntry {
  key: string
  source: FileSource['kind']
  sourceId: string
  name: string
  /** local: relative path; cloud: item id */
  ref: string
  mimeType: string
  size: number | null
  modified: string | null
  url: string | null
  isFolder: boolean
}

// ---- Desktop (Electron) bridge ------------------------------------------------
interface DesktopEntry {
  name: string
  path: string
  isDir: boolean
  size: number
  mtime: number
}
interface DesktopBridge {
  pickFolder: () => Promise<string | null>
  listFolder: (p: string) => Promise<DesktopEntry[]>
  openPath: (p: string) => Promise<string>
  showInFolder: (p: string) => Promise<void>
  /** Newer desktop builds only. */
  readText?: (p: string, maxBytes: number) => Promise<string>
  writeText?: (dir: string, name: string, text: string) => Promise<string>
  /** Login helper (newer desktop builds): never returns a password. */
  siteLoginStatus?: (siteUrl: string) => Promise<{ saved: boolean; canSave: boolean; site?: string }>
  siteLoginSave?: (siteUrl: string) => Promise<boolean>
  siteLoginForget?: (siteUrl: string) => Promise<boolean>
  siteRead?: (url: string, siteUrl: string) => Promise<SitePage>
}

export interface SitePage {
  title: string
  url: string
  text: string
  links: { text: string; href: string }[]
}

/** The desktop app's login helper, when the planner runs inside a desktop build that has it. */
export function loginHelper(): Required<Pick<DesktopBridge, 'siteLoginStatus' | 'siteLoginSave' | 'siteLoginForget' | 'siteRead'>> | null {
  const d = typeof window !== 'undefined' ? window.nexusDesktop : undefined
  return d?.siteRead && d.siteLoginStatus && d.siteLoginSave && d.siteLoginForget ? (d as Required<DesktopBridge>) : null
}
declare global {
  interface Window {
    nexusDesktop?: DesktopBridge
    showDirectoryPicker?: (opts?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>
    showOpenFilePicker?: (opts?: { multiple?: boolean }) => Promise<FileSystemFileHandle[]>
  }
}

export const desktop = (): DesktopBridge | null =>
  typeof window !== 'undefined' && window.nexusDesktop ? window.nexusDesktop : null

export const canPickLocalFolder = () => !!desktop() || typeof window.showDirectoryPicker === 'function'

// ---- Browser folder handles, kept in IndexedDB -----------------------------------
const DB = 'nexus-planner'
const STORE = 'folderHandles'

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function idbPut(key: string, value: unknown) {
  const db = await idb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(value, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}
async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key)
    req.onsuccess = () => resolve(req.result as T | undefined)
    req.onerror = () => reject(req.error)
  })
}

/** Ask the user for a folder. Returns { ref, label } to save on the source. */
export async function pickLocalFolder(mode: 'read' | 'readwrite' = 'read'): Promise<{ ref: string; label: string } | null> {
  const d = desktop()
  if (d) {
    const p = await d.pickFolder()
    if (!p) return null
    return { ref: `path:${p}`, label: p.split(/[\\/]/).filter(Boolean).pop() ?? p }
  }
  if (!window.showDirectoryPicker) {
    throw new Error('This browser cannot open local folders. Use Chrome or Edge, or the Nexus desktop app.')
  }
  const handle = await window.showDirectoryPicker({ mode })
  const key = `h:${crypto.randomUUID()}`
  await idbPut(key, handle)
  return { ref: key, label: handle.name }
}

type PermHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>
  requestPermission?: (o: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>
  values?: () => AsyncIterable<FileSystemHandle>
}

// ---- Single files on this computer ----------------------------------------------
export const canPickLocalFile = () => typeof window !== 'undefined' && typeof window.showOpenFilePicker === 'function'

/** Ask for one file and keep its handle on this device. The ref ("f:…") is what gets saved. */
export async function pickLocalFile(): Promise<{ ref: string; name: string; mime: string; size: number } | null> {
  if (!window.showOpenFilePicker) throw new Error('This browser cannot link files on this computer. Use Chrome or Edge.')
  const [handle] = await window.showOpenFilePicker({ multiple: false })
  if (!handle) return null
  const file = await handle.getFile()
  const ref = `f:${crypto.randomUUID()}`
  await idbPut(ref, handle)
  return { ref, name: file.name, mime: file.type, size: file.size }
}

/** The file behind a saved "f:…" ref (asks for access again when needed and interactive). */
export async function localFileFromRef(ref: string, interactive: boolean): Promise<File> {
  const h = (await getHandle(ref, interactive)) as unknown as FileSystemFileHandle
  return h.getFile()
}

/** Open a linked file from this computer in a new tab (or download it when popups are blocked). */
export async function openLocalFileRef(ref: string) {
  const file = await localFileFromRef(ref, true)
  const url = URL.createObjectURL(file)
  const win = window.open(url, '_blank')
  if (!win) {
    const a = document.createElement('a')
    a.href = url
    a.download = file.name
    a.click()
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export class FolderPermissionNeeded extends Error {
  constructor() {
    super('Click “Allow access” to read this folder again.')
  }
}
export class FolderOnOtherDevice extends Error {
  constructor() {
    super('This folder was connected on another computer.')
  }
}

async function getHandle(ref: string, interactive: boolean, mode: 'read' | 'readwrite' = 'read'): Promise<PermHandle> {
  const h = (await idbGet<PermHandle>(ref)) ?? null
  if (!h) throw new FolderOnOtherDevice()
  if (h.queryPermission) {
    let state = await h.queryPermission({ mode })
    if (state !== 'granted' && interactive && h.requestPermission) state = await h.requestPermission({ mode })
    if (state !== 'granted') throw new FolderPermissionNeeded()
  }
  return h
}

async function listLocal(src: FileSource, interactive: boolean, sub = ''): Promise<FileEntry[]> {
  if (src.ref.startsWith('path:')) {
    const d = desktop()
    if (!d) throw new Error('This folder is on your computer — open Nexus in the desktop app to see it.')
    const root = src.ref.slice(5)
    const entries = await d.listFolder(sub ? `${root}/${sub}` : root)
    return entries.map((e) => ({
      key: `${src.id}:${e.path}`,
      source: 'local',
      sourceId: src.id,
      name: e.name,
      ref: e.path,
      mimeType: '',
      size: e.isDir ? null : e.size,
      modified: new Date(e.mtime).toISOString(),
      url: null,
      isFolder: e.isDir,
    }))
  }
  let dir: PermHandle = await getHandle(src.ref, interactive)
  for (const part of sub.split('/').filter(Boolean)) dir = (await dir.getDirectoryHandle(part)) as PermHandle
  const out: FileEntry[] = []
  for await (const h of dir.values!()) {
    if (h.kind === 'directory') {
      out.push({ key: `${src.id}:${sub}/${h.name}`, source: 'local', sourceId: src.id, name: h.name, ref: `${sub}/${h.name}`.replace(/^\//, ''), mimeType: '', size: null, modified: null, url: null, isFolder: true })
    } else {
      const f = await (h as FileSystemFileHandle).getFile()
      out.push({
        key: `${src.id}:${sub}/${h.name}`,
        source: 'local',
        sourceId: src.id,
        name: h.name,
        ref: `${sub}/${h.name}`.replace(/^\//, ''),
        mimeType: f.type,
        size: f.size,
        modified: new Date(f.lastModified).toISOString(),
        url: null,
        isFolder: false,
      })
    }
  }
  return out
}

/** Open a local file in its app (desktop) or in a new tab (browser). */
export async function openLocal(src: FileSource, entry: FileEntry) {
  if (src.ref.startsWith('path:')) {
    const err = await desktop()?.openPath(entry.ref)
    if (err) throw new Error(err)
    return
  }
  let dir: PermHandle = await getHandle(src.ref, true)
  const parts = entry.ref.split('/').filter(Boolean)
  const fileName = parts.pop()!
  for (const p of parts) dir = (await dir.getDirectoryHandle(p)) as PermHandle
  const file = await (await dir.getFileHandle(fileName)).getFile()
  const url = URL.createObjectURL(file)
  const win = window.open(url, '_blank')
  if (!win) {
    // Popup blocked: download instead.
    const a = document.createElement('a')
    a.href = url
    a.download = file.name
    a.click()
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export async function openLocalFolder(src: FileSource) {
  if (src.ref.startsWith('path:')) {
    const err = await desktop()?.openPath(src.ref.slice(5))
    if (err) throw new Error(err)
  } else {
    throw new Error('Browsers cannot open a folder window. Use the Nexus desktop app for “Open folder”.')
  }
}

/** Small preview for images / PDFs / text (local files only). */
export async function localPreviewUrl(src: FileSource, entry: FileEntry): Promise<string | null> {
  if (src.ref.startsWith('path:')) return null
  if (!/^(image\/|application\/pdf|text\/)/.test(entry.mimeType)) return null
  let dir: PermHandle = await getHandle(src.ref, false)
  const parts = entry.ref.split('/').filter(Boolean)
  const fileName = parts.pop()!
  for (const p of parts) dir = (await dir.getDirectoryHandle(p)) as PermHandle
  const file = await (await dir.getFileHandle(fileName)).getFile()
  return URL.createObjectURL(file)
}

// ---- Text files in a local folder (routine prompts) ------------------------------
const TEXT_EXT = /\.(md|markdown|txt|csv|tsv|json|ya?ml|xml|html?|log|ini|toml|rtf|tex|org)$/i
export const MAX_FILE_BYTES = 200_000

export interface TextFile {
  ref: string
  name: string
  size: number
  modified: string | null
}

/** Text-like files in the folder and its direct subfolders, newest first. */
export async function listTextFiles(src: FileSource, interactive: boolean): Promise<TextFile[]> {
  const top = await listLocal(src, interactive)
  const root = src.ref.startsWith('path:') ? src.ref.slice(5) : ''
  const out: TextFile[] = []
  const take = (e: FileEntry) => {
    if (e.isFolder || !TEXT_EXT.test(e.name)) return
    const name = root && e.ref.startsWith(root) ? e.ref.slice(root.length).replace(/^[\\/]+/, '') : e.ref
    out.push({ ref: e.ref, name, size: e.size ?? 0, modified: e.modified })
  }
  top.forEach(take)
  for (const d of top.filter((e) => e.isFolder).slice(0, 20)) {
    try {
      const sub = src.ref.startsWith('path:') ? await listDesktopDir(d.ref) : await listLocal(src, false, d.ref)
      sub.forEach(take)
    } catch {
      /* unreadable subfolder: skip */
    }
  }
  return out.sort((a, b) => (b.modified ?? '').localeCompare(a.modified ?? ''))
}

async function listDesktopDir(full: string): Promise<FileEntry[]> {
  const entries = await desktop()!.listFolder(full)
  return entries.map((e) => ({ key: e.path, source: 'local', sourceId: '', name: e.name, ref: e.path, mimeType: '', size: e.isDir ? null : e.size, modified: new Date(e.mtime).toISOString(), url: null, isFolder: e.isDir }))
}

export async function readTextFile(src: FileSource, ref: string): Promise<string> {
  if (src.ref.startsWith('path:')) {
    const d = desktop()
    if (!d?.readText) throw new Error('Update the Nexus desktop app to read files for routine prompts.')
    return d.readText(ref, MAX_FILE_BYTES)
  }
  let dir: PermHandle = await getHandle(src.ref, true)
  const parts = ref.split('/').filter(Boolean)
  const name = parts.pop()!
  for (const p of parts) dir = (await dir.getDirectoryHandle(p)) as PermHandle
  const file = await (await dir.getFileHandle(name)).getFile()
  if (file.size > MAX_FILE_BYTES) throw new Error(`${name} is larger than ${Math.round(MAX_FILE_BYTES / 1000)} KB`)
  return file.text()
}

/** Ask for write access now, while the click that started a run still counts as a user gesture. */
export async function ensureWritable(src: FileSource): Promise<void> {
  if (src.ref.startsWith('path:')) return
  await getHandle(src.ref, true, 'readwrite')
}

/** Write a new text file at the top of the folder; never overwrites. Returns the file name used. */
export async function writeTextFile(src: FileSource, fileName: string, text: string): Promise<string> {
  const safe = fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^\.+/, '').slice(0, 120) || 'note.md'
  if (src.ref.startsWith('path:')) {
    const d = desktop()
    if (!d?.writeText) throw new Error('Update the Nexus desktop app to save responses to the folder.')
    return d.writeText(src.ref.slice(5), safe, text)
  }
  const dir = await getHandle(src.ref, true, 'readwrite')
  let name = safe
  const dot = safe.lastIndexOf('.')
  for (let i = 2; i < 100; i++) {
    try {
      await dir.getFileHandle(name)
      name = dot > 0 ? `${safe.slice(0, dot)} (${i})${safe.slice(dot)}` : `${safe} (${i})`
    } catch {
      break
    }
  }
  const fh = await dir.getFileHandle(name, { create: true })
  const w = await (fh as FileSystemFileHandle & { createWritable: () => Promise<FileSystemWritableFileStream> }).createWritable()
  await w.write(text)
  await w.close()
  return name
}

// ---- OneDrive (Microsoft Graph) ------------------------------------------------
const MS_CLIENT_KEY = 'nexus.microsoft.clientId'
const MS_SCOPES = ['Files.Read']

export function getMicrosoftClientId(): string {
  const env = (import.meta.env.VITE_MICROSOFT_CLIENT_ID as string | undefined) ?? ''
  return env.trim() || (localStorage.getItem(MS_CLIENT_KEY) ?? '').trim()
}
export function setMicrosoftClientId(id: string) {
  if (id.trim()) localStorage.setItem(MS_CLIENT_KEY, id.trim())
  else localStorage.removeItem(MS_CLIENT_KEY)
  msal = null
}

let msal: PublicClientApplication | null = null
let msalReady: Promise<void> | null = null
export async function getMsal(): Promise<PublicClientApplication> {
  const clientId = getMicrosoftClientId()
  if (!clientId) throw new Error('Add a Microsoft app Client ID in Planner settings to use OneDrive.')
  if (!msal) {
    msal = new PublicClientApplication({
      auth: {
        clientId,
        authority: 'https://login.microsoftonline.com/common',
        redirectUri: window.location.origin + window.location.pathname,
      },
      cache: { cacheLocation: 'localStorage' },
    })
    msalReady = msal.initialize().then(() => msal!.handleRedirectPromise().then(() => undefined))
  }
  await msalReady
  return msal
}

const OD_ACCT_KEY = 'nexus.microsoft.onedriveAccount'
/** The Microsoft account OneDrive signed in with (an Outlook inbox may be signed in too). */
function oneDriveAcct(m: PublicClientApplication): AccountInfo | null {
  const all = m.getAllAccounts()
  const id = localStorage.getItem(OD_ACCT_KEY)
  if (id) return all.find((a) => a.homeAccountId === id) ?? null
  return all.find((a) => accountOf(a.username.toLowerCase())?.provider !== 'outlook') ?? null
}

export function oneDriveMock(): boolean {
  return !getMicrosoftClientId()
}

export async function oneDriveAccount(): Promise<AccountInfo | null> {
  if (oneDriveMock()) return null
  const m = await getMsal()
  return oneDriveAcct(m)
}

async function msToken(interactive: boolean): Promise<string> {
  const m = await getMsal()
  let account = oneDriveAcct(m)
  if (!account) {
    if (!interactive) throw new Error('Sign in to OneDrive')
    const r = await m.loginPopup({ scopes: MS_SCOPES, prompt: 'select_account' })
    account = r.account!
    localStorage.setItem(OD_ACCT_KEY, account.homeAccountId)
  }
  try {
    return (await m.acquireTokenSilent({ scopes: MS_SCOPES, account })).accessToken
  } catch (e) {
    if (interactive && e instanceof InteractionRequiredAuthError) {
      return (await m.acquireTokenPopup({ scopes: MS_SCOPES, account })).accessToken
    }
    throw new Error('Sign in to OneDrive again')
  }
}

export async function oneDriveSignOut() {
  if (oneDriveMock()) return
  const m = await getMsal()
  const account = oneDriveAcct(m)
  localStorage.removeItem(OD_ACCT_KEY)
  if (account) await m.logoutPopup({ account })
}

interface GraphItem {
  id: string
  name: string
  size?: number
  lastModifiedDateTime?: string
  webUrl?: string
  folder?: unknown
  file?: { mimeType?: string }
}

export interface CloudItem {
  id: string
  name: string
  isFolder: boolean
  mimeType: string
  size: number | null
  modified: string | null
  url: string | null
}

const MOCK_ONEDRIVE: CloudItem[] = [
  { id: 'od-1', name: 'Contracts', isFolder: true, mimeType: '', size: null, modified: null, url: null },
  { id: 'od-2', name: 'Invoice 1042.pdf', isFolder: false, mimeType: 'application/pdf', size: 88000, modified: new Date(Date.now() - 4 * 86400000).toISOString(), url: 'https://onedrive.live.com/' },
  { id: 'od-3', name: 'Notes.txt', isFolder: false, mimeType: 'text/plain', size: 1200, modified: new Date(Date.now() - 86400000).toISOString(), url: 'https://onedrive.live.com/' },
]

export async function oneDriveChildren(folderId: string | null, interactive = false): Promise<CloudItem[]> {
  if (oneDriveMock()) return MOCK_ONEDRIVE
  const token = await msToken(interactive)
  const path = folderId ? `items/${encodeURIComponent(folderId)}` : 'root'
  const res = await fetch(
    `https://graph.microsoft.com/v1.0/me/drive/${path}/children?$top=200&$select=id,name,size,lastModifiedDateTime,webUrl,folder,file`,
    { headers: { Authorization: `Bearer ${token}` } },
  )
  if (!res.ok) throw new Error(`OneDrive error (${res.status})`)
  const data = (await res.json()) as { value: GraphItem[] }
  return data.value.map((i) => ({
    id: i.id,
    name: i.name,
    isFolder: !!i.folder,
    mimeType: i.file?.mimeType ?? '',
    size: i.folder ? null : i.size ?? null,
    modified: i.lastModifiedDateTime ?? null,
    url: i.webUrl ?? null,
  }))
}

// ---- merged listing ----------------------------------------------------------------
export async function listSource(src: FileSource, interactive = false, sub = ''): Promise<FileEntry[]> {
  if (src.kind === 'local') return listLocal(src, interactive, sub)
  if (src.kind === 'onedrive') {
    const items = await oneDriveChildren(sub || src.ref || null, interactive)
    return items.map((i) => ({
      key: `${src.id}:${i.id}`,
      source: 'onedrive',
      sourceId: src.id,
      name: i.name,
      ref: i.id,
      mimeType: i.mimeType,
      size: i.size,
      modified: i.modified,
      url: i.url,
      isFolder: i.isFolder,
    }))
  }
  const files: DriveFile[] = await driveListFolder(sub || src.ref, interactive)
  return files.map((f) => ({
    key: `${src.id}:${f.id}`,
    source: 'gdrive',
    sourceId: src.id,
    name: f.name,
    ref: f.id,
    mimeType: f.mimeType,
    size: f.size,
    modified: f.modifiedTime,
    url: f.url,
    isFolder: f.isFolder,
  }))
}

export function sourceIsSample(src: FileSource): boolean {
  if (src.kind === 'gdrive') return googleMock()
  if (src.kind === 'onedrive') return oneDriveMock()
  return false
}

export function fileIcon(name: string, isFolder: boolean): string {
  if (isFolder) return '📁'
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'svg'].includes(ext)) return '🖼️'
  if (ext === 'pdf') return '📕'
  if (['doc', 'docx', 'txt', 'md', 'rtf', 'pages'].includes(ext)) return '📄'
  if (['xls', 'xlsx', 'csv', 'numbers'].includes(ext)) return '📊'
  if (['ppt', 'pptx', 'key'].includes(ext)) return '📽️'
  if (['zip', 'rar', '7z'].includes(ext)) return '🗜️'
  if (['mp4', 'mov', 'avi', 'mp3', 'wav'].includes(ext)) return '🎞️'
  return '📎'
}

export function formatSize(n: number | null): string {
  if (n == null) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

// ---- Linked folders on this computer -------------------------------------------
/** What is in a linked local folder ("h:…" browser handle or "path:…" desktop path), one level. */
export async function folderRefEntries(ref: string, interactive: boolean): Promise<{ name: string; isFolder: boolean; size: number | null }[]> {
  if (ref.startsWith('path:')) {
    const d = desktop()
    if (!d) throw new Error('This folder is on your computer — open Nexus in the desktop app to see it.')
    const entries = await d.listFolder(ref.slice(5))
    return entries.map((e) => ({ name: e.name, isFolder: e.isDir, size: e.isDir ? null : e.size }))
  }
  const dir = await getHandle(ref, interactive)
  const out: { name: string; isFolder: boolean; size: number | null }[] = []
  if (!dir.values) return out
  for await (const h of dir.values()) {
    if (h.name.startsWith('.')) continue
    out.push({ name: h.name, isFolder: h.kind === 'directory', size: null })
  }
  return out.sort((a, b) => Number(b.isFolder) - Number(a.isFolder) || a.name.localeCompare(b.name))
}

/** Open a linked local folder itself (desktop app only; browsers cannot open folder windows). */
export async function openFolderRef(ref: string) {
  if (!ref.startsWith('path:')) throw new Error('Browsers cannot open a folder window. Its files are listed here instead.')
  const err = await desktop()?.openPath(ref.slice(5))
  if (err) throw new Error(err)
}

/** Open one file inside a linked local folder. */
export async function openFolderRefChild(ref: string, name: string) {
  if (ref.startsWith('path:')) {
    const err = await desktop()?.openPath(`${ref.slice(5)}/${name}`)
    if (err) throw new Error(err)
    return
  }
  const dir = await getHandle(ref, true)
  const file = await (await dir.getFileHandle(name)).getFile()
  const url = URL.createObjectURL(file)
  if (!window.open(url, '_blank')) {
    const a = document.createElement('a')
    a.href = url
    a.download = file.name
    a.click()
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

// ---- Binary files in a local project folder ----------------------------------------
async function dirAt(src: FileSource, path: string, create: boolean, interactive: boolean): Promise<PermHandle> {
  let dir = await getHandle(src.ref, interactive, create ? 'readwrite' : 'read')
  for (const part of path.split('/').filter(Boolean)) dir = (await dir.getDirectoryHandle(part, { create })) as PermHandle
  return dir
}

/** A file's bytes from a local project folder (`path` is relative to the folder). */
export async function readLocalBytes(src: FileSource, path: string, interactive = true): Promise<Uint8Array> {
  if (src.ref.startsWith('path:')) throw new Error('Open Nexus in Chrome or Edge to use files from this folder.')
  const parts = path.split('/').filter(Boolean)
  const name = parts.pop()!
  const dir = await dirAt(src, parts.join('/'), false, interactive)
  return new Uint8Array(await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer())
}

/**
 * Write a new file into `folder` (created if needed) inside a local project
 * folder; never overwrites. Returns the path of the file, relative to the folder.
 */
export async function writeLocalBytes(src: FileSource, folder: string, fileName: string, bytes: Uint8Array): Promise<string> {
  if (src.kind !== 'local') throw new Error('Records can only be saved to a folder on this computer (not Google Drive or OneDrive).')
  if (src.ref.startsWith('path:')) throw new Error('Open Nexus in Chrome or Edge to save records to this folder.')
  const clean = (x: string) => x.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^\.+/, '').trim().slice(0, 120)
  const sub = folder.split('/').map(clean).filter(Boolean).join('/')
  const dir = await dirAt(src, sub, true, true)
  const safe = clean(fileName) || 'record.xlsx'
  const dot = safe.lastIndexOf('.')
  let name = safe
  for (let i = 2; i < 100; i++) {
    try {
      await dir.getFileHandle(name)
      name = dot > 0 ? `${safe.slice(0, dot)} (${i})${safe.slice(dot)}` : `${safe} (${i})`
    } catch {
      break
    }
  }
  const fh = await dir.getFileHandle(name, { create: true })
  const w = await (fh as FileSystemFileHandle & { createWritable: () => Promise<FileSystemWritableFileStream> }).createWritable()
  await w.write(bytes as unknown as BufferSource)
  await w.close()
  return sub ? `${sub}/${name}` : name
}

/** Replace a file's contents in a local project folder (`path` is relative to the folder). */
export async function overwriteLocalBytes(src: FileSource, path: string, bytes: Uint8Array): Promise<void> {
  if (src.ref.startsWith('path:')) throw new Error('Open Nexus in Chrome or Edge to update files in this folder.')
  const parts = path.split('/').filter(Boolean)
  const name = parts.pop()!
  const dir = await dirAt(src, parts.join('/'), false, true)
  const fh = await dir.getFileHandle(name)
  const w = await (fh as FileSystemFileHandle & { createWritable: () => Promise<FileSystemWritableFileStream> }).createWritable()
  await w.write(bytes as unknown as BufferSource)
  await w.close()
}
