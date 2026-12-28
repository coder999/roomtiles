// The page that edits rooms and tiles. Every change is saved at once.
import { el } from './dom.js'
import { supported } from './model.js'

/** app: { layout, open (a room name), all (get_states, or null while not connected), custom, canRestore, save(layout), reset(), restore(), back() } */
export function roomsPage(app) {
  const page = el('div', { className: 'settings rooms' },
    el('header', {}, el('h1', { textContent: 'Rooms and tiles' }), el('button', { textContent: 'Done', onclick: () => app.back() })))
  const done = { page, update() {} }
  if (!app.all) { page.append(el('div', { className: 'card' }, el('p', { textContent: 'You can edit rooms once Roomtiles is connected.' }))); return done }

  const states = new Map(app.all.map((s) => [s.entity_id, s]))
  const nameOf = (id) => states.get(id)?.attributes.friendly_name ?? id
  const rooms = app.layout.map((r) => ({ ...r, items: r.items.map((i) => ({ ...i })) }))
  const open = new Set(rooms.filter((r) => r.name === app.open))
  const list = el('div'), options = el('datalist', { id: 'more-tiles' })
  const free = new Map() // what the "Add a tile" box shows -> entity id
  let focus = null // { of: a room or tile, what }: where the keyboard goes after a redraw

  const save = () => app.save(rooms)
  const change = (of, what) => { focus = { of, what }; save(); draw() }
  const uniqueName = (name, room) => {
    const taken = new Set(rooms.filter((r) => r !== room).map((r) => r.name))
    let n = name
    for (let i = 2; taken.has(n); i++) n = `${name} ${i}`
    return n
  }
  const button = (of, what, label, textContent, props) => {
    const b = el('button', { className: 'round', textContent, title: label, ...props })
    b.setAttribute('aria-label', label)
    b.dataset.what = what
    if (focus?.of === of && focus.what === what) b.dataset.focus = ''
    return b
  }
  const arrows = (array, one, name) => {
    const at = array.indexOf(one)
    const move = (to, what) => () => { array.splice(at, 1); array.splice(to, 0, one); change(one, what) }
    return [
      button(one, 'up', `Move ${name} up`, '↑', { disabled: at === 0, onclick: move(at - 1, 'up') }),
      button(one, 'down', `Move ${name} down`, '↓', { disabled: at === array.length - 1, onclick: move(at + 1, 'down') }),
    ]
  }
  const shown = (one, name) => {
    const box = el('input', { type: 'checkbox', checked: !one.hidden, onchange: () => { box.checked ? delete one.hidden : one.hidden = true; save(); box.closest('.item, summary').classList.toggle('off', !!one.hidden) } })
    box.setAttribute('aria-label', `Show ${name}`)
    return el('label', { className: 'show' }, box, 'Show')
  }

  const tileRow = (room, item) => {
    const name = item.name ?? nameOf(item.id)
    const input = el('input', { value: item.name ?? '', placeholder: nameOf(item.id), maxLength: 80, title: item.id, onchange: () => { const v = input.value.trim(); v ? item.name = v : delete item.name; save() } })
    input.setAttribute('aria-label', `Name of ${name}`)
    const where = el('select', { onchange: () => {
      room.items.splice(room.items.indexOf(item), 1)
      rooms[where.value].items.push(item)
      change(room, 'summary')
    } }, ...rooms.map((r, i) => el('option', { value: i, textContent: r.name })))
    where.value = rooms.indexOf(room)
    where.setAttribute('aria-label', `Room of ${name}`)
    return el('div', { className: 'item' + (item.hidden ? ' off' : '') }, input, where, ...arrows(room.items, item, name), shown(item, name))
  }
  const roomBox = (room) => {
    const title = el('b', { textContent: room.name })
    const count = el('small', { textContent: `${room.items.length} ${room.items.length === 1 ? 'tile' : 'tiles'}` })
    const summary = el('summary', { className: room.hidden ? 'off' : '' }, el('span', {}, title, count), ...arrows(rooms, room, room.name), shown(room, room.name))
    summary.dataset.what = 'summary'
    if (focus?.of === room && focus.what === 'summary') summary.dataset.focus = ''
    const box = el('details', { open: open.has(room), ontoggle: () => { box.open ? open.add(room) : open.delete(room) } }, summary)
    const rename = el('input', { value: room.name, maxLength: 60, onchange: () => {
      room.name = rename.value = uniqueName(rename.value.trim() || room.name, room)
      save()
      // In place: a redraw here would swallow the click that ended the typing.
      title.textContent = room.name
      for (const o of list.querySelectorAll(`option[value="${rooms.indexOf(room)}"]`)) o.textContent = room.name
    } })
    if (focus?.of === room && focus.what === 'name') rename.dataset.focus = ''
    const add = el('input', { placeholder: 'Type a name to add a tile', onchange: () => {
      const id = free.get(add.value)
      if (!id) return
      room.items.push({ id })
      change(room, 'add')
    } })
    add.setAttribute('list', 'more-tiles')
    add.setAttribute('aria-label', `Add a tile to ${room.name}`)
    if (focus?.of === room && focus.what === 'add') add.dataset.focus = ''
    box.append(
      el('label', { className: 'row' }, el('span', { textContent: 'Room name' }), rename),
      ...room.items.map((i) => tileRow(room, i)),
      el('div', { className: 'buttons' }, add, ...(room.items.length ? [] : [el('button', { textContent: 'Delete this room', onclick: () => { rooms.splice(rooms.indexOf(room), 1); save(); draw() } })])))
    return box
  }
  const draw = () => {
    const used = new Set(rooms.flatMap((r) => r.items.map((i) => i.id)))
    free.clear()
    for (const s of app.all) if (!used.has(s.entity_id) && supported(s.entity_id, s)) free.set(`${nameOf(s.entity_id)} · ${s.entity_id}`, s.entity_id)
    options.replaceChildren(...[...free.keys()].sort().map((value) => el('option', { value })))
    list.replaceChildren(...rooms.map(roomBox))
    const target = list.querySelector('[data-focus]')
    // At the top or bottom that arrow is off, so the other one takes the keyboard.
    ;(target?.disabled ? target.parentElement.querySelector('button.round:not(:disabled)') : target)?.focus()
    focus = null
  }
  draw()

  const addRoom = el('button', { textContent: 'Add a room', onclick: () => {
    const room = { name: uniqueName('New room'), items: [] }
    rooms.push(room)
    open.add(room)
    focus = { of: room, what: 'name' }
    draw() // saved with its name or its first tile
    document.activeElement.select?.()
  } })
  const buttons = el('div', { className: 'buttons' }, addRoom)
  if (app.custom) {
    const reset = el('button', { textContent: 'Use my Home Assistant areas instead', onclick: () => {
      if (reset.classList.contains('sure')) return app.reset()
      reset.classList.add('sure')
      reset.textContent = 'Replace this layout? Click again'
    } })
    buttons.append(reset)
  } else if (app.canRestore) buttons.append(el('button', { textContent: 'Bring back my earlier layout', onclick: () => app.restore() }))
  page.append(
    el('p', { textContent: app.custom ? 'Changes are saved at once. They change Roomtiles only, not Home Assistant.' : 'These are your Home Assistant areas. After your first change here, Roomtiles keeps its own layout, and you add new devices to it yourself.' }),
    el('div', { className: 'card' }, list, buttons), options)
  return done
}
