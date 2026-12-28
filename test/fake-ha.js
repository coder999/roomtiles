// A tiny Home Assistant: login page, tokens, registries, subscribe_entities and service calls.
import http from 'node:http'
import { WebSocketServer } from 'ws'

const PIXEL = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64')
const AREAS = { living: 'Living Room', porch: 'Porch' }
const STATES = () => ({
  'light.lamp': { s: 'off', a: { friendly_name: 'Lamp', supported_color_modes: ['brightness'] }, area: 'living' },
  'lock.front': { s: 'locked', a: { friendly_name: 'Front Door' }, area: 'porch' },
  'climate.main': { s: 'heat', a: { friendly_name: 'Thermostat', current_temperature: 69, temperature: 68, hvac_modes: ['off', 'heat'], min_temp: 45, max_temp: 90 }, area: 'living' },
  'binary_sensor.leak': { s: 'off', a: { friendly_name: 'Sink', device_class: 'moisture' }, area: 'living' },
  'switch.spare': { s: 'off', a: { friendly_name: 'Spare Plug' } },
  'event.bell': { s: '2020-01-01T00:00:00+00:00', a: { friendly_name: 'Bell', device_class: 'doorbell' }, area: 'porch' },
  'camera.yard': { s: 'idle', a: { friendly_name: 'Yard', entity_picture: '/api/camera_proxy/camera.yard?token=cam' }, area: 'porch' },
})

/** picture(entity_id) may return an SVG string for a camera. */
export async function fakeHA({ states = STATES(), areas = AREAS, picture } = {}) {
  const calls = [], sockets = new Set()
  const push = (event) => { for (const s of sockets) if (s.sub) s.send(JSON.stringify({ id: s.sub, type: 'event', event })) }
  const set = (id, s, a = {}) => { states[id].s = s; Object.assign(states[id].a, a); push({ c: { [id]: { '+': { s, a } } } }) }
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    if (url.pathname === '/auth/authorize') {
      const to = `${url.searchParams.get('redirect_uri')}?code=good&state=${url.searchParams.get('state')}`
      return res.setHeader('content-type', 'text/html').end(`<a id="ok" href="${to}">Log in</a>`)
    }
    if (url.pathname === '/auth/token') {
      let body = ''
      for await (const chunk of req) body += chunk
      const q = new URLSearchParams(body)
      const ok = q.get('code') === 'good' || q.get('refresh_token') === 'refresh'
      return res.writeHead(ok ? 200 : 400).end(JSON.stringify(ok ? { access_token: 'access', refresh_token: 'refresh' } : { error: 'invalid_grant' }))
    }
    if (url.pathname.startsWith('/api/camera_proxy') && picture) return res.setHeader('content-type', 'image/svg+xml').end(picture(url.pathname.split('/').pop()))
    if (url.pathname.startsWith('/api/camera_proxy')) return res.setHeader('content-type', 'image/gif').end(PIXEL)
    res.writeHead(404).end()
  })
  const wss = new WebSocketServer({ server, path: '/api/websocket' })
  wss.on('connection', (ws) => {
    sockets.add(ws)
    ws.on('close', () => sockets.delete(ws))
    ws.send('{"type":"auth_required"}')
    ws.on('message', (raw) => {
      const m = JSON.parse(raw)
      const ok = (result) => ws.send(JSON.stringify({ id: m.id, type: 'result', success: true, result }))
      const ids = Object.keys(states)
      if (m.type === 'auth') return ws.send(JSON.stringify({ type: m.access_token === 'access' ? 'auth_ok' : 'auth_invalid' }))
      if (m.type === 'ping') return ws.send(JSON.stringify({ id: m.id, type: 'pong' }))
      if (m.type === 'get_states') return ok(ids.map((id) => ({ entity_id: id, state: states[id].s, attributes: states[id].a })))
      if (m.type === 'config/area_registry/list') return ok(Object.entries(areas).map(([area_id, name]) => ({ area_id, name })))
      if (m.type === 'config/device_registry/list') return ok([{ id: 'dev1', area_id: 'living' }])
      if (m.type === 'config/entity_registry/list') return ok(ids.map((id) => (id === 'light.lamp' ? { entity_id: id, device_id: 'dev1' } : { entity_id: id, area_id: states[id].area })))
      if (m.type === 'subscribe_entities') {
        ws.sub = m.id
        ok(null)
        return push({ a: Object.fromEntries(m.entity_ids.filter((id) => states[id]).map((id) => [id, { s: states[id].s, a: states[id].a }])) })
      }
      if (m.type === 'camera/capabilities') return ok({ frontend_stream_types: [] })
      if (m.type === 'call_service') {
        calls.push(`${m.domain}.${m.service} ${m.target.entity_id} ${JSON.stringify(m.service_data)}`)
        ok({})
        const next = { turn_on: 'on', turn_off: 'off', lock: 'locked', unlock: 'unlocked' }[m.service]
        if (next) set(m.target.entity_id, next)
      }
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${server.address().port}`, calls, set,
    drop: () => { for (const s of sockets) s.terminate() },
    close: () => { for (const s of sockets) s.terminate(); server.closeAllConnections(); server.close() },
  }
}
