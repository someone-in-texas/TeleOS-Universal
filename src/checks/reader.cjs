'use strict'
const assert = require('node:assert/strict')
const { read, until } = require('./renderer.cjs')

async function verifyReader(game, { log, openLog }) {
  await read(game.contents, function marker() {
    localStorage.setItem('reader-check', 'game')
  })
  for (const closeBy of ['link', 'pointer', 'back']) {
    await openLog()
    const reader = log.reader
    const contents = reader.contents
    assert.ok(game.suspended)
    assert.notEqual(contents.session, game.contents.session)
    assert.equal(contents.session.isPersistent(), false)
    assert.equal(contents.getURL(), game.access.log)
    if (closeBy === 'link') {
      await require('./snapshot.cjs').snapshot(contents, 'log')
      await require('./editing.cjs').editing(reader, true)
      await require('./files.cjs').protectedFiles(contents)
    }
    const flags = await read(contents, function isolated() {
      const fromPrior = localStorage.getItem('reader-check')
      localStorage.setItem('reader-check', 'reader')
      const denied = ['TeleOS', '__teleos', 'hostProbe', 'ipcRenderer', 'process', 'require', 'module', 'Buffer']
      document.querySelector('a[href]').click()
      return [denied.every(key => !(key in window)), fromPrior, window.open('./') === null,
        !window.RTCPeerConnection && !window.webkitRTCPeerConnection]
    })
    assert.deepEqual(flags, [true, null, true, true])
    assert.ok(game.suspended)
    assert.equal(contents.getURL(), game.access.log)
    await reader.handle('right')
    assert.equal(await read(contents, function selected() { return document.activeElement.tagName }), 'A')
    await read(contents, function modal() {
      const dialog = document.createElement('dialog')
      document.body.append(dialog)
      dialog.showModal()
    })
    await reader.handle('back')
    assert.equal(await read(contents, function modalClosed() { return !document.querySelector('dialog[open]') }), true)
    if (closeBy === 'link') {
      await reader.handle('left')
      await reader.handle('select')
    } else if (closeBy === 'pointer') {
      const point = await read(contents, function startPoint() {
        const link = document.querySelector('a[href]')
        link.scrollIntoView({ block: 'center', behavior: 'instant' })
        const rect = link.getBoundingClientRect()
        return { x: Math.floor(rect.x + rect.width / 2), y: Math.floor(rect.y + rect.height / 2) }
      })
      for (const type of ['mouseDown', 'mouseUp']) {
        contents.sendInputEvent({ ...point, type, button: 'left', clickCount: 1 })
      }
      await until(game.contents, function resumed() { return !TeleOS.suspended })
    } else await reader.handle('back')
    assert.equal(reader.closed, true)
    assert.equal(log.reader, null)
    assert.equal(game.suspended, false)
    assert.equal(await read(game.contents, function unchanged() { return localStorage.getItem('reader-check') }), 'game')
  }
  return true
}
module.exports = { verifyReader }
