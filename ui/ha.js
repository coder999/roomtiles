// Home Assistant WebSocket connection that keeps itself alive.
export class Home {
  #ws; #id = 0; #waiting = new Map(); #retry = 0; #timer; #beat; #stopped = false
  url = ''
  constructor(handlers) { this.on = handlers } // { ready, status, signedOut }

  async connect() {
    clearTimeout(this.#timer)
    this.#stopped = false
    const s = await window.api.session()
    if (this.#stopped) return
    if (s.signedOut) return this.on.signedOut(s.url, s.locked)
    if (s.error) return this.#again()
    this.url = s.url
    const ws = this.#ws = new WebSocket(s.url.replace(/^http/, 'ws') + '/api/websocket')
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data)
      if (m.type === 'auth_required') return ws.send(JSON.stringify({ type: 'auth', access_token: s.token }))
      if (m.type === 'auth_invalid') { this.stop(); return this.on.signedOut(s.url) }
      if (m.type === 'auth_ok') {
        this.#retry = 0
        this.#beat = setInterval(() => this.#ping(), 30000)
        this.on.status(true)
        return this.on.ready().catch((e) => { console.error(e); ws.close() })
      }
      const w = this.#waiting.get(m.id)
      if (!w) return
      if (m.type === 'event') return w.event?.(m.event)
      // A pong has no success field; a finished subscription request stays registered for its events.
      if (!w.event || m.success === false) this.#waiting.delete(m.id)
      m.success === false ? w.reject(new Error(m.error?.message ?? 'Home Assistant refused')) : w.resolve(m.result)
    }
    ws.onclose = () => { if (ws === this.#ws) this.#drop() }
  }

  stop() { this.#stopped = true; clearTimeout(this.#timer); const ws = this.#ws; this.#ws = null; this.#fail(); ws?.close() }

  // After sleep a dead socket can look open for minutes; an unanswered ping closes it.
  #ping() {
    const ws = this.#ws
    const late = setTimeout(() => { if (ws === this.#ws) { this.#drop(); ws.close() } }, 10000)
    this.send({ type: 'ping' }).then(() => clearTimeout(late), () => clearTimeout(late))
  }
  #fail() { clearInterval(this.#beat); for (const w of this.#waiting.values()) w.reject(new Error('Connection lost')); this.#waiting.clear() }
  #drop() { this.#ws = null; this.#fail(); if (!this.#stopped) this.#again() }
  #again() { this.on.status(false); this.#timer = setTimeout(() => this.connect(), Math.min(30000, 1000 * 2 ** this.#retry++)) }

  send(message, event) {
    return new Promise((resolve, reject) => {
      if (this.#ws?.readyState !== WebSocket.OPEN) return reject(new Error('Not connected'))
      const id = ++this.#id
      this.#waiting.set(id, { resolve, reject, event })
      this.#ws.send(JSON.stringify({ id, ...message }))
    })
  }
  /** For messages that keep sending events: { done, stop() }. */
  subscribe(message, event) {
    const done = this.send(message, event), id = this.#id, ws = this.#ws
    return { done, stop: () => { if (ws && ws === this.#ws && this.#waiting.delete(id)) this.send({ type: 'unsubscribe_events', subscription: id }).catch(() => {}) } }
  }
  call(service, entity_id, service_data = {}) {
    const [domain, name] = service.split('.')
    return this.send({ type: 'call_service', domain, service: name, service_data, target: { entity_id } })
  }
}
