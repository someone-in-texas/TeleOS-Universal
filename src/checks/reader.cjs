'use strict'
const assert = require('node:assert/strict')
const { read, until, retire } = require('./renderer.cjs')

async function cancelledLink(reader, source) {
  const { contents } = reader
  const point = await read(contents, function localLink(delegated) {
    const link = document.createElement('a')
    link.href = document.querySelector('a[href]').href
    link.id = 'cancel-play'
    link.textContent = 'How to play'
    Object.assign(link.style, { position: 'fixed', left: '16px', top: '16px', zIndex: 10000, padding: '12px' })
    document.body.append(link)
    const owner = delegated ? window : link
    owner.addEventListener('click', function handle(event) {
      if (event.target !== link) return
      owner.removeEventListener('click', handle)
      link.dataset.status = event.defaultPrevented ? 'already cancelled' : 'handled'
      link.textContent = 'Press a button to start'
      event.preventDefault()
      document.querySelector('a[href]').click()
    })
    link.focus({ preventScroll: true })
    const rect = link.getBoundingClientRect()
    return { x: Math.floor(rect.x + rect.width / 2), y: Math.floor(rect.y + rect.height / 2) }
  }, source === 'link')
  if (source === 'pointer') click(contents, point)
  else await reader.handle('select')
  await until(contents, function handled() {
    return document.getElementById('cancel-play')?.dataset.status
  })
  assert.equal(reader.closed, false)
  assert.deepEqual(await read(contents, function handledOnce() {
    const link = document.getElementById('cancel-play')
    link.remove()
    return [link.dataset.status, link.textContent]
  }), ['handled', 'Press a button to start'])
}

function click(contents, point) {
  for (const type of ['mouseDown', 'mouseUp']) {
    contents.sendInputEvent({ ...point, type, button: 'left', clickCount: 1 })
  }
}

async function verifyReader(game, { log, openLog }) {
  await read(game.contents, function marker() {
    localStorage.setItem('reader-check', 'game')
  })
  let readerCancellations = 0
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
    if (closeBy !== 'back') {
      await cancelledLink(reader, closeBy)
      readerCancellations++
    }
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
      click(contents, point)
    } else await reader.handle('back')
    await until(game.contents, function resumed() { return !TeleOS.suspended })
    assert.equal(reader.closed, true)
    assert.equal(log.reader, null)
    // Resume and view destruction are independent. Keep the next reader
    // from racing a renderer that has closed but has yet to retire.
    await retire(contents, () => reader.close())
    assert.equal(game.suspended, false)
    assert.equal(await read(game.contents, function unchanged() { return localStorage.getItem('reader-check') }), 'game')
  }
  return { log: true, readerCancellations }
}
module.exports = { verifyReader }
