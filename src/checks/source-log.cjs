'use strict'
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { LogOverlay } = require('../runtime/log-overlay.cjs')
const { reviewedGame } = require('../runtime/package.cjs')
const { deadline } = require('../runtime/session.cjs')
const { read } = require('./renderer.cjs')

// A development log can reference a source path whose compiled output
// carries a content hash. Serve the source HTML in the reader only.
async function sourceLog(window, open) {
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
    if (!source) files.set('dist/assets/app-v2.mjs', Buffer.from('throw Error("Ambiguous")'))
    let failure
    const reader = new LogOverlay(window, reviewedGame(files), { failure: error => { failure = error } })
    await reader.open()
    const { contents } = reader.reader
    try {
      for (let i = 0; i < 2; i++) {
        if (i) await reader.reader.handle('details')
        assert.ok(!failure)
        const state = await read(contents, async function log() {
          const response = await fetch('/message.txt')
          return [document.title, 'TeleOS' in window, location.pathname,
            response.ok ? await response.text() : response.status,
            getComputedStyle(document.body).color === 'rgb(3, 5, 7)']
        })
        assert.deepEqual(state, [source ? 'Source log' : 'Compiled log', false, '/100%25.html',
          source ? 'Reader only' : 404, source])
      }
    } finally {
      const closed = once(contents, 'destroyed')
      reader.close()
      await deadline(closed, 3000, 'Reader did not retire')
    }
  }
}

module.exports = { sourceLog }
