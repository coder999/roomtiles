// The Settings page. Every change is saved at once; there is no Save button.
import { el } from './dom.js'
import { domain } from './model.js'

const SECONDS = [[15, '15 seconds'], [30, '30 seconds'], [45, '45 seconds'], [60, '1 minute'], [120, '2 minutes'], [300, '5 minutes']]
const byName = (x, y) => x.name.localeCompare(y.name)

/** What a pop-up can use, from get_states. */
export function popupChoices(all) {
  const list = (keep) => all.filter(keep).map((s) => ({ id: s.entity_id, name: s.attributes.friendly_name ?? s.entity_id })).sort(byName)
  return {
    events: list((s) => domain(s.entity_id) === 'event'),
    sensors: list((s) => domain(s.entity_id) === 'binary_sensor'),
    cameras: list((s) => domain(s.entity_id) === 'camera'),
  }
}

/** app: { settings, popups, choices (null while not connected), connected, set(key, value), savePopups(list), test(popup), editRooms(), signOut(), checkForUpdate() } */
export function settingsPage(app) {
  const page = el('div', { className: 'settings' }, el('h1', { textContent: 'Settings' }))
  const group = (title, ...rows) => { const s = el('section', {}, el('h2', { textContent: title }), el('div', { className: 'card' }, ...rows)); page.append(s); return s }
  const row = (label, input, hint) => el('label', { className: 'row' }, el('span', {}, label, ...(hint ? [el('small', { textContent: hint })] : [])), input)
  const checks = {}
  const check = (key, label, hint) => row(label, checks[key] = el('input', { type: 'checkbox', onchange: (e) => app.set(key, e.target.checked) }), hint)

  // Pop-ups. An unfinished one stays on the page and is not saved.
  const drafts = app.popups.map((p) => ({ ...p }))
  const complete = (p) => !!(p.when && p.camera)
  const save = () => app.savePopups(drafts.filter(complete).map((p) => ({ ...p, title: p.title.trim() || 'Camera' })))
  const list = el('div')
  const pick = (value, groups, set) => {
    const known = groups.some(([, items]) => items.some((i) => i.id === value))
    const option = (id, text) => el('option', { value: id, textContent: text })
    const s = el('select', { onchange: () => { set(s.value); save(); draw() } },
      ...(value ? (known ? [] : [option(value, `${value} (not found)`)]) : [el('option', { value: '', textContent: 'Choose…', disabled: true })]),
      ...groups.filter(([, items]) => items.length).map(([label, items]) => { const g = el('optgroup', { label }); g.append(...items.map((i) => option(i.id, `${i.name} · ${i.id}`))); return g }))
    s.value = value ?? ''
    return s
  }
  const draw = () => {
    const c = app.choices
    list.replaceChildren(...drafts.map((p, i) => el('fieldset', {},
      el('legend', { textContent: `Pop-up ${i + 1}` }),
      row('When this goes off', pick(p.when, [['Doorbells and buttons', c.events], ['Sensors', c.sensors]], (v) => { p.when = v })),
      row('Show this camera', pick(p.camera, [['Cameras', c.cameras]], (v) => { p.camera = v })),
      row('Title', el('input', { value: p.title, maxLength: 80, onchange: (e) => { p.title = e.target.value; if (complete(p)) save() } })),
      el('div', { className: 'buttons' },
        el('button', { textContent: 'Test', disabled: !complete(p), onclick: () => app.test(p) }),
        el('button', { textContent: 'Remove', onclick: () => { drafts.splice(i, 1); save(); draw() } })))))
  }
  if (app.choices) draw()
  group('Rooms', el('div', { className: 'row' }, el('span', {}, 'Rooms and tiles', el('small', { textContent: 'Rename, reorder, hide, move or add them.' })), el('button', { textContent: 'Edit', onclick: () => app.editRooms() })))
  const seconds = el('select', { onchange: () => app.set('popupSeconds', Number(seconds.value)) })
  group('Camera pop-ups',
    check('popupsOn', 'Show camera pop-ups'),
    ...(app.choices
      ? [list, el('div', { className: 'buttons' }, el('button', { textContent: 'Add a pop-up', onclick: () => { drafts.push({ title: 'Someone is at the door' }); draw(); list.lastChild.querySelector('select').focus() } }))]
      : [el('p', { textContent: 'You can edit pop-ups once Roomtiles is connected.' })]),
    row('Close after', seconds, 'It stays open while the mouse is over it.'),
    check('popupSound', 'Play a sound for doorbells and buttons'))

  const version = el('span'), updateButton = el('button', { onclick: () => app.checkForUpdate() })
  group('App',
    check('startup', 'Start with Windows', 'Opens in the tray.'),
    check('autoUpdate', 'Update automatically', 'Checks at startup and every 6 hours.'),
    el('div', { className: 'row' }, version, updateButton))

  const address = el('span'), status = el('small')
  group('Connection',
    el('div', { className: 'row' }, el('span', {}, address, status), el('button', { textContent: 'Sign out', onclick: () => app.signOut() })),
    el('p', { textContent: 'To use a different Home Assistant, sign out and enter its address.' }))

  /** Shows the current values without redrawing what someone may be typing in. */
  const update = () => {
    const s = app.settings
    for (const [key, input] of Object.entries(checks)) input.checked = s[key]
    const options = SECONDS.some(([n]) => n === s.popupSeconds) ? SECONDS : [[s.popupSeconds, `${s.popupSeconds} seconds`], ...SECONDS]
    seconds.replaceChildren(...options.map(([value, textContent]) => el('option', { value, textContent })))
    seconds.value = s.popupSeconds
    version.replaceChildren(`Version ${s.version}`, el('small', { textContent: s.update.canCheck ? s.update.status : '' }))
    updateButton.textContent = s.update.ready ? 'Restart to update' : 'Check now'
    updateButton.disabled = !s.update.canCheck || s.update.busy
    address.textContent = s.url ?? 'Not set'
    status.textContent = app.connected ? 'Connected' : 'Not connected, trying again'
  }
  update()
  return { page, update }
}
