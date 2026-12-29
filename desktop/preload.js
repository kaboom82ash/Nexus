// Narrow bridge from the Nexus page to this computer's project folders.
// The page can only list or open folders the user chose in a native
// "Choose folder" dialog (the allowlist lives in the main process).
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('nexusDesktop', {
  pickFolder: () => ipcRenderer.invoke('nexus:pick-folder'),
  listFolder: (p) => ipcRenderer.invoke('nexus:list-folder', String(p)),
  openPath: (p) => ipcRenderer.invoke('nexus:open-path', String(p)),
  showInFolder: (p) => ipcRenderer.invoke('nexus:show-in-folder', String(p)),
  readText: (p, maxBytes) => ipcRenderer.invoke('nexus:read-text', String(p), Number(maxBytes)),
  writeText: (dir, name, text) => ipcRenderer.invoke('nexus:write-text', String(dir), String(name), String(text)),
  // Login helper: the page can ask about, save (in the app's own window), forget
  // and use a site's login, but never sees a password.
  siteLoginStatus: (siteUrl) => ipcRenderer.invoke('nexus:site-login-status', String(siteUrl)),
  siteLoginSave: (siteUrl) => ipcRenderer.invoke('nexus:site-login-save', String(siteUrl)),
  siteLoginForget: (siteUrl) => ipcRenderer.invoke('nexus:site-login-forget', String(siteUrl)),
  siteRead: (url, siteUrl) => ipcRenderer.invoke('nexus:site-read', String(url), String(siteUrl)),
})
