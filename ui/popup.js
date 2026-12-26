import { Home } from './ha.js'
import { liveView } from './live.js'

const p = JSON.parse(decodeURIComponent(location.hash.slice(1)))
document.title = p.title
document.querySelector('h1').textContent = p.title
document.getElementById('none').hidden = !!(p.still || p.stream)
document.querySelector('.open').onclick = () => window.api.openCamera()
document.querySelector('.round').onclick = () => window.close()

// Its own connection: a video session cannot be handed from one window to another.
let view
const show = () => { view?.stop(); view?.box.remove(); view = liveView(home, p.camera, { still: p.still, mjpeg: p.stream, label: 'Live view' }); document.body.append(view.box) }
const home = new Home({ status() {}, signedOut() {}, ready: async () => show() })
home.connect()
