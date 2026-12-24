'use strict'
const { ipcRenderer } = require('electron')

// The receipt is a one-way display. No API or resource URL is exposed to
// page scripts. Reset both the canvas backing store and label on dismissal.
if (process.sandboxed && process.contextIsolated && process.isMainFrame &&
    location.href === 'teleos-lab://home/notice.html') {
  window.addEventListener('DOMContentLoaded', () => {
    const card = document.querySelector('div')
    const label = document.querySelector('p')
    const canvas = document.querySelector('canvas')
    let shutter
    ipcRenderer.on('notice:view', (_, info) => {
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
      card.className = info.kind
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
    })
  }, { once: true })
}
