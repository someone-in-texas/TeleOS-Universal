'use strict'
const path = require('node:path')
const { app, dialog } = require('electron')

// A modal sheet is shared by every game in the parent window. If a
// document retires while one is open, its successor must wait for dismissal.
const busy = new WeakSet()

function fileDialogs(window, title, current, present) {
  const checkout = path.resolve(app.getAppPath(), '../../..')
  const excluded = [path.join(checkout, '.local'), path.join(checkout, 'out'), app.getPath('temp')]
  const available = () => !window.isDestroyed() && window.isVisible() && window.isFocused() &&
    !window.isMinimized() && !window.isFullScreen() && !window.isSimpleFullScreen?.() && current()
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
module.exports = { fileDialogs }
