'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const { createPublicKey } = require('node:crypto')
const { scratch } = require('../tools/scratch.cjs')
const { inspectDestination, selections, reserve } = require('../src/updates/system-store.cjs')
const { verifyImage } = require('../src/updates/system-image.cjs')
const { packageAt } = require('./system-fixture.cjs')

// A fixed fixture writes only an inert image in a disposable installation.
// Exit between steps without closing the reservation. Never start an app.
assert.ok(process.send && process.connected)
const base = process.cwd()
assert.equal(path.dirname(base), scratch().temp)
assert.match(path.basename(base), /^Console distribution [a-zA-Z0-9]{6}$/)
process.once('message', ({ point, key, bytes, signature, url }) => {
  const root = path.join(base, 'Selected installation')
  const library = path.join(base, 'console-v1')
  const first = point === 'initial'
  const where = inspectDestination(root, library, first)
  const next = packageAt(base, { revision: 2 })
  const { source, target } = next.signed.trust
  const trust = { source, target, key: createPublicKey({ key: Buffer.from(key, 'base64'), type: 'spki', format: 'der' }) }
  const signed = { bytes: Buffer.from(bytes, 'base64'), signature: Buffer.from(signature, 'base64'), url }
  const slot = reserve(where, trust, signed, first ? undefined : selections(where, trust))
  if (point !== 'empty') {
    next.extract(slot.application)
    const image = verifyImage(slot.staged().release, slot.application)
    if (point === 'selected') slot.select(image.release.identity)
  }
  process.once('disconnect', () => process.exit(73))
  process.send({ pid: process.pid, point })
})
