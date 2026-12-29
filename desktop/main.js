// Nexus desktop shell (Electron): a native window + a real system-tray icon.
// By default it loads the hosted dashboard; override with NEXUS_URL to point at
// a local dev server (e.g. NEXUS_URL=http://localhost:5173/Nexus/).
const { app, BrowserWindow, Tray, Menu, nativeImage, shell, ipcMain, dialog } = require('electron')
const path = require('path')
const fs = require('fs')

const APP_URL = process.env.NEXUS_URL || 'https://kaboom82ash.github.io/Nexus/'

let win = null
let tray = null
let quitting = false

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 480,
    minHeight: 480,
    backgroundColor: '#0b0d12',
    title: 'Nexus',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  })

  win.loadURL(APP_URL)

  // Article / email links open in the real browser; let Google's OAuth popup
  // open inside the app so the sign-in flow can complete.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://accounts.google.com')) return { action: 'allow' }
    // Microsoft sign-in popup for OneDrive.
    if (url.startsWith('https://login.microsoftonline.com') || url.startsWith('https://login.live.com')) {
      return { action: 'allow' }
    }
    shell.openExternal(url)
    return { action: 'deny' }
  })

  // Closing the window hides to the tray instead of quitting.
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      win.hide()
    }
  })
}

// ---- Project folders ---------------------------------------------------------
// Folders the user picked in the native dialog. Only paths inside these can be
// listed or opened, so a web page can never browse the rest of the disk.
const allowFile = () => path.join(app.getPath('userData'), 'allowed-folders.json')
function loadAllowed() {
  try {
    return JSON.parse(fs.readFileSync(allowFile(), 'utf8')).filter((x) => typeof x === 'string')
  } catch {
    return []
  }
}
function saveAllowed(list) {
  fs.mkdirSync(path.dirname(allowFile()), { recursive: true })
  fs.writeFileSync(allowFile(), JSON.stringify(list, null, 2))
}
function isAllowed(p) {
  let real
  try {
    real = fs.realpathSync(path.resolve(p))
  } catch {
    return false
  }
  return loadAllowed().some((root) => {
    let r
    try {
      r = fs.realpathSync(root)
    } catch {
      return false
    }
    return real === r || real.startsWith(r.endsWith(path.sep) ? r : r + path.sep)
  })
}

ipcMain.handle('nexus:pick-folder', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Choose this project\'s folder',
    properties: ['openDirectory'],
  })
  if (res.canceled || !res.filePaths[0]) return null
  const chosen = fs.realpathSync(res.filePaths[0])
  const list = loadAllowed()
  if (!list.includes(chosen)) saveAllowed([...list, chosen])
  return chosen
})

ipcMain.handle('nexus:list-folder', async (_e, p) => {
  if (!isAllowed(p)) throw new Error('Folder not allowed — choose it again in the project settings.')
  const dir = fs.realpathSync(path.resolve(p))
  const names = await fs.promises.readdir(dir)
  const out = []
  for (const name of names) {
    if (name.startsWith('.')) continue
    try {
      const full = path.join(dir, name)
      const st = await fs.promises.stat(full)
      out.push({ name, path: full, isDir: st.isDirectory(), size: st.size, mtime: st.mtimeMs })
    } catch {
      /* unreadable entry: skip */
    }
  }
  return out
})

ipcMain.handle('nexus:read-text', async (_e, p, maxBytes) => {
  if (!isAllowed(p)) throw new Error('Not allowed — choose the folder again in the project settings.')
  const full = fs.realpathSync(path.resolve(p))
  const st = await fs.promises.stat(full)
  if (!st.isFile()) throw new Error('Not a file.')
  const cap = Math.min(Number(maxBytes) || 200000, 1000000)
  if (st.size > cap) throw new Error(`${path.basename(full)} is too large to read.`)
  return fs.promises.readFile(full, 'utf8')
})

// Writes a new file directly inside an allowed folder; never overwrites.
ipcMain.handle('nexus:write-text', async (_e, dir, name, text) => {
  if (!isAllowed(dir)) throw new Error('Not allowed — choose the folder again in the project settings.')
  const root = fs.realpathSync(path.resolve(dir))
  const base = path.basename(String(name)).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^\.+/, '') || 'note.md'
  const ext = path.extname(base)
  const stem = base.slice(0, base.length - ext.length)
  let target = path.join(root, base)
  for (let i = 2; fs.existsSync(target) && i < 100; i++) target = path.join(root, `${stem} (${i})${ext}`)
  await fs.promises.writeFile(target, String(text), { encoding: 'utf8', flag: 'wx' })
  return path.basename(target)
})

ipcMain.handle('nexus:open-path', async (_e, p) => {
  if (!isAllowed(p)) return 'Not allowed — choose the folder again in the project settings.'
  return shell.openPath(path.resolve(p)) // '' on success, else an error message
})

ipcMain.handle('nexus:show-in-folder', async (_e, p) => {
  if (isAllowed(p)) shell.showItemInFolder(path.resolve(p))
})

// ---- Login helper (websites saved on routines) --------------------------------
require('./sites').register(() => win)

function toggleWindow() {
  if (!win) return createWindow()
  if (win.isVisible()) win.hide()
  else {
    win.show()
    win.focus()
  }
}

function createTray() {
  const img = nativeImage.createFromPath(path.join(__dirname, 'tray.png'))
  tray = new Tray(img)
  tray.setToolTip('Nexus Dashboard')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Show Nexus', click: () => { if (win) { win.show(); win.focus() } else createWindow() } },
      { label: 'Reload', click: () => win && win.reload() },
      { type: 'separator' },
      { label: 'Quit', click: () => { quitting = true; app.quit() } },
    ]),
  )
  tray.on('click', toggleWindow)
}

// Single-instance: focus the existing window instead of opening a second one.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win) { win.show(); win.focus() }
  })
  app.whenReady().then(() => {
    createWindow()
    createTray()
  })
  // Keep running in the tray after the window is closed.
  app.on('window-all-closed', () => {})
  app.on('before-quit', () => { quitting = true })
  app.on('activate', () => { if (win) win.show(); else createWindow() })
}
