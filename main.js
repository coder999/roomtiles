import { app, BrowserWindow, ipcMain, Menu, nativeImage, safeStorage, session, Tray } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const here = import.meta.dirname
if (process.env.ROOMTILES_DATA) app.setPath('userData', process.env.ROOMTILES_DATA)
if (!app.requestSingleInstanceLock()) app.exit()

let win, tray, quitting = false

// ---- config: { url, auth (encrypted refresh token), rooms?, favorites? } ----
const file = () => path.join(app.getPath('userData'), 'config.json')
let config = {}
let refreshToken = null

function loadConfig() {
  let text
  try { text = fs.readFileSync(file(), 'utf8') } catch (e) { if (e.code === 'ENOENT') return; throw e }
  config = JSON.parse(text)
  if (config.auth) {
    try { refreshToken = safeStorage.decryptString(Buffer.from(config.auth, 'base64')) } catch { delete config.auth }
  }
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
})

// A new access token for each connection. { signedOut } means: show the sign-in form. { error } means: try again later.
ipcMain.handle('session', async () => {
  if (process.env.ROOMTILES_TOKEN) return { url: process.env.ROOMTILES_URL, token: process.env.ROOMTILES_TOKEN }
  if (!config.url || !refreshToken) return { signedOut: true, url: config.url }
  try {
    const t = await tokenRequest(config.url, { grant_type: 'refresh_token', refresh_token: refreshToken })
    return { url: config.url, token: t.access_token }
  } catch (e) {
    return e.rejected ? { signedOut: true, url: config.url } : { error: e.message }
  }
})

ipcMain.handle('config', () => ({ rooms: config.rooms, favorites: config.favorites ?? [] }))
ipcMain.handle('saveFavorites', (_event, ids) => {
  config.favorites = ids.filter((id) => typeof id === 'string')
  saveConfig()
})

// ---- tray ----
const show = () => { win.show(); win.focus() }

function trayMenu({ summary = 'Not connected', items = [] } = {}) {
  tray.setToolTip(`Roomtiles\n${summary}`.slice(0, 127)) // Windows' limit
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Roomtiles', click: show },
    { label: summary, enabled: false },
    { type: 'separator' },
    ...items.map((i) => ({
      label: i.name.replaceAll('&', '&&'), type: 'checkbox', checked: i.on, enabled: i.enabled,
      click: () => win.webContents.send('toggle', i.id),
    })),
    ...(items.length ? [{ type: 'separator' }] : [{ label: 'Pin a tile to see it here', enabled: false }, { type: 'separator' }]),
    {
      label: 'Start with Windows', type: 'checkbox', checked: app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin,
      click: (m) => app.setLoginItemSettings({ openAtLogin: m.checked, args: ['--hidden'] }),
    },
    { label: 'Quit', click: () => app.quit() },
  ]))
}
ipcMain.on('tray', (_event, data) => trayMenu(data))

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
})
