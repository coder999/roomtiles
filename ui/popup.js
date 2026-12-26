const p = JSON.parse(decodeURIComponent(location.hash.slice(1)))
document.title = p.title
document.querySelector('h1').textContent = p.title
const [still, live] = document.querySelectorAll('.live img')
if (p.still) still.src = p.still
if (p.stream) live.src = p.stream
else document.getElementById('none').hidden = false
live.onerror = () => { live.removeAttribute('src'); document.getElementById('none').hidden = still.naturalWidth > 0 }
document.querySelector('.open').onclick = () => window.api.openCamera()
document.querySelector('.round').onclick = () => window.close()
