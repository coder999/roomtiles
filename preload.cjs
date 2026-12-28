const { contextBridge, ipcRenderer } = require('electron')
const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args)
contextBridge.exposeInMainWorld('api', {
  config: invoke('config'),
  session: invoke('session'),
  signIn: invoke('signIn'),
  signOut: invoke('signOut'),
  saveFavorites: invoke('saveFavorites'),
  savePopups: invoke('savePopups'),
  saveRooms: invoke('saveRooms'),
  resetRooms: invoke('resetRooms'),
  restoreRooms: invoke('restoreRooms'),
  settings: invoke('settings'),
  set: invoke('set'),
  update: invoke('update'),
  onSettings: (fn) => ipcRenderer.on('settings', (_event, s) => fn(s)),
  onOpenSettings: (fn) => ipcRenderer.on('openSettings', () => fn()),
  tray: (items) => ipcRenderer.send('tray', items),
  popup: (p) => ipcRenderer.send('popup', p),
  openCamera: () => ipcRenderer.send('openCamera'),
  onOpenCamera: (fn) => ipcRenderer.on('openCamera', (_event, id) => fn(id)),
  onTestPopup: (fn) => ipcRenderer.on('testPopup', () => fn()),
  onToggle: (fn) => ipcRenderer.on('toggle', (_event, id) => fn(id)),
})
