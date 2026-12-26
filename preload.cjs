const { contextBridge, ipcRenderer } = require('electron')
const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args)
contextBridge.exposeInMainWorld('api', {
  config: invoke('config'),
  session: invoke('session'),
  signIn: invoke('signIn'),
  signOut: invoke('signOut'),
  saveFavorites: invoke('saveFavorites'),
  tray: (items) => ipcRenderer.send('tray', items),
  onToggle: (fn) => ipcRenderer.on('toggle', (_event, id) => fn(id)),
})
