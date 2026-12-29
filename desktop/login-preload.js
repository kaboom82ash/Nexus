// Bridge for this app's own login form only (not the planner page).
const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('nexusLogin', {
  submit: (username, password) => ipcRenderer.send('nexus:login-form', { username: String(username), password: String(password) }),
  cancel: () => ipcRenderer.send('nexus:login-form', null),
})
