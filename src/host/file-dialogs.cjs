'use strict'
const { exclusions } = require('./portable.cjs')

// A modal sheet is shared by every game in the parent window. If a
// document retires while one is open, its successor must wait for dismissal.
const busy = new WeakSet()

function canPresent(window) {
  return !window.isDestroyed() && window.isVisible() && !window.isMinimized() &&
    !window.isFullScreen() && !window.isSimpleFullScreen?.()
}

// A native chooser may resolve before the desktop sends focus back to
// the parent. Keep the sheet active through that handoff. Never move
// focus ourselves or use an answer while another window has focus.
async function parentFocused(window, timeout = 250) {
  if (!canPresent(window)) return false
  if (window.isFocused()) return true
  const returned = await new Promise(resolve => {
    const cancel = () => finish(false)
    const focus = () => finish(true)
    const interrupted = ['closed', 'hide', 'minimize', 'enter-full-screen']
    const timer = setTimeout(cancel, timeout)
    function finish(value) {
      clearTimeout(timer)
      window.off('focus', focus)
      for (const event of interrupted) window.off(event, cancel)
      resolve(value)
    }
    window.on('focus', focus)
    for (const event of interrupted) window.on(event, cancel)
  })
  return returned && canPresent(window) && window.isFocused()
}

function fileDialogs(window, title, current, present) {
  const { app, dialog } = require('electron')
  const excluded = exclusions(app.getAppPath(), app.getPath('temp'), app.getPath('sessionData'))
  const available = () => canPresent(window) && window.isFocused() && current()
  async function sheet(show) {
    if (!available() || busy.has(window)) return
    busy.add(window)
    try { return await present(show) } finally { busy.delete(window) }
  }
  return {
    excluded, available, scratch: app.getPath('temp'),
    async open(multiple) {
      const result = await sheet(() => dialog.showOpenDialog(window, {
        title: 'Choose files for ' + title, buttonLabel: 'Share with game',
        properties: ['openFile', 'noResolveAliases', 'dontAddToRecent', ...(multiple ? ['multiSelections'] : [])]
      }))
      if (result && !result.canceled) return result.filePaths
    },
    async save(name) {
      const result = await sheet(() => dialog.showSaveDialog(window, {
        title: 'Export from ' + title, buttonLabel: 'Save new file', defaultPath: name,
        properties: ['dontAddToRecent', 'showOverwriteConfirmation']
      }))
      if (result && !result.canceled) return result.filePath
    },
    failed() {
      return sheet(() => dialog.showMessageBox(window, {
        type: 'warning', buttons: ['OK'], message: 'The game file could not be transferred.',
        detail: 'Choose a regular file up to 8 MB outside app storage. Exports need a new name in a writable folder.'
      }))
    }
  }
}
module.exports = { fileDialogs, parentFocused }
