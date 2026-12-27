'use strict'
const assert = require('node:assert/strict')
const { LogOverlay } = require('../runtime/log-overlay.cjs')
const { reviewedGame } = require('../runtime/package.cjs')
const { read, until, retire } = require('./renderer.cjs')

// Use a synthetic document so layout and scroll checks never change a game.
async function readerLayout(overlay) {
  const { reader } = overlay
  const { contents } = reader
  const width = overlay.view.getBounds().width
  let baseline
  for (const [virtualWidth, expected] of [[850, 1], [2160, 1.5], [2880, 2], [4500, 3], [1440, 1]]) {
    reader.resize(virtualWidth)
    assert.ok(Math.abs(contents.getZoomFactor() - expected) <= .001)
    const { scale, state } = await read(contents, async function applied(cssWidth) {
      for (let i = 0; i < 12; i++) {
        await new Promise(requestAnimationFrame)
        if (Math.abs(innerWidth - cssWidth) <= 2) return { scale: devicePixelRatio }
      }
      return { state: !innerWidth ? 'empty' : innerWidth < cssWidth ? 'narrow' : 'wide' }
    }, width / expected)
    assert.ok(scale > 0, 'Missing reader layout at ' + expected + ' ' + state)
    baseline ??= scale
    assert.ok(Math.abs(scale / baseline - expected) < .01)
  }
  overlay.resize()
  await read(contents, async function scrollRoom() {
    document.body.style.height = '350vh'
    window.scrollTo(0, 0)
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
  })
  await reader.handle('down')
  await until(contents, function readerDown() {
    return innerHeight > 0 && Math.abs(scrollY - innerHeight * .55) < 2
  })
  await reader.handle('up')
  await until(contents, function readerUp() { return scrollY < 2 })
}

// A development log can reference a source path whose compiled output
// carries a content hash. Serve the source HTML in the reader only.
async function sourceLog(window, open, stage) {
  stage('source')
  const files = new Map(Object.entries({
    'cartridge.xml': '<cartridge schema="1" id="example.mount"><title>Mount</title>' +
      '<runtime type="web" root="dist" entry="%20.html"/><developerLog src="100%.html">' +
      '<source html="author/log.html" assets="public">' +
      '<import path="src/dev.ts" bundle="assets/app-*.mjs"/>' +
      '<import path="src/dev.css" bundle="assets/theme.css"/></source></developerLog></cartridge>',
    'dist/%20.html': '<!doctype html><title>Literal</title>',
    'dist/100%.html': '<!doctype html><title>Compiled log</title>',
    'dist/A B.txt': 'space',
    'dist/A%20B.txt': 'literal',
    'dist/assets/app-v1.mjs': 'import { value } from "./base.mjs"; document.title = value',
    'dist/assets/base.mjs': 'export const value = "Source log"',
    'dist/assets/theme.css': 'body {color: rgb(3, 5, 7)}',
    'author/log.html': '<!doctype html><link rel="stylesheet" href="/src/dev.css">' +
      '<script type="module" src="/src/dev.ts"></script><body>Read</body>',
    'src/dev.ts': 'throw Error("Source should not run")',
    'public/message.txt': 'Reader only'
  }).map(([name, text]) => [name, Buffer.from(text)]))
  const cartridge = reviewedGame(files)
  const page = open(window, cartridge)
  await page.game.load()
  assert.deepEqual(await read(page.contents, async function literalNames() {
    return [document.title, location.pathname, await (await fetch('/A%20B.txt')).text(),
      await (await fetch('/A%2520B.txt')).text()]
  }), ['Literal', '/%2520.html', 'space', 'literal'])
  assert.deepEqual(await read(page.contents, async function publicSite() {
    return Promise.all(['/message.txt', '/author/log.html', '/src/dev.ts'].map(async name => (await fetch(name)).status))
  }), [404, 404, 404])
  await page.close()
  for (const source of [true, false]) {
    if (!source) {
      stage('compiled')
      files.set('dist/assets/app-v2.mjs', Buffer.from('throw Error("Ambiguous")'))
    }
    let failure
    const reader = new LogOverlay(window, reviewedGame(files), { failure: error => { failure = error } })
    function healthy() {
      if (failure) throw new Error('Reader check failed (' + failure.stage + ')')
    }
    try {
      await reader.open()
      healthy()
      const { contents } = reader.reader
      for (let i = 0; i < 2; i++) {
        if (source && i === 0) await readerLayout(reader)
        if (i) await reader.reader.handle('details')
        healthy()
        const state = await read(contents, async function log() {
          const response = await fetch('/message.txt')
          return [document.title, 'TeleOS' in window, location.pathname,
            response.ok ? await response.text() : response.status,
            getComputedStyle(document.body).color === 'rgb(3, 5, 7)']
        })
        assert.deepEqual(state, [source ? 'Source log' : 'Compiled log', false, '/100%25.html',
          source ? 'Reader only' : 404, source])
        healthy()
      }
    } finally {
      const contents = reader.reader?.contents
      if (!contents || contents.isDestroyed()) reader.close()
      else await retire(contents, () => reader.close())
    }
    healthy()
  }
}

module.exports = { sourceLog }
