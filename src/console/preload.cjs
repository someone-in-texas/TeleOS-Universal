'use strict'
const { contextBridge, ipcRenderer } = require('electron')

if (process.sandboxed && process.contextIsolated && process.isMainFrame && location.href === 'teleos-lab://home/index.html') {
  let started = false
  contextBridge.exposeInMainWorld('consoleMenu', {
    start(render, report) {
      if (started || typeof render !== 'function' || typeof report !== 'function') return
      started = true
      let waiting
      ipcRenderer.on('console:view', (_, state, cue) => {
        render(state, cue)
        const id = state.foreground && state.panel?.key === 'packagePad' && state.panel.padReady
        if (waiting === id) return
        waiting = id
        // Start the arming interval only after Home has painted the
        // new prompt. A stale frame cannot arm a replacement.
        if (id) requestAnimationFrame(() => requestAnimationFrame(() => {
          if (waiting === id) ipcRenderer.send('console:action', 'padReady-' + id)
        }))
      })
      ipcRenderer.on('console:tester', (_, state) => report(state))
      ipcRenderer.send('console:action', 'ready')
    },
    press(key) {
      if (started && typeof key === 'string' && !key.startsWith('padReady-') &&
          /^[A-Za-z][a-zA-Z0-9-]{0,47}$/.test(key)) {
        ipcRenderer.send('console:action', key)
      }
    }
  })
}
