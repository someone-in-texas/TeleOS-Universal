'use strict'
const { contextBridge, ipcRenderer } = require('electron')

// Electron serializes this function into the page world before page scripts.
// The build inserts the reviewed game API here. No Node objects cross worlds.
function installGame(config, post) {
  /* INSERT PINNED GAME API */
}

const raw = process.argv.find(value => value.startsWith('--teleos-options='))
if (raw && process.sandboxed && process.contextIsolated && process.isMainFrame) {
  const config = JSON.parse(decodeURIComponent(raw.slice('--teleos-options='.length)))
  if (location.protocol === 'teleos:' && location.host === config.id && !location.username && !location.password) {
    function post(message) {
      if (typeof message === 'string' && /^(?:home|controllers|script-error|players:[1-4])$/.test(message)) {
        ipcRenderer.send('game:request', message)
      }
    }
    contextBridge.executeInMainWorld({ func: installGame, args: [config, post] })
  }
}
