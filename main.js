import { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, safeStorage, screen, session, shell, Tray } from 'electron'
import updater from 'electron-updater'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { unlock } from './login.js'

const here = import.meta.dirname
if (process.env.ROOMTILES_DATA) app.setPath('userData', process.env.ROOMTILES_DATA)
if (!app.requestSingleInstanceLock()) app.exit()
app.setAppUserModelId('io.github.coder999.roomtiles') // Windows shows notifications only with the shortcut's id

let win, tray, quitting = false

// ---- config: { url, auth (encrypted refresh token), rooms?, oldRooms?, favorites?, popups?, popupsOff?, popupSeconds?, popupMuted?, updatesOff? } ----
const file = () => path.join(app.getPath('userData'), 'config.json')
let config = {}
let refreshToken = null
let locked = false // Windows could not decrypt the saved login; it stays in the file

function loadConfig() {
  let text
  try { text = fs.readFileSync(file(), 'utf8') } catch (e) { if (e.code === 'ENOENT') return; throw e }
  config = JSON.parse(text)
  ;({ token: refreshToken, locked } = unlock(safeStorage, config.auth))
  if (!refreshToken && !locked) delete config.auth
}

function saveConfig() {
  fs.mkdirSync(path.dirname(file()), { recursive: true })
  fs.writeFileSync(file() + '.tmp', JSON.stringify(config, null, 2), { mode: 0o600 })
  fs.renameSync(file() + '.tmp', file()) // a crash mid-write must not lose the layout
}

// ---- Home Assistant sign-in: its own login page, then a refresh token ----
const CLIENT = 'http://127.0.0.1/'
const REDIRECT = CLIENT + 'auth'

async function tokenRequest(url, fields) {
  const res = await fetch(new URL('/auth/token', url), {
    method: 'POST',
    body: new URLSearchParams({ client_id: CLIENT, ...fields }),
    signal: AbortSignal.timeout(15000),
  })
  if (res.status === 400 || res.status === 403) throw Object.assign(new Error('rejected'), { rejected: true })
  if (!res.ok) throw new Error(`Home Assistant answered ${res.status}`)
  return res.json()
}

function askForCode(url) {
  return new Promise((resolve, reject) => {
    const state = randomUUID()
    const login = new BrowserWindow({
      parent: win, width: 480, height: 720, title: 'Sign in to Home Assistant', autoHideMenuBar: true,
      webPreferences: { partition: 'login', sandbox: true },
    })
    const check = (event, to) => {
      if (!to.startsWith(REDIRECT + '?')) return
      event.preventDefault()
      const q = new URL(to).searchParams
      q.get('state') === state && q.get('code') ? resolve(q.get('code')) : reject(new Error('Sign-in was not completed'))
      login.destroy()
    }
    login.webContents.on('will-navigate', check)
    login.webContents.on('will-redirect', check)
    login.on('closed', () => reject(new Error('Sign-in was canceled')))
    const ask = new URL('/auth/authorize', url)
    ask.search = new URLSearchParams({ response_type: 'code', client_id: CLIENT, redirect_uri: REDIRECT, state })
    login.loadURL(ask.href).catch((e) => {
      if (login.isDestroyed()) return
      reject(new Error(`Could not open ${url}: ${e.code ?? e.message}`))
      login.destroy()
    })
  })
}

ipcMain.handle('signIn', async (_event, address) => {
  let url
  try { url = new URL(/^https?:\/\//.test(address) ? address : 'http://' + address) } catch { return { error: 'That is not a web address' } }
  try {
    const code = await askForCode(url.origin)
    const t = await tokenRequest(url.origin, { grant_type: 'authorization_code', code })
    refreshToken = t.refresh_token
    config.url = url.origin
    locked = false
    if (safeStorage.isEncryptionAvailable()) config.auth = safeStorage.encryptString(refreshToken).toString('base64')
    saveConfig()
    return {}
  } catch (e) { return { error: e.message } }
})

ipcMain.handle('signOut', async () => {
  const old = refreshToken
  refreshToken = null
  delete config.auth
  saveConfig()
  if (old) await fetch(new URL('/auth/revoke', config.url), { method: 'POST', body: new URLSearchParams({ token: old }) }).catch(() => {})
  await session.fromPartition('login').clearStorageData()
  win.webContents.reload() // the page may not navigate by itself, not even to reload
})

// A new access token for each connection. { signedOut } means: show the sign-in form. { error } means: try again later.
ipcMain.handle('session', async () => {
  if (process.env.ROOMTILES_TOKEN) return { url: process.env.ROOMTILES_URL, token: process.env.ROOMTILES_TOKEN }
  if (!config.url || !refreshToken) return { signedOut: true, url: config.url, locked }
  try {
    const t = await tokenRequest(config.url, { grant_type: 'refresh_token', refresh_token: refreshToken })
    return { url: config.url, token: t.access_token }
  } catch (e) {
    return e.rejected ? { signedOut: true, url: config.url } : { error: e.message }
  }
})

ipcMain.handle('config', () => ({ rooms: config.rooms, canRestore: !!config.oldRooms, favorites: config.favorites ?? [], popups: config.popups ?? [] }))
ipcMain.handle('saveFavorites', (_event, ids) => {
  config.favorites = ids.filter((id) => typeof id === 'string')
  saveConfig()
})

const id = (v) => typeof v === 'string' && /^\w+\.\w+$/.test(v)
const text = (v, max) => (typeof v === 'string' && v ? v.slice(0, max) : undefined) // JSON leaves undefined out
ipcMain.handle('saveRooms', (_event, list) => {
  config.rooms = list.filter((r) => text(r?.name, 60)).map((r) => ({
    name: text(r.name, 60), hidden: r.hidden === true || undefined,
    items: r.items.filter((i) => id(i?.id)).map((i) => ({ id: i.id, name: text(i.name, 80), as: text(i.as, 40), hidden: i.hidden === true || undefined })),
  }))
  saveConfig()
})
// Back to Home Assistant's areas. The layout is kept, because it can be an evening's work.
ipcMain.handle('resetRooms', () => {
  if (config.rooms) config.oldRooms = config.rooms
  delete config.rooms
  saveConfig()
  win.webContents.reload()
})
ipcMain.handle('restoreRooms', () => {
  if (!config.oldRooms) return
  config.rooms = config.oldRooms
  delete config.oldRooms
  saveConfig()
  win.webContents.reload()
})
ipcMain.handle('savePopups', (_event, list) => {
  config.popups = list.filter((p) => id(p?.when) && id(p.camera)).map(({ when, camera, title }) => ({ when, camera, title: String(title).slice(0, 80) }))
  saveConfig()
  trayMenu(trayData)
})

// ---- settings page ----
const STARTUP = ['--hidden']
const startsWithWindows = () => app.getLoginItemSettings({ args: STARTUP }).openAtLogin
const popupSeconds = () => (config.popupSeconds >= 5 ? config.popupSeconds : 45)
const settings = () => ({
  url: process.env.ROOMTILES_URL ?? config.url, version: app.getVersion(),
  startup: startsWithWindows(), autoUpdate: !config.updatesOff,
  popupsOn: !config.popupsOff, popupSeconds: popupSeconds(), popupSound: !config.popupMuted,
  update: { ...update, canCheck: app.isPackaged },
})
const SETTERS = {
  startup: (v) => app.setLoginItemSettings({ openAtLogin: v, args: STARTUP }),
  autoUpdate: (v) => { config.updatesOff = !v; if (v) checkForUpdate() },
  popupsOn: (v) => { config.popupsOff = !v },
  popupSeconds: (v) => { config.popupSeconds = v },
  popupSound: (v) => { config.popupMuted = !v },
}
function set(key, value) {
  if (!Object.hasOwn(SETTERS, key) || typeof value !== (key === 'popupSeconds' ? 'number' : 'boolean')) return
  SETTERS[key](value)
  if (key !== 'startup') saveConfig() // Windows keeps that one
  changed()
}
/** The tray menu and the settings page show the same values. */
function changed() {
  if (!tray) return
  trayMenu(trayData)
  win.webContents.send('settings', settings())
}
ipcMain.handle('settings', settings)
ipcMain.handle('set', (_event, key, value) => set(key, value))
ipcMain.handle('update', () => (update.ready ? installUpdate() : checkForUpdate()))

// ---- tray ----
const show = () => { win.show(); win.focus() }

let trayData
function trayMenu(data = {}) {
  trayData = data
  const { summary = 'Not connected', items = [] } = data
  tray.setToolTip(`Roomtiles\n${summary}`.slice(0, 127)) // Windows' limit
  tray.setContextMenu(Menu.buildFromTemplate([
    ...(update.ready ? [{ label: `Restart to update to ${update.ready}`, click: installUpdate }, { type: 'separator' }] : []),
    { label: 'Open Roomtiles', click: show },
    { label: summary, enabled: false },
    { type: 'separator' },
    ...items.map((i) => ({
      label: i.name.replaceAll('&', '&&'), type: 'checkbox', checked: i.on, enabled: i.enabled,
      click: () => win.webContents.send('toggle', i.id),
    })),
    ...(items.length ? [{ type: 'separator' }] : [{ label: 'Pin a tile to see it here', enabled: false }, { type: 'separator' }]),
    {
      label: 'Start with Windows', type: 'checkbox', checked: startsWithWindows(), click: (m) => set('startup', m.checked),
    },
    ...(config.popups?.length ? [
      { label: 'Camera pop-ups', type: 'checkbox', checked: !config.popupsOff, click: (m) => set('popupsOn', m.checked) },
      { label: 'Test the pop-up', click: () => win.webContents.send('testPopup') },
    ] : []),
    { label: 'Settings', click: () => { show(); win.webContents.send('openSettings') } },
    { label: `Version ${app.getVersion()} · ${update.status}`, enabled: app.isPackaged && !update.busy && !update.ready, click: () => checkForUpdate() },
    { label: 'Quit', click: () => app.quit() },
  ]))
}
ipcMain.on('tray', (_event, data) => trayMenu(data))

// ---- updates: downloaded from GitHub releases in the background, installed on a click or on quit ----
const update = { status: 'Check for updates', busy: false, ready: null }
const { autoUpdater } = updater
autoUpdater.logger = null
const setUpdate = (change) => { Object.assign(update, change); changed() }
const installUpdate = () => autoUpdater.quitAndInstall(true, true) // silent, then start again
autoUpdater.on('error', () => setUpdate({ busy: false, status: 'Update check failed, try again' }))
autoUpdater.on('update-not-available', () => setUpdate({ busy: false, status: 'Up to date' }))
autoUpdater.on('update-available', ({ version }) => setUpdate({ status: `Downloading ${version}…` }))
autoUpdater.on('update-downloaded', ({ version }) => {
  setUpdate({ busy: false, ready: version, status: `${version} is ready` })
  const note = new Notification({ title: `Roomtiles ${version} is ready`, body: 'Click to restart now. Otherwise it installs when you quit.' })
  note.on('click', installUpdate)
  note.show()
})
function checkForUpdate() {
  if (!app.isPackaged || update.busy || update.ready) return
  setUpdate({ busy: true, status: 'Checking…' })
  autoUpdater.checkForUpdates().then((r) => r?.downloadPromise).catch(() => {}) // reported by the error event
}

// ---- camera pop-up: a small window in the corner that never takes the keyboard ----
let popup, popupTimer
function closeLater(ms) {
  clearTimeout(popupTimer)
  popupTimer = setTimeout(() => {
    if (!popup) return
    const { x, y } = screen.getCursorScreenPoint(), b = popup.getBounds()
    x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height ? closeLater(5000) : popup.close() // not while in use
  }, ms)
}
ipcMain.on('popup', (_event, p) => {
  const test = p.title.startsWith('Test: ')
  if (config.popupsOff && !test) return
  if (p.sound && !config.popupMuted) shell.beep()
  if (popup?.camera === p.camera) return closeLater(popupSeconds() * 1000) // already showing it
  popup?.close()
  const area = screen.getPrimaryDisplay().workArea, width = 440, height = 300
  const w = popup = new BrowserWindow({
    width, height, x: area.x + area.width - width - 16, y: area.y + area.height - height - 16,
    frame: false, resizable: false, skipTaskbar: true, alwaysOnTop: true, show: false, title: p.title, backgroundColor: '#0c1424',
    webPreferences: { preload: path.join(here, 'preload.cjs'), sandbox: true, autoplayPolicy: 'no-user-gesture-required' },
  })
  w.camera = p.camera
  w.setAlwaysOnTop(true, 'screen-saver')
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (event) => event.preventDefault())
  w.once('ready-to-show', () => w.showInactive())
  w.on('closed', () => { if (popup === w) { popup = null; clearTimeout(popupTimer) } })
  w.loadFile(path.join(here, 'ui/popup.html'), { hash: encodeURIComponent(JSON.stringify(p)) })
  closeLater(popupSeconds() * 1000)
})
ipcMain.on('openCamera', () => {
  if (!popup) return
  show()
  win.webContents.send('openCamera', popup.camera)
  popup.close()
})

app.on('second-instance', () => win && show())
app.on('before-quit', () => { quitting = true })
app.on('window-all-closed', () => app.quit())

app.whenReady().then(() => {
  loadConfig()
  Menu.setApplicationMenu(null)
  win = new BrowserWindow({
    width: 1180, height: 820, minWidth: 420, minHeight: 420, show: false, title: 'Roomtiles',
    backgroundColor: '#1b2a41', icon: path.join(here, 'build/icon.png'),
    // Not throttled: the hidden window keeps the connection that feeds the tray.
    webPreferences: { preload: path.join(here, 'preload.cjs'), sandbox: true, backgroundThrottling: false },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.on('close', (event) => { if (!quitting) { event.preventDefault(); win.hide() } })
  if (!process.argv.includes('--hidden')) win.once('ready-to-show', show)
  tray = new Tray(nativeImage.createFromPath(path.join(here, 'build/tray.png')).resize({ width: 16, height: 16 }))
  tray.on('click', () => (win.isVisible() && win.isFocused() ? win.hide() : show()))
  trayMenu()
  win.loadFile(path.join(here, 'ui/index.html'))
  const automatic = () => { if (!config.updatesOff) checkForUpdate() }
  automatic()
  setInterval(automatic, 6 * 60 * 60 * 1000)
})
