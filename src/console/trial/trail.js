'use strict'

// The check uses the public game bridge. There is no file picker or network.
const statusLine = document.querySelector('#status')
const button = document.querySelector('#star')
const canvas = document.querySelector('canvas')
const context = canvas.getContext('2d')
const state = { stars: 0, canvas: false, saved: false, paused: false, resumed: false, failed: false }
let waiting = false

function paint() {
  if (!context) return
  const c = context
  const points = [[186, 140], [420, 72], [654, 140]]
  c.clearRect(0, 0, canvas.width, canvas.height)
  c.fillStyle = '#b6f3ff'
  for (let i = 1; i < 68; i++) {
    const r = i % 3 + 1
    c.fillRect(i * 677 % 830, i * i * 73 % 231, r, r)
  }
  c.beginPath()
  for (const [x, y] of points) c.lineTo(x, y)
  c.strokeStyle = '#9ec6ff'
  c.lineWidth = 4
  c.setLineDash([5, 11])
  c.stroke()
  c.setLineDash([])
  points.forEach(([x, y], n) => {
    const lit = n < state.stars
    c.save()
    c.translate(x, y)
    c.beginPath()
    for (let i = 0; i < 10; i++) {
      const angle = Math.PI * i / 5
      const radius = i % 2 ? 28 : 60
      c.lineTo(Math.sin(angle) * radius, -Math.cos(angle) * radius)
    }
    c.closePath()
    c.shadowColor = '#f7c452'
    c.shadowBlur = lit ? 22 : 0
    c.fillStyle = lit ? '#ffe487' : '#202454'
    c.fill()
    c.shadowBlur = 0
    c.strokeStyle = lit ? '#fff5c8' : '#b6ccff'
    c.stroke()
    c.restore()
  })
  const [r, g, b, a] = c.getImageData(186, 140, 1, 1).data
  state.canvas = a === 255 && (state.stars ? r === 255 && g === 228 && b === 135 : r === 32 && g === 36 && b === 84)
}

function promptStep(message, label) {
  statusLine.textContent = message
  button.textContent = label
  button.disabled = false
  button.focus()
  waiting = false
}

function failed() {
  state.failed = true
  promptStep('The temporary save could not be verified.', 'Return to results')
}

async function collect() {
  if (waiting) return
  if (state.failed || state.stars === 2 && !state.resumed || state.stars === 3) return TeleOS.home()
  waiting = true
  button.disabled = true
  try {
    const saves = TeleOS.saves
    const { token, entry } = await saves.read(1)
    if (state.stars ? entry?.payload?.stars !== state.stars : entry !== null) throw new Error()
    const stars = state.stars + 1
    await saves.write({ slot: 1, token, label: 'Star Trail', payload: { stars } })
    if ((await saves.read(1)).entry?.payload?.stars !== stars) throw new Error()
    state.stars = stars
    state.saved = true
    paint()
    if (stars === 1) promptStep('One star saved in memory. Keep going.', 'Light the second star')
    if (stars === 2) promptStep('Two stars saved. Go Home, then choose Resume.', 'Go Home')
    if (stars === 3) promptStep('All three stars are lit. Your temporary save worked.', 'Finish game')
  } catch { failed() }
}

button.addEventListener('click', collect)
window.addEventListener('keydown', event => {
  if (!['Enter', ' '].includes(event.key)) return
  event.preventDefault()
  if (!event.repeat) button.click()
})
window.addEventListener('teleos:suspend', () => { state.paused = true })
window.addEventListener('teleos:resume', () => {
  if (state.paused && state.stars === 2 && !state.failed) {
    state.resumed = true
    promptStep('Two stars restored. Light the last star.', 'Light the third star')
  }
})
paint()
promptStep('Light three stars with a short break at Home.', 'Light the first star')
