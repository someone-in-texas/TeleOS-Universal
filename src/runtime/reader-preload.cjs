'use strict'
const { ipcRenderer, contextBridge } = require('electron')
/* INSERT EDITING OBSERVER */
/* INSERT OFFLINE POLICY */

// No page bridge. Only an actual link activation in the isolated reader can
// request navigation. Main checks the exact frame and the offline asset map.
if (process.sandboxed && process.contextIsolated && process.isMainFrame && location.protocol === 'teleos:') {
  contextBridge.executeInMainWorld({ func: offlineDocument })
  observeEditing(value => ipcRenderer.send('document:editing', value))
  function follow(event) {
    const link = event.composedPath().find(element => element instanceof HTMLAnchorElement && element.href)
    if (!link) return
    event.preventDefault()
    if (event.isTrusted && !link.hasAttribute('download') && (event.button === 0 || event.button === 1)) {
      ipcRenderer.send('reader:link', link.href)
    }
  }
  window.addEventListener('click', follow, true)
  window.addEventListener('auxclick', follow, true)
}
