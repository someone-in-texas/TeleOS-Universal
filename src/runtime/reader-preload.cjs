'use strict'
const { ipcRenderer, contextBridge } = require('electron')
/* INSERT EDITING OBSERVER */
/* INSERT OFFLINE POLICY */

// No page bridge. Only an actual link activation in the isolated reader can
// request navigation. Main checks the exact frame and the offline asset map.
if (process.sandboxed && process.contextIsolated && process.isMainFrame && location.protocol === 'teleos:') {
  contextBridge.executeInMainWorld({ func: offlineDocument })
  observeEditing(value => ipcRenderer.send('document:editing', value))
  // Keep controller activation in the isolated world. The page can handle
  // the click or cancel it, just as it can for a pointer or keyboard click.
  let selecting
  ipcRenderer.on('reader:select', () => {
    const item = document.activeElement
    if (item instanceof HTMLMediaElement) {
      if (item.paused) item.play().catch(() => {})
      else item.pause()
    } else if (item && item !== document.body) {
      if (!(item instanceof HTMLElement)) return
      selecting = item
      try { item.click() } finally { selecting = null }
    } else document.querySelector('a[href],button:enabled')?.focus()
  })

  const pending = new WeakMap()
  function capture(event) {
    pending.delete(event)
    const link = event.composedPath().find(element => element instanceof HTMLAnchorElement && element.href)
    if (!link) return
    const selected = event.type === 'click' && selecting === link
    selecting = null
    if ((!event.isTrusted && !selected) || link.hasAttribute('download') || ![0, 1].includes(event.button)) {
      event.preventDefault()
      return
    }
    pending.set(event, { link, href: link.href })
    // Run after the log's handlers, including delegated listeners on window.
    window.removeEventListener(event.type, follow)
    window.addEventListener(event.type, follow)
  }

  function follow(event) {
    const start = pending.get(event)
    pending.delete(event)
    if (!start || event.defaultPrevented) return
    event.preventDefault()
    const { link, href } = start
    if (link.isConnected && !link.hasAttribute('download') && link.href === href) {
      ipcRenderer.send('reader:link', href)
    }
  }

  window.addEventListener('click', capture, true)
  window.addEventListener('auxclick', capture, true)
}
