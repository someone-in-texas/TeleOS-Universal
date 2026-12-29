'use strict'
const { ipcRenderer } = require('electron')

// The receipt is a one-way display. No API or resource URL is exposed to
// page scripts. Reset both the canvas backing store and label on dismissal.
const single = location.href === 'teleos-lab://home/notice.html'
const home = location.href === 'teleos-lab://home/index.html'

function symbol(kind) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('viewBox', kind === 'check' ? '0 0 36 36' : '0 0 48 36')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('fill-rule', 'evenodd')
  const shapes = {
    check: 'M18 0a18 18 0 1 1 0 36 18 18 0 1 1 0-36Z M7 18l3-3 5 5 10-11 3 3-13 14Z',
    computer: 'M8 5h32v23H8z M3 31h42',
    battery: 'M6 7h31q4 0 4 4v14q0 4-4 4H6q-4 0-4-4V11q0-4 4-4Z M46 15v6',
    pad: 'M15 2h18Q42 2 44 14l3 13C48 35 41 38 36 32l-6-7H18l-6 7C7 38 0 35 1 27l3-13Q6 2 15 2Z ' +
      'M12 8v5H7v3h5v5h3v-5h5v-3h-5V8Z M32 15a2.5 2.5 0 1 0 .01 0 M38 9a2.5 2.5 0 1 0 .01 0',
    home: 'M3 17L24 1l21 16-3 4-4-3v16H28V23h-8v11H10V18l-4 3Z'
  }
  path.setAttribute('d', shapes[kind])
  svg.append(path)
  return svg
}

function hint(card, label, info) {
  const player = info.kind === 'player'
  const seated = Number.isInteger(info.seat) && info.seat >= 0 && info.seat < 4
  const mark = document.createElement('div')
  mark.className = 'hintMark'
  mark.append(symbol(info.kind === 'save' ? 'check' : player ? 'pad' : seated ? 'battery' : 'computer'))
  if (seated) {
    mark.dataset.seat = info.seat
    const lights = document.createElement('span')
    lights.className = 'seatLamps'
    lights.setAttribute('role', 'img')
    lights.setAttribute('aria-label', info.seat ? (info.seat + 1) + ' player lights' : 'One player light')
    for (let i = 0; i < 4; i++) {
      const light = document.createElement('i')
      if (i <= info.seat) light.className = 'on'
      lights.append(light)
    }
    mark.append(lights)
  }
  const title = document.createElement('strong')
  title.textContent = info.text
  const detail = document.createElement('span')
  if (player) detail.append(symbol('home'))
  detail.append(info.detail)
  card.insertBefore(mark, label)
  label.replaceChildren(title, ' ', detail)
}

// System fonts can have different advances even at the same size.
// Fit both lines at the largest readable size and restore it on resize.
function fitHint(label) {
  for (const size of ['100%', '94%', '88%', '82%']) {
    label.style.fontSize = size
    if (label.scrollWidth <= label.clientWidth) break
  }
}

// Orca can ignore live regions after returning to a previously detached
// document. Announce both lines together, once per host notice.
function announceHint(info) {
  if (!['power', 'save'].includes(info?.kind) || typeof info.announce !== 'boolean' ||
      typeof document.ariaNotify !== 'function') return false
  if (!info.announce) return true
  try {
    document.ariaNotify(info.text.replace(/\s+·\s+/, ', ') + '. ' + info.detail + (info.kind === 'save' ? '.' : ''))
    return true
  } catch { return false }
}

function receipt(parent) {
  const card = document.createElement('div')
  card.className = 'receipt'
  const label = document.createElement('p')
  label.setAttribute('role', 'status')
  label.setAttribute('aria-live', 'polite')
  label.setAttribute('aria-atomic', 'true')
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  canvas.width = canvas.height = 0
  canvas.hidden = card.hidden = true
  card.append(canvas, label)
  parent.append(card)
  let shutter, resize
  return info => {
    if (info?.sound) {
      shutter ||= new Audio('Audio/capture.m4a')
      shutter.volume = .39
      shutter.currentTime = 0
      shutter.play().catch(() => {})
    }
    if (info && !info.text) return
    canvas.hidden = true
    canvas.width = canvas.height = 0
    if (info?.kind === 'power' || info?.kind === 'save') {
      const live = announceHint(info) ? 'off' : 'polite'
      card.setAttribute('aria-live', live)
      label.setAttribute('aria-live', live)
    } else if (card.dataset.kind === 'save') {
      // A screenshot can immediately replace the save on the same surface.
      card.removeAttribute('aria-live')
      label.setAttribute('aria-live', 'polite')
    }
    card.hidden = !info
    card.querySelector('.hintMark')?.remove()
    if (!info) {
      label.replaceChildren()
      return
    }
    card.dataset.kind = info.kind
    card.classList.toggle('error', !info.success)
    if (info.kind !== 'capture') {
      hint(card, label, info)
      if (!resize) {
        resize = new ResizeObserver(() => { if (!card.hidden && card.dataset.kind !== 'capture') fitHint(label) })
        resize.observe(card)
      }
      fitHint(label)
      return
    }
    label.style.removeProperty('font-size')
    label.textContent = info.text
    if (!info.preview || info.kind !== 'capture' || !info.success) return
    const { rgba, width, height } = info.preview
    if (!(rgba instanceof Uint8Array) || !Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || width > 174 || height < 1 || height > 104 || rgba.length !== 4 * width * height) return
    const pixels = new ImageData(new Uint8ClampedArray(rgba), width, height)
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return
    context.putImageData(pixels, 0, 0)
    canvas.hidden = false
  }
}

if (process.sandboxed && process.contextIsolated && process.isMainFrame && (home || single)) {
  window.addEventListener('DOMContentLoaded', () => {
    if (single) {
      const paint = receipt(document.body)
      ipcRenderer.on('notice:view', (_, info) => paint(info))
      return
    }
    const parent = document.getElementById('receipts')
    const live = document.getElementById('liveReceipts')
    const cards = new Map()
    ipcRenderer.on('notice:home', (_, kind, info) => {
      if (!['capture', 'player', 'power'].includes(kind)) return
      // Keep the power card outside the shared live region so its own
      // announcement cannot be followed by a second reading of the text.
      if (!cards.has(kind)) cards.set(kind, receipt(kind === 'power' ? parent : live))
      cards.get(kind)(info)
    })
    let pending = 0
    ipcRenderer.on('notice:capturing', (_, active) => {
      pending = Math.max(0, pending + (active ? 1 : -1))
      parent.classList.toggle('capturing', pending > 0)
    })
  }, { once: true })
}
