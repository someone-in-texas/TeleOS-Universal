'use strict'
const { contextBridge, ipcRenderer } = require('electron')

if (process.sandboxed && process.contextIsolated && process.isMainFrame && location.href === 'teleos-lab://home/index.html') {
  let started = false, editor
  contextBridge.exposeInMainWorld('consoleMenu', {
    start(render, report) {
      if (started || typeof render !== 'function' || typeof report !== 'function') return
      started = true
      if (process.platform === 'linux') {
        const measure = () => ipcRenderer.send('console:area', screen.availWidth, screen.availHeight)
        screen.addEventListener('change', event => {
          if (event.isTrusted) measure()
        })
        measure()
      }
      let waiting, rendered, selected, pointing
      // Readers can focus a row directly. Pointer presses already have
      // their own click and dwell handling, including drag-away cancellation.
      window.addEventListener('pointerdown', () => { pointing = true }, true)
      for (const event of ['pointerup', 'pointercancel']) {
        window.addEventListener(event, () => { pointing = false }, true)
      }
      window.addEventListener('blur', () => { pointing = false })
      window.addEventListener('focusin', event => {
        const node = event.target
        if (!rendered || pointing || editor || node === selected || !event.isTrusted || !(node instanceof Element) ||
            !node.matches('button[data-id]:enabled') || node.closest('[hidden], [inert]')) return
        ipcRenderer.send('console:focus', rendered, node.dataset.id)
      }, true)
      ipcRenderer.on('console:view', (_, state, cue, view) => {
        rendered = undefined
        editor = state.foreground && state.panel?.key === 'repository' && state.panel.editor
        render(state, cue)
        // Only the calendar cursor cycles periods. Focus can remain on a
        // ranking or a header button through an unrelated status update.
        selected = state.panel?.key === 'stats' ? document.querySelector('.date.current') : document.activeElement
        if (state.foreground && state.phase === 'home') rendered = view
        const id = state.foreground && state.panel?.key === 'packagePad' && state.panel.padReady
        if (waiting === id) return
        waiting = id
        // Start the arming interval only after Home has painted the
        // new prompt. A stale frame cannot arm a replacement.
        if (id) requestAnimationFrame(() => requestAnimationFrame(() => {
          if (waiting === id) ipcRenderer.send('console:action', 'padReady-' + id)
        }))
      })
      // Enter and Space belong to the focused control. Preserve the host's
      // Select behavior for the normal highlight (e.g. a calendar date).
      ipcRenderer.on('console:activate', (_, view) => {
        if (!rendered || rendered !== view || editor) return
        const node = document.activeElement
        if (!node?.matches('button:enabled') || node.closest('[hidden], [inert]')) return
        const key = node === selected ? 'select' :
          node.dataset.action || (node.dataset.id && 'click-' + node.dataset.id)
        if (key) ipcRenderer.send('console:activate', view, key)
      })
      // Allow the requested menu to paint before the host reads pixels.
      // The page and cartridges never receive this handshake.
      ipcRenderer.on('console:paint', (_, id, view, hideReceipts) => {
        if (view !== rendered) return ipcRenderer.send('console:painted', id, false)
        // In screen reader mode Home owns the visible notifications. Under
        // load the compositor can still return their pixels after the first
        // pair of animation frames, even with the new opacity in effect.
        const region = hideReceipts && document.getElementById('receipts')
        let remaining = hideReceipts ? 4 : 2
        const frame = () => {
          const ready = view === rendered && (!hideReceipts ||
            (region?.classList.contains('capturing') && getComputedStyle(region).opacity === '0'))
          if (ready && --remaining) requestAnimationFrame(frame)
          else ipcRenderer.send('console:painted', id, !!ready)
        }
        requestAnimationFrame(frame)
      })
      ipcRenderer.on('console:tester', (_, state) => report(state))
      ipcRenderer.send('console:action', 'ready')
    },
    reviewAddress(id, text) {
      if (started && id === editor && Number.isSafeInteger(id) && id > 0 &&
          typeof text === 'string' && text.length <= 240) ipcRenderer.send('console:repository', id, text)
    },
    press(key) {
      if (started && typeof key === 'string' && !key.startsWith('padReady-') &&
          /^[A-Za-z][a-zA-Z0-9-]{0,47}$/.test(key)) {
        ipcRenderer.send('console:action', key)
      }
    }
  })
}
