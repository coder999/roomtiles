// Live camera picture: WebRTC video when Home Assistant offers it, otherwise its slow (about 2 a second) picture stream.
const node = (tag, props) => Object.assign(document.createElement(tag), props)

/** -> { id, box, stop() }. still and mjpeg are URLs or null. */
export function liveView(home, id, { still, mjpeg, label }) {
  const box = node('div', { className: 'live' })
  if (still) box.append(node('img', { src: still, alt: '' })) // shows until the video starts
  let pc, sub, timer, stopped = false, fell = false

  const end = () => { clearTimeout(timer); sub?.stop(); pc?.close(); pc = sub = null }
  const fallBack = (why) => {
    if (stopped || fell) return
    fell = true
    console.info(`${id}: no WebRTC (${why})`)
    end()
    box.querySelector('video')?.remove()
    if (mjpeg) box.append(node('img', { src: mjpeg, alt: label }))
  }

  async function start() {
    const { frontend_stream_types: types } = await home.send({ type: 'camera/capabilities', entity_id: id })
    if (stopped) return
    if (!types.includes('web_rtc')) return fallBack('not offered')
    const { configuration } = await home.send({ type: 'camera/webrtc/get_client_config', entity_id: id })
    if (stopped) return
    pc = new RTCPeerConnection(configuration)
    const video = node('video', { autoplay: true, muted: true, playsInline: true })
    video.setAttribute('aria-label', label)
    const stream = new MediaStream()
    video.srcObject = stream
    video.onplaying = () => clearTimeout(timer)
    box.append(video)
    pc.addTransceiver('video', { direction: 'recvonly' })
    pc.addTransceiver('audio', { direction: 'recvonly' })
    pc.ontrack = ({ track }) => stream.addTrack(track)
    pc.onconnectionstatechange = () => { if (pc?.connectionState === 'failed') fallBack('connection failed') }
    let session
    const waiting = []
    const candidate = (c) => home.send({ type: 'camera/webrtc/candidate', entity_id: id, session_id: session, candidate: c }).catch(() => {})
    pc.onicecandidate = ({ candidate: c }) => { if (c?.candidate) session ? candidate(c.toJSON()) : waiting.push(c.toJSON()) }
    await pc.setLocalDescription()
    if (stopped) return
    const early = []
    sub = home.subscribe({ type: 'camera/webrtc/offer', entity_id: id, offer: pc.localDescription.sdp }, async (m) => {
      if (!pc) return
      if (m.type === 'session') { session = m.session_id; waiting.splice(0).forEach(candidate) }
      else if (m.type === 'answer') {
        await pc.setRemoteDescription({ type: 'answer', sdp: m.answer })
        for (const c of early.splice(0)) await pc?.addIceCandidate(c)
      } else if (m.type === 'candidate') pc.remoteDescription ? await pc.addIceCandidate(m.candidate) : early.push(m.candidate)
      else if (m.type === 'error') fallBack(m.message)
    })
    await sub.done
  }
  timer = setTimeout(() => fallBack('too slow'), 8000)
  start().catch((e) => fallBack(e.message))
  return { id, box, stop() { stopped = true; end() } }
}
