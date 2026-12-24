'use strict'
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { app, BaseWindow } = require('electron')
const { openCartridge } = require('../runtime/cartridge.cjs')
const { createView } = require('../runtime/view.cjs')
const { GameSession, deadline } = require('../runtime/session.cjs')
const { read } = require('./renderer.cjs')

async function checkStorage(target, store, phase) {
  const appDir = app.getAppPath()
  const cartridge = openCartridge(appDir, target.id)
  const window = new BaseWindow({ show: false, width: 960, height: 540 })
  const view = createView(cartridge, { storage: store })
  const contents = view.webContents
  window.contentView.addChildView(view)
  view.setBounds({ x: 0, y: 0, width: 960, height: 540 })
  assert.ok(contents.session.isPersistent())
  const game = new GameSession(contents, cartridge)
  let pilots
  try {
    pilots = await exercise(game, store, phase)
  } finally {
    if (!contents.isDestroyed()) {
      const done = once(contents, 'destroyed')
      await game.close()
      await deadline(done, 3000, 'Unable to close game storage')
    }
  }
  console.log('TELEOS_STORAGE ' + JSON.stringify({ phase, target: target.id, id: cartridge.metadata.id,
    temporaryRoot: true, indexedDB: true, domStorage: true, pilots }))
  window.destroy()
}

async function exercise(game, store, phase) {
  const { contents } = game
  await game.load()
  if (phase === 'write') {
    assert.equal(store.values.trial, undefined)
    store.values.trial = 'saved'
    store.write()
    const blank = await read(contents, async function first() {
      const old = localStorage.getItem('close-trial')
      addEventListener('teleos:close', () => localStorage.setItem('close-trial', 'closed'))
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('session-check', 1)
        request.onupgradeneeded = () => request.result.createObjectStore('test')
        request.onerror = reject
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('test', 'readwrite')
          tx.objectStore('test').add('written', 'checkpoint')
          tx.onabort = reject
          tx.oncomplete = () => { db.close(); resolve() }
        }
      })
      return old === null
    })
    assert.ok(blank)
  } else {
    assert.ok(['read', 'reopen'].includes(phase))
    assert.equal(store.values.trial, 'saved')
    const values = await read(contents, async function second(update) {
      const result = await new Promise((resolve, reject) => {
        const request = indexedDB.open('session-check', 1)
        request.onerror = reject
        request.onupgradeneeded = () => request.transaction.abort()
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('test', update ? 'readwrite' : 'readonly')
          const get = tx.objectStore('test').get('checkpoint')
          if (update) tx.objectStore('test').put('resumed', 'checkpoint')
          tx.onabort = reject
          tx.oncomplete = () => { db.close(); resolve(get.result) }
        }
      })
      return [result, localStorage.getItem('close-trial'), TeleOS.suspended]
    }, phase === 'read')
    assert.deepEqual(values, [phase === 'read' ? 'written' : 'resumed', 'closed', false])
  }
  if (game.metadata.id === 'teleos.comet-run') return require('./comet-files.cjs').checkFiles(game, store, phase)
}

module.exports = { checkStorage }
