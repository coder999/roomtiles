import { el, icon } from './dom.js'
import { Home } from './ha.js'
import { liveView } from './live.js'
import { applyEvent, CATEGORIES, controls, describe, domain, roomsFromAreas, summarize, visibleRooms, wentOff } from './model.js'
import { roomsPage } from './rooms.js'
import { popupChoices, settingsPage } from './settings.js'

const $ = (id) => document.getElementById(id)

const states = new Map()
let layout = [], rooms = [], favorites = [], popups = [], // popups: [{ when, camera, title }]
   view = 'home', tiles = [], detailId = null, custom = false, loaded = false

const names = new Map(), as = new Map() // from a custom layout: { id, name?, as? }
const look = (id) => {
  const s = states.get(id)
  return describe(id, s && as.has(id) ? { ...s, attributes: { ...s.attributes, device_class: as.get(id) } } : s)
}
const nameOf = (id) => names.get(id) ?? states.get(id)?.attributes.friendly_name ?? id
/** layout: every room and tile, with the hidden ones. rooms: what is shown. */
function setLayout(list) {
  layout = list
  rooms = visibleRooms(list)
  names.clear()
  as.clear()
  for (const r of list) for (const i of r.items) {
    if (i.name) names.set(i.id, i.name)
    if (i.as) as.set(i.id, i.as)
  }
}
const allIds = () => [...new Set(rooms.flatMap((r) => r.items.map((i) => i.id)))]

const home = new Home({
  status(up) { $('offline').hidden = up; document.body.classList.toggle('stale', !up); connected = up; page?.update(); if (!up) window.api.tray({ summary: 'Reconnecting…' }) },
  signedOut(url, locked) {
    $('signin-error').textContent = locked ? 'Windows cannot unlock your saved login right now. Restart Windows and try again, or sign in here for now.' : ''
    if (url) $('address').value = url
    document.body.classList.add('signed-out')
    $('signin').hidden = false
    $('address').focus()
    window.api.tray({ summary: 'Signed out' })
  },
  async ready() {
    if (!custom) {
      const list = (what) => home.send({ type: `config/${what}_registry/list` })
      const [areas, devices, entities, all] = await Promise.all([list('area'), list('device'), list('entity'), home.send({ type: 'get_states' })])
      states.clear()
      for (const s of all) states.set(s.entity_id, s)
      setLayout(roomsFromAreas({ areas, devices, entities, states }))
    }
    await watch()
    if (view === 'settings' && !choices) openSettings()
    if (view === 'rooms' && !choices) openRooms()
  },
})

// Follows every entity on a tile or in a pop-up. Called again when the pop-ups change.
let watching
function watch() {
  watching?.stop()
  let first = true
  watching = home.subscribe({ type: 'subscribe_entities', entity_ids: [...new Set([...allIds(), ...favorites, ...popups.flatMap((p) => [p.when, p.camera])])] }, (event) => {
    const before = popups.map((p) => states.get(p.when))
    if (first) {
      first = false
      loaded = true
      states.clear()
      applyEvent(states, event)
      page ? drawNav() : render() // someone may be typing in a settings page
    } else {
      refresh(applyEvent(states, event))
      popups.forEach((p, i) => { if (wentOff(p.when, before[i], states.get(p.when))) popUp(p) })
    }
    updateSummary()
  })
  return watching.done
}

// ---- settings ----
let page = null, choices = null, connected = false, canRestore = false
async function openSettings() {
  view = 'settings'
  if ($('detail').open) $('detail').close()
  const [settings, all] = await Promise.all([window.api.settings(), home.send({ type: 'get_states' }).catch(() => null)])
  if (view !== 'settings') return // went elsewhere meanwhile
  choices = all && popupChoices(all)
  const app = {
    settings, popups, choices,
    get connected() { return connected },
    set: (key, value) => window.api.set(key, value),
    async savePopups(list) {
      popups = list
      await window.api.savePopups(list)
      await watch().catch(() => {}) // offline: the next connection follows the new ones
    },
    editRooms: () => openRooms(),
    test: (p) => popUp(p, true),
    checkForUpdate: () => window.api.update(),
    signOut: () => { home.stop(); return window.api.signOut() },
  }
  showPage(settingsPage(app), app)
}
async function openRooms(open) {
  view = 'rooms'
  choices = await home.send({ type: 'get_states' }).catch(() => null)
  if (view !== 'rooms') return
  const app = {
    layout, open, all: choices, custom, canRestore,
    async save(list) {
      custom = true
      setLayout(structuredClone(list))
      drawNav()
      await window.api.saveRooms(list)
      await watch().catch(() => {})
    },
    reset: () => window.api.resetRooms(),
    restore: () => window.api.restoreRooms(),
    back: () => { view = open && rooms.some((r) => r.name === open) ? 'room:' + open : 'home'; render() },
  }
  showPage(roomsPage(app), app)
}
function showPage(p, app) {
  page = p
  page.app = app
  tiles = []
  drawNav()
  $('main').replaceChildren(page.page)
  $('main').scrollTop = 0
}
window.api.onSettings((s) => { if (page) { page.app.settings = s; page.update() } })
window.api.onOpenSettings(openSettings)

function toast(message) {
  $('toast').textContent = message
  $('toast').hidden = false
  clearTimeout(toast.timer)
  toast.timer = setTimeout(() => { $('toast').hidden = true }, 5000)
}
const send = (id, service, data) => home.call(service, id, data).catch((e) => toast(`${nameOf(id)}: ${e.message}`))

function activate(id) {
  const { action } = look(id)
  if (!action || action.confirm) return openDetail(id) // risky ones are confirmed there
  send(id, action.service, action.data)
}

const streamUrl = (id) => {
  const s = states.get(id)
  if (!s?.attributes.entity_picture || s.state === 'unavailable') return null
  return `${home.url}/api/camera_proxy_stream/${id}${new URL(home.url + s.attributes.entity_picture).search}`
}
function popUp(p, test = false) {
  const s = states.get(p.camera)
  window.api.popup({
    camera: p.camera, title: test ? `Test: ${p.title}` : p.title, stream: streamUrl(p.camera),
    still: s?.attributes.entity_picture ? home.url + s.attributes.entity_picture : null, sound: domain(p.when) === 'event',
  })
}

// ---- tiles ----
function makeTile(id) {
  const isCamera = domain(id) === 'camera'
  const toggle = el('button', { className: 'toggle', onclick: () => activate(id) })
  const label = el('b'), text = el('span')
  const body = el('button', { className: 'body', onclick: () => openDetail(id) }, label, text)
  const node = el('article', { className: 'tile' + (isCamera ? ' camera' : '') })
  if (isCamera) node.append(picture(id))
  else node.append(toggle)
  node.append(body)
  const t = { id, node, toggle, label, text, icon: '' }
  updateTile(t)
  return t
}
function updateTile(t) {
  const v = look(t.id), name = nameOf(t.id)
  t.node.dataset.kind = v.kind
  t.node.classList.toggle('on', v.on)
  t.node.classList.toggle('alert', v.alert)
  t.node.classList.toggle('gone', v.icon === 'alert')
  t.label.textContent = name
  t.text.textContent = v.text
  if (t.icon !== v.icon) { t.toggle.replaceChildren(icon(v.icon)); t.icon = v.icon }
  t.toggle.disabled = !v.action
  t.toggle.setAttribute('aria-label', v.action ? `${name}: ${v.text}. ${v.action.confirm ? 'Open controls' : 'Toggle'}` : name)
  if (domain(t.id) === 'camera') still(t.node.querySelector('img'), t.id)
}

// One <img> per camera, moved between views, so the last picture shows at once.
const pictures = new Map()
function picture(id) {
  if (!pictures.has(id)) pictures.set(id, el('img', { alt: '' }))
  return pictures.get(id)
}
function still(img, id) {
  const path = states.get(id)?.attributes.entity_picture
  if (!path || states.get(id).state === 'unavailable') { delete img.dataset.path; return img.removeAttribute('src') }
  if (img.dataset.path === path) return
  img.dataset.path = path
  img.src = home.url + path
}
// Cameras: a new still every 10 seconds, only while someone can see it.
setInterval(() => {
  if (document.hidden) return
  for (const t of tiles) {
    const img = t.node.querySelector('img')
    if (img?.dataset.path) img.src = `${home.url}${img.dataset.path}&t=${Date.now()}`
  }
}, 10000)

// ---- views ----
const grid = (ids) => {
  const rows = [ids.filter((id) => domain(id) !== 'camera'), ids.filter((id) => domain(id) === 'camera')].filter((r) => r.length)
  return el('div', {}, ...rows.map((row) => {
    const made = row.map(makeTile)
    tiles.push(...made)
    return el('div', { className: 'grid' }, ...made.map((t) => t.node))
  }))
}
const section = (title, ids) => el('section', {}, el('h2', { textContent: title }), grid(ids))
const inCategory = (c) => allIds().filter((id) => c.kinds.includes(look(id).kind))

function drawNav() {
  const go = (key) => () => { view = key; render(); $('main').scrollTop = 0 }
  const link = (key, name, iconName) => {
    const b = el('button', { onclick: go(key) }, ...(iconName ? [icon(iconName)] : []), name)
    if (view === key || (view === 'rooms' && key === 'settings')) b.setAttribute('aria-current', 'page')
    return b
  }
  const settings = link('settings', 'Settings', 'settings')
  settings.onclick = openSettings
  settings.classList.add('last')
  $('nav').replaceChildren(
    link('home', 'Home', 'home'),
    ...(loaded ? [
      ...CATEGORIES.filter((c) => inCategory(c).length).map((c) => link(c.key, c.name, c.icon)),
      el('h2', { textContent: 'Rooms' }),
      ...rooms.map((r) => link('room:' + r.name, r.name)),
    ] : []),
    settings,
  )
}

function render() {
  drawNav()
  tiles = []
  page = null
  if (!loaded) return $('main').replaceChildren()
  const room = rooms.find((r) => view === 'room:' + r.name)
  const category = CATEGORIES.find((c) => c.key === view)
  const parts = []
  if (room) parts.push(el('header', {}, el('h1', { textContent: room.name }), el('button', { className: 'edit', textContent: 'Edit', onclick: () => openRooms(room.name) })), grid(room.items.map((i) => i.id)))
  else if (category) {
    const ids = new Set(inCategory(category))
    parts.push(el('h1', { textContent: category.name }))
    for (const r of rooms) {
      const mine = r.items.map((i) => i.id).filter((id) => ids.has(id))
      if (mine.length) parts.push(section(r.name, mine))
    }
  } else {
    parts.push(el('h1', { textContent: 'Home' }), el('div', { id: 'chips' }))
    const pinned = favorites.filter((id) => names.has(id) || states.has(id))
    if (pinned.length) parts.push(section('Favorites', pinned))
    const cameras = allIds().filter((id) => domain(id) === 'camera')
    if (cameras.length) parts.push(section('Cameras', cameras))
    for (const r of rooms) {
      const ids = r.items.map((i) => i.id).filter((id) => domain(id) !== 'camera')
      if (ids.length) parts.push(section(r.name, ids))
    }
  }
  $('main').replaceChildren(...parts)
  updateSummary()
}

function refresh(changed) {
  for (const t of tiles) if (changed.has(t.id)) updateTile(t)
  if (detailId && changed.has(detailId)) drawDetail()
}

function updateSummary() {
  const summary = CATEGORIES.map((c) => ({ c, ids: inCategory(c) })).filter((x) => x.ids.length).map(({ c, ids }) => {
    const list = ids.map((id) => ({ id, name: nameOf(id), view: look(id) }))
    return { c, text: summarize(c.key, list), alert: list.some((t) => t.view.alert) }
  })
  $('chips')?.replaceChildren(...summary.map(({ c, text, alert }) => {
    const b = el('button', { className: 'chip' + (alert ? ' alert' : ''), onclick: () => { view = c.key; render() } }, icon(c.icon), el('b', { textContent: c.name }), el('span', { textContent: text }))
    b.dataset.kind = c.kinds[0]
    return b
  }))
  const find = (key) => summary.find((x) => x.c.key === key)
  window.api.tray({
    summary: [find('lights') && `Lights: ${find('lights').text}`, find('security')?.text].filter(Boolean).join(' · ') || 'Connected',
    // Anything that needs a confirmation stays out of the one-click tray menu.
    items: favorites.map((id) => ({ id, name: nameOf(id), v: look(id) })).filter(({ v }) => v.action ? !v.action.confirm : v.icon === 'alert')
      .map(({ id, name, v }) => ({ id, name, on: v.on, enabled: !!v.action })),
  })
}

// ---- detail ----
let live = null // the running camera view, kept while the dialog is redrawn
function openDetail(id) {
  detailId = id
  drawDetail(true)
  $('detail').showModal()
}
function drawDetail(fresh = false) {
  const box = $('detail'), id = detailId, s = states.get(id), v = look(id)
  // Do not pull a slider out from under a hand, or restart a live picture.
  if (!fresh && (box.querySelector('input:active') || domain(id) === 'camera')) return
  const focus = box.contains(document.activeElement) ? document.activeElement.dataset.key : null
  const pinned = favorites.includes(id)
  const button = (key, props, ...children) => { const b = el('button', props, ...children); b.dataset.key = key; return b }
  const pin = button('pin', { className: 'round', title: pinned ? 'Unpin' : 'Pin to Favorites and the tray', onclick: () => {
    favorites = pinned ? favorites.filter((f) => f !== id) : [...favorites, id]
    window.api.saveFavorites(favorites)
    drawDetail(true)
    render()
  } }, icon(pinned ? 'star' : 'starOutline'))
  pin.setAttribute('aria-pressed', pinned)
  const close = button('close', { className: 'round', title: 'Close', onclick: () => box.close() }, icon('close'))
  const parts = [el('header', {}, el('div', {}, el('h2', { id: 'detail-name', textContent: nameOf(id) }), el('p', { textContent: v.kind === 'camera' && s?.state !== 'unavailable' ? 'Live' : v.text })), pin, close)]
  if (domain(id) === 'camera' && streamUrl(id)) {
    if (live?.id !== id) live = liveView(home, id, { still: pictures.get(id)?.src || null, mjpeg: streamUrl(id), label: `Live view of ${nameOf(id)}` })
    parts.push(live.box)
  }
  for (const c of controls(id, s)) parts.push(control(id, c, button))
  if (v.action) {
    const verb = { turn_on: 'Turn on', turn_off: 'Turn off', open_cover: 'Open', close_cover: 'Close', lock: 'Lock', unlock: 'Unlock', open_valve: 'Turn on water', close_valve: 'Turn off water' }[v.action.service.split('.')[1]]
    const main = button('main', { className: 'main', textContent: verb })
    main.onclick = () => {
      if (v.action.confirm && !main.classList.contains('sure')) {
        main.classList.add('sure')
        main.textContent = `${v.action.confirm} Click again`
        return
      }
      send(id, v.action.service, v.action.data)
      if (v.action.confirm) box.close()
    }
    parts.push(main)
  }
  box.dataset.kind = v.kind
  box.replaceChildren(...parts)
  live?.box.querySelector('video')?.play().catch(() => {}) // moving a video pauses it
  if (focus) box.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus()
}
function control(id, c, button) {
  const act = (value) => send(id, c.service, c.data(value))
  const row = el('div', { className: 'control' })
  if (c.type === 'slider') {
    const out = el('output', { textContent: c.value + c.unit })
    const input = el('input', { type: 'range', min: c.min, max: c.max, step: c.step ?? 1 })
    input.value = c.value
    input.dataset.key = c.label
    input.oninput = () => { out.textContent = Math.round(input.value) + c.unit }
    input.onchange = () => act(Number(input.value))
    row.append(el('label', {}, el('span', { textContent: c.label }), out, input))
  } else if (c.type === 'stepper') {
    const step = (sign) => { const n = c.value + sign * c.step; if (n >= (c.min ?? -Infinity) && n <= (c.max ?? Infinity)) act(n) }
    const less = button(c.label + '-', { className: 'round', textContent: '−', onclick: () => step(-1) })
    const more = button(c.label + '+', { className: 'round', textContent: '+', onclick: () => step(1) })
    less.setAttribute('aria-label', `${c.label}: lower`)
    more.setAttribute('aria-label', `${c.label}: raise`)
    row.append(el('span', { textContent: c.label }), less, el('output', { className: 'big', textContent: c.value + c.unit }), more)
  } else {
    row.append(el('span', { textContent: c.label }), ...c.options.map(([value, label]) => {
      const b = button(c.label + value, { className: 'choice', textContent: label, onclick: () => act(value) })
      b.setAttribute('aria-pressed', value === c.value)
      return b
    }))
  }
  return row
}
$('detail').addEventListener('close', () => { detailId = null; live?.stop(); live = null; $('detail').replaceChildren() })
$('detail').addEventListener('click', (e) => { if (e.target === $('detail')) $('detail').close() })

// ---- start ----
$('signin').onsubmit = async (e) => {
  e.preventDefault()
  $('signin-error').textContent = ''
  const { error } = await window.api.signIn($('address').value.trim())
  if (error) { $('signin-error').textContent = error; return }
  $('signin').hidden = true
  document.body.classList.remove('signed-out')
  home.connect()
}
window.api.onToggle((id) => { const { action } = look(id); if (action && !action.confirm) send(id, action.service, action.data) })
window.api.onOpenCamera((id) => { if ($('detail').open) $('detail').close(); openDetail(id) })
window.api.onTestPopup(() => popups.length && popUp(popups[0], true))
const config = await window.api.config()
favorites = config.favorites
popups = config.popups
canRestore = config.canRestore
if (config.rooms?.length) {
  custom = true
  setLayout(config.rooms)
}
drawNav() // Settings can be reached even when Home Assistant cannot
home.connect()
