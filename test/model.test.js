import assert from 'node:assert/strict'
import test from 'node:test'
import { applyEvent, controls, describe, roomsFromAreas, summarize, wentOff } from '../ui/model.js'

const view = (id, state, attributes = {}) => describe(id, { state, attributes })

test('anything that opens the house or runs water asks first', () => {
  assert.ok(view('lock.x', 'locked').action.confirm)
  assert.ok(view('cover.x', 'closed', { device_class: 'garage' }).action.confirm)
  assert.ok(view('cover.x', 'open', { device_class: 'garage' }).action.confirm)
  assert.ok(view('valve.x', 'closed').action.confirm)
  assert.equal(view('lock.x', 'unlocked').action.confirm, null)
  assert.equal(view('alarm_control_panel.x', 'disarmed').action, null)
})
test('texts and highlights', () => {
  assert.equal(view('light.x', 'on', { brightness: 128 }).text, '50%')
  assert.equal(view('light.x', 'on', { brightness: 1 }).text, '1%')
  assert.equal(view('climate.x', 'heat', { current_temperature: 69.4, temperature: 68, hvac_action: 'heating' }).text, '69° · Heating to 68°')
  assert.equal(view('sensor.x', '124.52', { unit_of_measurement: '°F', device_class: 'temperature' }).text, '124.5°')
  assert.equal(view('sensor.x', '570.0', { unit_of_measurement: 'ppm' }).text, '570 ppm')
  assert.equal(view('sensor.x', 'unknown').text, 'Unknown')
  const leak = view('binary_sensor.x', 'on', { device_class: 'moisture' })
  assert.deepEqual([leak.text, leak.alert], ['Leak detected', true])
  assert.equal(view('binary_sensor.x', 'on', { device_class: 'window' }).alert, false)
  assert.deepEqual([view('light.x', 'unavailable').text, view('light.x', 'unavailable').action], ['No response', null])
  assert.equal(describe('light.x', undefined).text, 'Not found')
})
test('controls appear only when the device has them', () => {
  assert.equal(controls('light.x', { state: 'on', attributes: { supported_color_modes: ['onoff'] } }).length, 0)
  assert.deepEqual(controls('light.x', { state: 'on', attributes: { supported_color_modes: ['brightness'], brightness: 255 } })[0].data(40), { brightness_pct: 40 })
  const auto = controls('climate.x', { state: 'heat_cool', attributes: { target_temp_low: 66, target_temp_high: 74, hvac_modes: [] } })
  assert.deepEqual(auto[1].data(75), { target_temp_low: 66, target_temp_high: 75 })
})
test('entity events: add, change, attribute removal, remove', () => {
  const m = new Map()
  applyEvent(m, { a: { 'light.x': { s: 'on', a: { brightness: 9, name: 'n' } } } })
  assert.deepEqual([...applyEvent(m, { c: { 'light.x': { '+': { s: 'off' }, '-': { a: ['brightness'] } }, 'light.gone': { '+': { s: 'on' } } } })], ['light.x'])
  assert.deepEqual(m.get('light.x'), { state: 'off', attributes: { name: 'n' } })
  applyEvent(m, { r: ['light.x'] })
  assert.equal(m.size, 0)
})
test('a pop-up fires on a press, not on a restart', () => {
  const now = Date.parse('2026-01-01T12:00:00Z'), s = (state) => ({ state })
  const old = s('2026-01-01T09:00:00Z'), fresh = s('2026-01-01T11:59:59Z')
  assert.equal(wentOff('event.b', old, fresh, now), true)
  assert.equal(wentOff('event.b', s('unknown'), fresh, now), true)
  assert.equal(wentOff('event.b', s('unavailable'), old, now), false)
  assert.equal(wentOff('event.b', old, s('unavailable'), now), false)
  assert.equal(wentOff('event.b', undefined, fresh, now), false)
  assert.equal(wentOff('binary_sensor.b', s('off'), s('on'), now), true)
  assert.equal(wentOff('binary_sensor.b', s('unavailable'), s('on'), now), false)
})
test('area rooms use the device area and skip hidden, diagnostic and unsupported entities', () => {
  const s = { state: 'on', attributes: {} }
  const states = new Map(['light.a', 'light.hidden', 'light.diag', 'update.x'].map((id) => [id, s]))
  const rooms = roomsFromAreas({
    areas: [{ area_id: 'k', name: 'Kitchen' }, { area_id: 'e', name: 'Empty' }], devices: [{ id: 'd', area_id: 'k' }], states,
    entities: [{ entity_id: 'light.a', device_id: 'd' }, { entity_id: 'light.hidden', area_id: 'k', hidden_by: 'user' }, { entity_id: 'light.diag', area_id: 'k', entity_category: 'config' }, { entity_id: 'update.x', area_id: 'k' }],
  })
  assert.deepEqual(rooms, [{ name: 'Kitchen', items: [{ id: 'light.a' }] }])
})
test('security summary never says secure while something is open, alarmed or silent', () => {
  const t = (id, name, state, a) => ({ id, name, view: view(id, state, a) })
  const locked = t('lock.a', 'Front', 'locked')
  assert.equal(summarize('security', [locked]), 'All secure')
  assert.equal(summarize('security', [locked, t('lock.b', 'Back', 'unlocked')]), 'Back unlocked')
  assert.equal(summarize('security', [locked, t('binary_sensor.s', 'Hall', 'on', { device_class: 'smoke' })]), 'Hall: Smoke detected')
})
