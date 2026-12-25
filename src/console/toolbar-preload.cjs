'use strict'
const { ipcRenderer } = require('electron')

// Only a trusted click on a fixed control in this isolated host document
// can request an action. No general interface is installed on the page.
if (process.sandboxed && process.contextIsolated && process.isMainFrame &&
    location.href === 'teleos-lab://home/toolbar.html') {
  window.addEventListener('DOMContentLoaded', () => {
    const find = name => document.querySelector(name)
    const nav = find('nav')
    const home = find('#home')
    const sounds = new Map()
    ipcRenderer.on('toolbar:cue', (_, name) => {
      if (name !== 'launch' && name !== 'select') return
      if (!sounds.has(name)) sounds.set(name, new Audio('Audio/' + name + '.m4a'))
      const cue = sounds.get(name)
      cue.volume = .39
      cue.currentTime = 0
      cue.play().catch(() => {})
    })
    let generation
    ipcRenderer.on('toolbar:view', (_, number, state) => {
      generation = number
      const reader = state.mode === 'reader'
      nav.className = state.mode
      nav.setAttribute('aria-label', reader ? 'Developer Log controls' : 'Console')
      nav.hidden = false
      home.title = reader ? 'Return to Home' : 'Suspend game and open Home (' + state.hint + ')'
      home.setAttribute('aria-label', home.title)
      find('kbd').hidden = reader
      find('kbd').textContent = reader ? '' : state.hint
      find('#back').hidden = !reader || !state.history
      find('strong').hidden = !reader
      find('strong').textContent = reader ? state.title + '  ·  Developer Log' : ''
      find('span').hidden = !reader || !state.loading
      find('#reload').hidden = !reader
      find('#play').hidden = !reader
      const label = state.resume ? 'Resume' : 'Play'
      find('#play').textContent = '▶  ' + label
      find('#play').setAttribute('aria-label', label)
    })
    ipcRenderer.on('toolbar:focus', (_, number, enter) => {
      if (generation !== number || nav.className !== 'reader' || nav.hidden) return
      if (enter) home.focus({ preventScroll: true, focusVisible: true })
      else if (nav.contains(document.activeElement)) document.activeElement.blur()
    })
    nav.addEventListener('click', event => {
      const button = event.target.closest('button')
      if (event.isTrusted && event.button === 0 && generation && button && !button.hidden && !nav.hidden) {
        ipcRenderer.send('toolbar:action', generation, button.id)
      }
    })
  }, { once: true })
}
