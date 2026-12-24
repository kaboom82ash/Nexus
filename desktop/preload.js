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
})
