'use strict'
const { ipcRenderer } = require('electron')

// The receipt is a one-way display. No API or resource URL is exposed to
// page scripts. Reset both the canvas backing store and label on dismissal.
const single = location.href === 'teleos-lab://home/notice.html'
const home = location.href === 'teleos-lab://home/index.html'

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
  let shutter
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
    card.hidden = !info
    label.textContent = info?.text || ''
    if (!info) return
    card.dataset.kind = info.kind
    card.classList.toggle('error', !info.success)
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
    const cards = new Map()
    ipcRenderer.on('notice:home', (_, kind, info) => {
      if (!['capture', 'player', 'power'].includes(kind)) return
      if (!cards.has(kind)) cards.set(kind, receipt(parent))
      cards.get(kind)(info)
    })
    let pending = 0
    ipcRenderer.on('notice:capturing', (_, active) => {
      pending = Math.max(0, pending + (active ? 1 : -1))
      parent.classList.toggle('capturing', pending > 0)
    })
  }, { once: true })
}
