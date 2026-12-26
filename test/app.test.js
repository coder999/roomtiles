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

test('sign in, control, confirm, pin, reconnect', { skip: !electron && 'playwright-core is not installed', timeout: 60000 }, async (t) => {
  const ha = await fakeHA()
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'roomtiles-'))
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

  ha.drop()
  await page.locator('#offline:not([hidden])').waitFor()
  await page.locator('#offline').waitFor({ state: 'hidden' })
  ha.set('binary_sensor.leak', 'on')
  await page.locator('.tile.alert', { hasText: 'Leak detected' }).waitFor()
  assert.deepEqual(errors, [])
})
