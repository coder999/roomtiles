// Drives the real Electron window against a fake Home Assistant. Needs a display (xvfb-run on a server) and Playwright.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fakeHA } from './fake-ha.js'

const require = createRequire(import.meta.url)
let electron
try { electron = require('playwright-core')._electron } catch { /* skipped below */ }

test('sign in, control, confirm, pin, reconnect', { skip: !electron && 'playwright-core is not installed', timeout: 90000 }, async (t) => {
  const ha = await fakeHA()
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'roomtiles-'))
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ popups: [{ when: 'event.bell', camera: 'camera.yard', title: 'Someone is at the door' }] }))
  const app = await electron.launch({ executablePath: require('electron'), args: [path.join(import.meta.dirname, '..'), '--no-sandbox'], env: { ...process.env, ROOMTILES_DATA: data, ROOMTILES_TOKEN: '' } })
  t.after(async () => { await app.close().catch(() => {}); ha.close(); fs.rmSync(data, { recursive: true, force: true }) })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const called = async (want) => { for (let i = 0; i < 50 && !ha.calls.includes(want); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(ha.calls.includes(want), `${want} not in ${ha.calls}`) }

  await page.fill('#address', ha.url)
  const popup = app.waitForEvent('window')
  await page.click('#signin button')
  await (await popup).click('#ok')

  const lamp = page.locator('.tile', { hasText: 'Lamp' }).first()
  await lamp.locator('.toggle').click()
  await called('light.turn_on light.lamp {}')
  await page.locator('.tile.on', { hasText: 'Lamp' }).waitFor()

  // A lock takes two deliberate clicks after opening its controls.
  await page.locator('.tile', { hasText: 'Front Door' }).locator('.toggle').click()
  await page.click('.main')
  assert.ok(!ha.calls.some((c) => c.startsWith('lock.')), 'one click must not unlock')
  await page.click('.main')
  await called('lock.unlock lock.front {}')
  await page.locator('.chip.alert, .chip', { hasText: 'Front Door unlocked' }).waitFor()

  await lamp.locator('.body').click()
  await page.click('[data-key=pin]')
  await page.click('[data-key=close]')
  await page.locator('section', { hasText: 'Favorites' }).locator('.tile', { hasText: 'Lamp' }).waitFor()
  const saved = JSON.parse(fs.readFileSync(path.join(data, 'config.json'), 'utf8'))
  assert.deepEqual(saved.favorites, ['light.lamp'])
  assert.ok(!JSON.stringify(saved).includes('"refresh"'), 'the login must not be stored in the clear')

  // The tray's toggle reaches Home Assistant even while the window is hidden.
  await app.evaluate(({ BrowserWindow }) => { const [w] = BrowserWindow.getAllWindows(); w.hide(); w.webContents.send('toggle', 'light.lamp') })
  await called('light.turn_off light.lamp {}')

  // The doorbell shows its camera in the corner without taking the keyboard, even with the main window hidden.
  const ring = app.waitForEvent('window')
  ha.set('event.bell', new Date().toISOString())
  const pop = await ring
  await pop.locator('h1', { hasText: 'Someone is at the door' }).waitFor()
  await pop.waitForFunction(() => document.querySelector('.live img[alt="Live view"]')?.naturalWidth > 0)
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ top: w.isAlwaysOnTop(), visible: w.isVisible(), focused: w.isFocused() })))
  for (let i = 0; i < 40 && !(await windows()).some((w) => w.top && w.visible); i++) await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual((await windows()).find((w) => w.top), { top: true, visible: true, focused: false })
  ha.set('event.bell', new Date(Date.now() + 5).toISOString())
  await new Promise((r) => setTimeout(r, 300))
  assert.equal((await windows()).length, 2, 'a second ring must reuse the pop-up')
  await pop.click('.open')
  await page.locator('#detail', { hasText: 'Yard' }).waitFor()
  assert.equal((await windows()).length, 1)
  await page.click('[data-key=close]')

  ha.drop()
  await page.locator('#offline:not([hidden])').waitFor()
  await page.locator('#offline').waitFor({ state: 'hidden' })
  ha.set('binary_sensor.leak', 'on')
  await page.locator('.tile.alert', { hasText: 'Leak detected' }).waitFor()

  // Settings: a pop-up added there is saved, and works without a restart.
  await page.click('nav .last')
  await page.locator('.settings').waitFor()
  assert.equal(await page.locator('fieldset').count(), 1)
  await page.click('text=Add a pop-up')
  const added = page.locator('fieldset').nth(1)
  await added.locator('select').nth(0).selectOption('binary_sensor.leak')
  const config = () => JSON.parse(fs.readFileSync(path.join(data, 'config.json'), 'utf8'))
  const until = async (ok, what) => { for (let i = 0; i < 60 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(await ok(), what) }
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(config().popups.length, 1, 'an unfinished pop-up must not be saved')
  await added.locator('select').nth(1).selectOption('camera.yard')
  await until(() => config().popups.length === 2, 'the new pop-up is saved')
  await added.locator('input').fill('Water under the sink')
  await added.locator('input').press('Tab')
  await until(() => config().popups[1].title === 'Water under the sink', 'its title is saved')
  await page.getByLabel('Close after').selectOption('120')
  await page.getByLabel('Update automatically').uncheck()
  await until(() => config().popupSeconds === 120 && config().updatesOff === true, 'plain settings are saved')
  ha.set('binary_sensor.leak', 'off')
  await new Promise((r) => setTimeout(r, 200))
  const leak = app.waitForEvent('window')
  ha.set('binary_sensor.leak', 'on')
  const leakPop = await leak
  await leakPop.locator('h1', { hasText: 'Water under the sink' }).waitFor()
  await leakPop.click('.round')

  // Turned off there, nothing pops up. The page survives a lost connection.
  await page.getByLabel('Show camera pop-ups').uncheck()
  await until(() => config().popupsOff === true, 'pop-ups are off')
  await until(async () => (await windows()).length === 1, 'the pop-up closed')
  ha.set('event.bell', new Date().toISOString())
  await new Promise((r) => setTimeout(r, 500))
  assert.equal((await windows()).length, 1, 'no pop-up while they are off')
  ha.drop()
  await page.locator('small', { hasText: 'Not connected' }).waitFor()
  await page.locator('small', { hasText: /^Connected$/ }).waitFor()
  await added.locator('text=Remove').click()
  await until(() => config().popups.length === 1, 'a removed pop-up is gone')

  // Rooms: the first change turns the areas into a layout of its own.
  await page.locator('.row', { hasText: 'Rooms and tiles' }).locator('button').click()
  const roomBox = (name) => page.locator('details').filter({ has: page.locator('summary b', { hasText: new RegExp(`^${name}$`) }) })
  const layout = () => config().rooms?.map((r) => `${r.name}${r.hidden ? ' (hidden)' : ''}: ${r.items.map((i) => (i.name ?? i.id) + (i.hidden ? ' (hidden)' : '')).join(', ')}`)
  const becomes = async (want) => { for (let i = 0; i < 60 && JSON.stringify(layout()) !== JSON.stringify(want); i++) await new Promise((r) => setTimeout(r, 50)); assert.deepEqual(layout(), want) }
  assert.equal(layout(), undefined)
  await page.getByLabel('Move Porch up').click()
  await becomes(['Porch: lock.front, camera.yard', 'Living Room: light.lamp, climate.main, binary_sensor.leak'])
  await roomBox('Living Room').locator('summary b').click()
  await page.getByLabel('Name of Lamp').fill('Big Lamp')
  await page.getByLabel('Name of Lamp').press('Tab')
  await page.getByLabel('Show Sink').uncheck()
  await page.getByLabel('Room of Thermostat').selectOption({ label: 'Porch' })
  await page.getByLabel('Add a tile to Living Room').fill('Spare Plug · switch.spare')
  await page.getByLabel('Add a tile to Living Room').press('Enter')
  await becomes(['Porch: lock.front, camera.yard, climate.main', 'Living Room: Big Lamp, binary_sensor.leak (hidden), switch.spare'])
  await page.click('text=Add a room')
  await page.keyboard.type('Porch')
  await page.getByLabel('Move Living Room up').click() // the click that ends the typing still counts
  await page.getByLabel('Move Living Room down').click()
  await becomes(['Porch: lock.front, camera.yard, climate.main', 'Living Room: Big Lamp, binary_sensor.leak (hidden), switch.spare', 'Porch 2: '])
  await roomBox('Porch 2').locator('text=Delete this room').click()
  await page.click('text=Done')
  await page.locator('section', { hasText: 'Living Room' }).locator('.tile', { hasText: 'Spare Plug' }).waitFor()
  await page.locator('.tile', { hasText: 'Big Lamp' }).first().waitFor()
  assert.equal(await page.locator('.tile', { hasText: 'Sink' }).count(), 0, 'a hidden tile is not shown')
  await page.locator('.tile', { hasText: 'Spare Plug' }).locator('.toggle').click()
  await page.locator('.tile.on', { hasText: 'Spare Plug' }).waitFor()

  // Going back to the areas takes two clicks and can be undone.
  const editor = async () => { await page.click('nav .last'); await page.locator('.row', { hasText: 'Rooms and tiles' }).locator('button').click() }
  const mine = layout()
  await editor()
  await page.click('text=Use my Home Assistant areas instead')
  assert.deepEqual(layout(), mine)
  await page.click('text=Click again')
  await page.locator('.tile', { hasText: 'Sink' }).first().waitFor()
  assert.equal(layout(), undefined)
  await editor()
  await page.click('text=Bring back my earlier layout')
  await page.locator('.tile', { hasText: 'Spare Plug' }).first().waitFor()
  assert.deepEqual(layout(), mine)
  await page.click('nav .last')
  await page.click('text=Sign out')
  await page.locator('#signin').waitFor()
  assert.equal(config().auth, undefined)
  assert.equal(config().favorites.length, 1, 'signing out keeps the layout')
  assert.deepEqual(errors, [])
})

test('Settings opens while Home Assistant cannot be reached', { skip: !electron && 'playwright-core is not installed', timeout: 30000 }, async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'roomtiles-'))
  const app = await electron.launch({ executablePath: require('electron'), args: [path.join(import.meta.dirname, '..'), '--no-sandbox'], env: { ...process.env, ROOMTILES_DATA: data, ROOMTILES_URL: 'http://127.0.0.1:9', ROOMTILES_TOKEN: 'x' } })
  t.after(async () => { await app.close().catch(() => {}); fs.rmSync(data, { recursive: true, force: true }) })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  await page.click('nav .last')
  await page.locator('p', { hasText: 'once Roomtiles is connected' }).waitFor()
  await page.locator('small', { hasText: 'Not connected' }).waitFor()
})
