'use strict'
const assert = require('node:assert/strict')
const { once } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { app } = require('electron')
const { deadline } = require('../runtime/session.cjs')
const { read } = require('./renderer.cjs')

// Exercise a real native chooser request from a disposable hidden page.
// Test code sets user activation so Chromium would ordinarily show a sheet.
async function intercepted(contents, multiple = false) {
  assert.ok(process.argv.includes('--smoke') && contents.isOffscreen() && contents.debugger.isAttached())
  let observe
  const opened = new Promise(resolve => {
    observe = (_, name, event) => {
      if (name === 'Page.fileChooserOpened') resolve(event)
    }
    contents.debugger.on('message', observe)
  })
  try {
    function choose(multiple) {
      const file = document.createElement('input')
      file.type = 'file'
      file.multiple = multiple
      file.id = 'chooser-test'
      document.getElementById(file.id)?.remove()
      document.body.append(file)
      file.showPicker()
    }
    await contents.executeJavaScript('(' + choose.toString() + ')(' + Boolean(multiple) + ')', true)
    const info = await deadline(opened, 2000, 'Missing file input interception')
    assert.equal(info.mode, multiple ? 'selectMultiple' : 'selectSingle')
    assert.ok(Number.isSafeInteger(info.backendNodeId))
  } finally { contents.debugger.off('message', observe) }
}

async function protectedFiles(contents) {
  assert.equal(contents.navigationHistory.canGoBack(), false)
  assert.deepEqual(await read(contents, function entryPoints() {
    const data = new DataTransfer()
    data.items.add(new File(['demo'], 'example.txt'))
    let reached = false
    const check = () => { reached = true }
    window.addEventListener('drop', check)
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, cancelable: true }))
    window.removeEventListener('drop', check)
    return [typeof showOpenFilePicker, typeof showSaveFilePicker, typeof showDirectoryPicker, reached]
  }), ['undefined', 'undefined', 'undefined', false])
  await intercepted(contents)
  assert.equal(await read(contents, function empty() {
    const node = document.getElementById('chooser-test')
    node.remove()
    return node.files.length
  }), 0)
}

async function settled(test) {
  for (let i = 0; i < 250; i++) {
    if (test()) return
    await wait(10)
  }
  assert.fail('The file request did not settle')
}

async function fileInputs(window, open, cartridge) {
  const root = fs.mkdtempSync(path.join(app.getPath('temp'), 'selected-'))
  const one = path.join(root, 'Pilot one.json')
  const two = path.join(root, 'Pilot two.txt')
  fs.writeFileSync(one, '{}', { flag: 'wx' })
  fs.writeFileSync(two, 'Second', { flag: 'wx' })
  let opened = 0, failures = 0, answer
  const dialogs = {
    available: () => true, excluded: [],
    async open(multiple) {
      opened++
      if (answer) return answer()
      return multiple ? [one, two] : [one]
    },
    failed() { failures++ }
  }
  const { game, close, contents } = open(window, cartridge, dialogs)
  const idle = () => settled(() => !game.choosers.busy)
  const files = () => read(contents, async function selectedFiles() {
    const target = document.getElementById('chooser-test')
    return Promise.all([...target.files].map(async file =>
      [file.name, file.type, await file.text(), 'path' in file]))
  })
  try {
    await game.load('start')
    await read(contents, function observe() {
      window.changes = []
      for (const type of ['input', 'change', 'cancel']) {
        document.addEventListener(type, e => { if (e.target.id === 'chooser-test') changes.push(type) })
      }
    })
    await intercepted(contents, true)
    await idle()
    assert.equal(opened, 1)
    assert.deepEqual(await files(), [['Pilot one.json', 'application/json', '{}', false],
      ['Pilot two.txt', 'text/plain', 'Second', false]])
    fs.writeFileSync(two, 'Changed')
    assert.equal((await files())[1][2], 'Second')
    answer = () => undefined
    await intercepted(contents)
    await idle()
    assert.deepEqual(await files(), [])
    assert.deepEqual(await read(contents, function events() { return window.changes }), ['input', 'change', 'cancel'])

    let respond
    answer = () => new Promise(resolve => { respond = resolve })
    await intercepted(contents)
    await settled(() => respond)
    await intercepted(contents)
    assert.equal(opened, 3)
    await game.displayMode(true)
    await game.displayMode(false)
    respond([one])
    await idle()
    assert.deepEqual(await files(), [])
    await game.suspend()
    await intercepted(contents)
    assert.equal(opened, 3)
    await game.resume()
    await game.displayMode(true)
    await intercepted(contents)
    assert.equal(opened, 3)
    await game.displayMode(false)
    respond = null
    await intercepted(contents)
    await settled(() => respond)
    await game.load('changed-fragment')
    respond([one])
    await idle()
    assert.deepEqual(await files(), [])
    respond = null
    await intercepted(contents)
    await settled(() => respond)
    const loaded = once(contents, 'did-finish-load')
    contents.reload()
    await deadline(loaded, 4000, 'Test document failed to reload')
    respond([one])
    await idle()
    assert.equal(await read(contents, function fresh() { return !document.getElementById('chooser-test') }), true)
    respond = null
    await intercepted(contents)
    await settled(() => respond)
    await close()
    respond([one])
    await idle()
    assert.equal(failures, 0)
  } finally {
    if (!contents.isDestroyed()) await close()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

module.exports = { protectedFiles, fileInputs }
