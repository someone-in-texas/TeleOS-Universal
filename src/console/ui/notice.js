'use strict'

let shutter
function showNotice(text, success, sound, hint) {
  const label = document.querySelector('p')
  label.textContent = text
  label.classList.toggle('error', !success)
  label.classList.toggle('hint', hint)
  if (sound) {
    shutter ||= new Audio('Audio/capture.m4a')
    shutter.volume = .39
    shutter.currentTime = 0
    shutter.play().catch(() => {})
  }
}
