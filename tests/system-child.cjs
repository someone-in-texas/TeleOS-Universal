'use strict'
const path = require('node:path')
const assert = require('node:assert/strict')
const { scratch } = require('../tools/scratch.cjs')
const { openStorage, libraryID } = require('../src/console/storage.cjs')

// A fixed Node child, never code from an archive. Constrain even this
// fixture to a marked disposable profile under the checkout's test area.
assert.ok(process.send && process.connected)
const base = process.cwd()
assert.equal(path.dirname(base), scratch().temp)
assert.match(path.basename(base), /^Console distribution [a-zA-Z0-9]{6}$/)
const library = path.join(base, 'console-v1')
let storage
process.once('disconnect', () => storage?.close())
process.once('message', ({ proof, early }) => {
  const scope = libraryID(library)
  assert.equal(scope, proof.library)
  storage = openStorage(base)
  assert.equal(storage.approvalScope, scope)
  assert.equal(storage.values.settings.label, 'Disposable library')
  if (early) process.disconnect()
  else process.send({ ...proof, library: scope })
})
