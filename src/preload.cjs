'use strict'
const { contextBridge, ipcRenderer } = require('electron')

if (process.isMainFrame && process.sandboxed && process.contextIsolated) {
  contextBridge.exposeInMainWorld('hostProbe', {
    status: () => ipcRenderer.invoke('probe:status')
  })
}
