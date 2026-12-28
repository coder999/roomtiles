// What a Home Assistant entity looks like and does, with no DOM or network. s = { state, attributes }.
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1).replaceAll('_', ' ')
const has = (s, bit) => ((s.attributes.supported_features ?? 0) & bit) !== 0

const ALERT = new Set(['smoke', 'gas', 'carbon_monoxide', 'moisture', 'problem', 'safety', 'tamper', 'outage'])
const BINARY = {
  door: ['Open', 'Closed'], garage_door: ['Open', 'Closed'], window: ['Open', 'Closed'], opening: ['Open', 'Closed'],
  smoke: ['Smoke detected', 'Clear'], gas: ['Gas detected', 'Clear'], carbon_monoxide: ['CO detected', 'Clear'],
  moisture: ['Leak detected', 'Dry'], problem: ['Problem', 'OK'], safety: ['Unsafe', 'Safe'], tamper: ['Tampered', 'OK'],
  motion: ['Motion', 'Clear'], occupancy: ['Occupied', 'Clear'], power: ['Power', 'No power'],
  outage: ['No power', 'OK'], // not a Home Assistant class: a layout can set it with "as"
}
const BINARY_ICON = {
  door: ['doorOpen', 'door'], garage_door: ['garageOpen', 'garage'], window: ['windowOpen', 'window'], opening: ['doorOpen', 'door'],
  smoke: ['smoke', 'smoke'], gas: ['gas', 'gas'], carbon_monoxide: ['co2', 'co2'], moisture: ['leak', 'water'],
  outage: ['alertPlug', 'plug'], motion: ['motion', 'motion'], occupancy: ['motion', 'motion'],
}
const SENSOR_ICON = { temperature: 'thermometer', humidity: 'humidity', carbon_dioxide: 'co2', pm25: 'air', power: 'plug', energy: 'plug' }

export const domain = (id) => id.split('.')[0]

// Can this entity appear at all? Used when rooms come from Home Assistant's areas.
export function supported(id, s) {
  const d = domain(id), c = s.attributes.device_class
  if (d === 'binary_sensor') return c in BINARY
  if (d === 'sensor') return c in SENSOR_ICON
  return ['light', 'switch', 'input_boolean', 'fan', 'cover', 'lock', 'climate', 'valve', 'alarm_control_panel', 'camera', 'scene'].includes(d)
}

const tile = (o) => ({ on: false, alert: false, action: null, ...o })
const call = (service, data = {}, confirm = null) => ({ service, data, confirm })

/** -> { kind, icon, text, on, alert, action: { service, data, confirm } | null } */
export function describe(id, s) {
  const d = domain(id)
  if (!s) return tile({ kind: 'other', icon: 'alert', text: 'Not found' })
  const { state, attributes: a } = s
  if (state === 'unavailable' && d !== 'camera') return tile({ kind: 'other', icon: 'alert', text: 'No response' })
  switch (d) {
    case 'light': {
      const on = state === 'on'
      return tile({ kind: 'light', icon: 'light', on, text: on ? (a.brightness ? `${Math.max(1, Math.round(a.brightness / 2.55))}%` : 'On') : 'Off', action: call(on ? 'light.turn_off' : 'light.turn_on') })
    }
    case 'switch': case 'input_boolean': {
      const on = state === 'on'
      return tile({ kind: 'switch', icon: 'plug', on, text: on ? 'On' : 'Off', action: call(`${d}.turn_${on ? 'off' : 'on'}`) })
    }
    case 'fan': {
      const on = state === 'on'
      return tile({ kind: 'fan', icon: 'fan', on, text: on ? (a.percentage ? `${a.percentage}%` : 'On') : 'Off', action: call(on ? 'fan.turn_off' : 'fan.turn_on') })
    }
    case 'cover': {
      const door = ['garage', 'gate', 'door'].includes(a.device_class)
      const open = state !== 'closed'
      const moving = state === 'opening' || state === 'closing'
      const text = !moving && open && a.current_position > 0 && a.current_position < 100 ? `${a.current_position}% open` : cap(state)
      return tile({
        kind: door ? 'security' : 'cover', icon: door ? (open ? 'garageOpen' : 'garage') : 'blinds', on: open, text,
        action: open ? call('cover.close_cover', {}, door ? 'Close it?' : null) : call('cover.open_cover', {}, door ? 'Open it?' : null),
      })
    }
    case 'lock': {
      const locked = state === 'locked'
      return tile({
        kind: 'security', icon: locked ? 'lock' : 'unlock', on: !locked, alert: state === 'jammed', text: cap(state),
        action: locked ? call('lock.unlock', {}, 'Unlock it?') : call('lock.lock'),
      })
    }
    case 'valve': {
      const open = state !== 'closed'
      return tile({ kind: 'water', icon: 'sprinkler', on: open, text: cap(state), action: open ? call('valve.close_valve') : call('valve.open_valve', {}, 'Turn the water on?') })
    }
    case 'climate': {
      const now = a.current_temperature != null ? `${Math.round(a.current_temperature)}°` : '–'
      const goal = a.temperature != null ? `${Math.round(a.temperature)}°`
        : a.target_temp_low != null ? `${Math.round(a.target_temp_low)}–${Math.round(a.target_temp_high)}°` : ''
      const verb = { heating: 'Heating to', cooling: 'Cooling to' }[a.hvac_action]
      const mode = { heat: 'Heat', cool: 'Cool', heat_cool: 'Auto', auto: 'Auto' }[state] ?? cap(state)
      return tile({ kind: 'climate', icon: 'thermostat', on: !!verb, text: state === 'off' ? `${now} · Off` : `${now} · ${verb ?? mode} ${goal}`.trim() })
    }
    case 'alarm_control_panel':
      return tile({ kind: 'security', icon: 'shield', on: state.startsWith('armed'), alert: state === 'triggered', text: cap(state) })
    case 'binary_sensor': {
      const c = a.device_class, on = state === 'on'
      if (state === 'unknown') return tile({ kind: 'sensor', icon: 'gauge', text: 'Unknown' })
      return tile({
        kind: ['door', 'window', 'garage_door', 'opening'].includes(c) ? 'security' : ALERT.has(c) ? 'safety' : 'sensor',
        icon: BINARY_ICON[c]?.[on ? 0 : 1] ?? 'gauge', on, alert: on && ALERT.has(c), text: (BINARY[c] ?? ['On', 'Off'])[on ? 0 : 1],
      })
    }
    case 'sensor': {
      const n = Number(state), unit = a.unit_of_measurement ?? ''
      const text = state === '' || Number.isNaN(n) ? cap(state) : `${Math.round(n * 10) / 10}${unit.startsWith('°') ? '°' : unit && ' ' + unit}`
      return tile({ kind: a.device_class === 'temperature' ? 'climate' : 'sensor', icon: SENSOR_ICON[a.device_class] ?? 'gauge', text })
    }
    case 'camera':
      return tile({ kind: 'camera', icon: 'camera', text: state === 'unavailable' ? 'No response' : 'Click for live view' })
    case 'scene':
      return tile({ kind: 'scene', icon: 'scene', text: 'Scene', action: call('scene.turn_on') })
    default:
      return tile({ kind: 'other', icon: 'gauge', text: cap(state) })
  }
}

/** Finer controls for the detail view: { type: 'slider' | 'stepper' | 'choice', label, value, ..., service, data(value) } */
export function controls(id, s) {
  if (!s || s.state === 'unavailable') return []
  const a = s.attributes, out = []
  switch (domain(id)) {
    case 'light':
      if ((a.supported_color_modes ?? []).some((m) => m !== 'onoff'))
        out.push({ type: 'slider', label: 'Brightness', value: Math.round((a.brightness ?? 0) / 2.55), min: 1, max: 100, unit: '%', service: 'light.turn_on', data: (v) => ({ brightness_pct: v }) })
      break
    case 'fan':
      if (has(s, 1)) out.push({ type: 'slider', label: 'Speed', value: a.percentage ?? 0, min: 0, max: 100, step: a.percentage_step ?? 1, unit: '%', service: 'fan.set_percentage', data: (v) => ({ percentage: v }) })
      break
    case 'cover':
      if (has(s, 4) && !['garage', 'gate', 'door'].includes(a.device_class))
        out.push({ type: 'slider', label: 'Open', value: a.current_position ?? 0, min: 0, max: 100, unit: '%', service: 'cover.set_cover_position', data: (v) => ({ position: v }) })
      break
    case 'climate': {
      const base = { type: 'stepper', step: a.target_temp_step ?? 1, min: a.min_temp, max: a.max_temp, unit: '°', service: 'climate.set_temperature' }
      if (a.temperature != null) out.push({ ...base, label: 'Target', value: a.temperature, data: (v) => ({ temperature: v }) })
      else if (a.target_temp_low != null) {
        out.push({ ...base, label: 'Heat to', value: a.target_temp_low, max: a.target_temp_high, data: (v) => ({ target_temp_low: v, target_temp_high: a.target_temp_high }) })
        out.push({ ...base, label: 'Cool to', value: a.target_temp_high, min: a.target_temp_low, data: (v) => ({ target_temp_low: a.target_temp_low, target_temp_high: v }) })
      }
      if (a.hvac_modes?.length) out.push({ type: 'choice', label: 'Mode', value: s.state, options: a.hvac_modes.map((m) => [m, m === 'heat_cool' ? 'Auto' : cap(m)]), service: 'climate.set_hvac_mode', data: (v) => ({ hvac_mode: v }) })
    }
  }
  return out
}

/** Applies one subscribe_entities message to a Map of states; returns the changed ids. */
export function applyEvent(states, ev) {
  const changed = new Set()
  for (const [id, e] of Object.entries(ev.a ?? {})) { states.set(id, { state: e.s, attributes: e.a ?? {} }); changed.add(id) }
  for (const id of ev.r ?? []) { states.delete(id); changed.add(id) }
  for (const [id, diff] of Object.entries(ev.c ?? {})) {
    const old = states.get(id)
    if (!old) continue
    const attributes = { ...old.attributes, ...diff['+']?.a }
    for (const key of diff['-']?.a ?? []) delete attributes[key]
    states.set(id, { state: diff['+']?.s ?? old.state, attributes })
    changed.add(id)
  }
  return changed
}

/** Did a pop-up's trigger just go off? Not when it only came back after being unavailable. */
export function wentOff(id, before, after, now = Date.now()) {
  if (!before || !after || before.state === after.state) return false
  if (domain(id) === 'event') return Math.abs(now - Date.parse(after.state)) < 30000 // its state is the time it last fired
  return before.state === 'off' && after.state === 'on'
}

/** Rooms from Home Assistant's own areas, for anyone without a custom layout. */
export function roomsFromAreas({ areas, devices, entities, states }) {
  const deviceArea = new Map(devices.map((d) => [d.id, d.area_id]))
  const byArea = new Map(areas.map((a) => [a.area_id, { name: a.name, items: [] }]))
  for (const e of entities) {
    const room = byArea.get(e.area_id ?? deviceArea.get(e.device_id))
    const s = states.get(e.entity_id)
    if (room && s && !e.hidden_by && !e.disabled_by && !e.entity_category && supported(e.entity_id, s)) room.items.push({ id: e.entity_id })
  }
  return [...byArea.values()].filter((r) => r.items.length).sort((x, y) => x.name.localeCompare(y.name))
}

/** The rooms and tiles to show: without hidden ones and without empty rooms. */
export const visibleRooms = (layout) => layout.filter((r) => !r.hidden)
  .map((r) => ({ ...r, items: r.items.filter((i) => !i.hidden) })).filter((r) => r.items.length)

export const CATEGORIES = [
  { key: 'climate', name: 'Climate', icon: 'thermostat', kinds: ['climate'] },
  { key: 'lights', name: 'Lights', icon: 'light', kinds: ['light'] },
  { key: 'security', name: 'Security', icon: 'lock', kinds: ['security', 'safety', 'camera'] },
  { key: 'water', name: 'Water', icon: 'sprinkler', kinds: ['water'] },
]

/** One short line for a category chip. tiles = [{ id, name, view }] */
export function summarize(key, tiles) {
  const on = tiles.filter((t) => t.view.on)
  if (key === 'climate') {
    const temps = tiles.filter((t) => domain(t.id) === 'climate').map((t) => parseInt(t.view.text)).filter((n) => !Number.isNaN(n))
    if (!temps.length) return `${tiles.length} sensors`
    const [lo, hi] = [Math.min(...temps), Math.max(...temps)]
    return lo === hi ? `${lo}°` : `${lo}–${hi}°`
  }
  if (key === 'security') {
    const alert = tiles.find((t) => t.view.alert)
    if (alert) return `${alert.name}: ${alert.view.text}`
    const open = on.filter((t) => domain(t.id) !== 'alarm_control_panel')
    if (open.length === 1) return `${open[0].name} ${open[0].view.text.toLowerCase()}`
    if (open.length) return `${open.length} open or unlocked`
    const silent = tiles.filter((t) => t.view.text === 'No response').length
    return silent ? `${silent} not responding` : 'All secure'
  }
  if (key === 'water') return on.length ? `${on.length} running` : 'Off'
  return on.length ? `${on.length} on` : 'All off'
}
