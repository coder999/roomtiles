// Makes docs/*.png from an invented home. Needs a display of at least 2400x2000. Run: npm run screenshots
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fakeHA } from '../test/fake-ha.js'

const require = createRequire(import.meta.url)
const { _electron } = require('playwright-core')
const e = (area, s, friendly_name, a = {}) => ({ area, s, a: { friendly_name, ...a } })
const dim = { supported_color_modes: ['brightness'] }
const camera = (id, area, name) => ({ [id]: e(area, 'idle', name, { entity_picture: `/api/camera_proxy/${id}?token=demo` }) })
const states = {
  'climate.main': e('living', 'heat', 'Thermostat', { current_temperature: 70, temperature: 71, hvac_action: 'heating', hvac_modes: ['off', 'heat', 'cool', 'heat_cool'], min_temp: 45, max_temp: 90 }),
  'light.living': e('living', 'on', 'Ceiling Lights', { ...dim, brightness: 166 }), 'light.reading': e('living', 'off', 'Reading Lamp', dim),
  'cover.living': e('living', 'open', 'Shades', { current_position: 60, supported_features: 15 }),
  'light.kitchen': e('kitchen', 'on', 'Kitchen Lights', { ...dim, brightness: 255 }), 'light.sink': e('kitchen', 'off', 'Sink Light', dim),
  'binary_sensor.sink': e('kitchen', 'off', 'Leak Sensor', { device_class: 'moisture' }), 'switch.coffee': e('kitchen', 'on', 'Coffee Maker'),
  'lock.front': e('entry', 'locked', 'Front Door'), 'cover.garage': e('garage', 'closed', 'Garage Door', { device_class: 'garage' }),
  'light.garage': e('garage', 'off', 'Garage Lights'), 'fan.bed': e('bedroom', 'on', 'Ceiling Fan', { percentage: 33, supported_features: 1 }),
  'light.bed': e('bedroom', 'off', 'Bedside Lamps', dim), 'sensor.bed': e('bedroom', '68.4', 'Temperature', { device_class: 'temperature', unit_of_measurement: '°F' }),
  'valve.lawn': e('yard', 'closed', 'Lawn'), 'valve.beds': e('yard', 'closed', 'Flower Beds'),
  'event.bell': e('entry', '2020-01-01T00:00:00+00:00', 'Front Doorbell', { device_class: 'doorbell' }),
  ...camera('camera.front', 'entry', 'Front Porch'), ...camera('camera.yard', 'yard', 'Back Yard'),
}
const areas = { living: 'Living Room', kitchen: 'Kitchen', bedroom: 'Bedroom', entry: 'Entry', garage: 'Garage', yard: 'Yard' }
const picture = (id) => {
  const hill = (c, y, h) => `<path d="M0 ${y}Q160 ${y - h} 320 ${y}T640 ${y - 10}V360H0Z" fill="${c}"/>`
  const front = '<path d="M250 360L300 215H350L420 360Z" fill="#b9ad9d"/><path d="M0 0H640V26H0Z M40 0H78V360H40Z M560 0H598V360H560Z" fill="#6b4f3f"/><path d="M78 262H250V274H78Z M400 262H560V274H400Z" fill="#fff"/>'
  const yard = '<path d="M0 205H640V215H0Z M0 235H640V245H0Z" fill="#a97c50"/><g fill="#8a6239">' + [20, 130, 240, 350, 460, 570].map((x) => `<path d="M${x} 190h14v75h-14z"/>`).join('') + '</g><circle cx="500" cy="130" r="62" fill="#3f7d4a"/><path d="M492 180h16v80h-16z" fill="#6b4f3f"/>'
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360"><path fill="#9fcbe8" d="M0 0H640V360H0Z"/><circle cx="520" cy="70" r="26" fill="#fff3bf"/>${hill('#7fae86', 200, 60)}${hill('#5d9466', 235, 30)}${id === 'camera.front' ? front : yard}</svg>`
}

const ha = await fakeHA({ states, areas, picture })
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'roomtiles-'))
fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ favorites: ['light.living', 'lock.front', 'switch.coffee', 'fan.bed'], popups: [{ when: 'event.bell', camera: 'camera.front', title: 'Someone is at the door' }] }))
const app = await _electron.launch({ executablePath: require('electron'), args: ['.', '--no-sandbox', '--force-device-scale-factor=2'], env: { ...process.env, ROOMTILES_DATA: data, ROOMTILES_URL: ha.url, ROOMTILES_TOKEN: 'access' } })
const page = await app.firstWindow()
await page.locator('.tile').first().waitFor()
await page.waitForTimeout(1000)
await page.screenshot({ path: 'docs/home.png' })
await page.locator('.tile', { hasText: 'Thermostat' }).locator('.body').click()
await page.locator('#detail').screenshot({ path: 'docs/controls.png' })
await page.keyboard.press('Escape')
const pop = app.waitForEvent('window')
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('testPopup'))
const w = await pop
await w.waitForTimeout(1200)
await w.locator('h1').evaluate((h) => { h.textContent = h.textContent.replace('Test: ', '') })
await w.screenshot({ path: 'docs/popup.png' })
await w.close()
await page.click('nav .last')
await page.locator('fieldset').waitFor()
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 940))
await page.waitForTimeout(400)
await page.screenshot({ path: 'docs/settings.png' })
await page.locator('.row', { hasText: 'Rooms and tiles' }).locator('button').click()
await page.locator('summary b', { hasText: 'Kitchen' }).click()
await page.waitForTimeout(300)
await page.screenshot({ path: 'docs/rooms.png' })
await app.close()
ha.close()
fs.rmSync(data, { recursive: true, force: true })
