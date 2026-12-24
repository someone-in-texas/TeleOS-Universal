'use strict'
const assert = require('node:assert/strict')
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

module.exports = { intercepted, protectedFiles }
