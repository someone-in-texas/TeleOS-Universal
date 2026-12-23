'use strict'
const { contextBridge, ipcRenderer } = require('electron')

if (process.sandboxed && process.contextIsolated && process.isMainFrame && location.href === 'teleos-lab://home/index.html') {
  let started = false
  contextBridge.exposeInMainWorld('consoleMenu', {
    start(render, report) {
      if (started || typeof render !== 'function' || typeof report !== 'function') return
      started = true
      ipcRenderer.on('console:view', (_, state, cue) => render(state, cue))
      ipcRenderer.on('console:tester', (_, state) => report(state))
      ipcRenderer.send('console:action', 'ready')
    },
    press(key) {
      if (started && typeof key === 'string' && /^[A-Za-z][a-zA-Z0-9-]{0,47}$/.test(key)) {
        ipcRenderer.send('console:action', key)
      }
    }
  })
}
