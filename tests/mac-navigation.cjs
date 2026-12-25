'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { readDirect } = require('../src/packages/files.cjs')

function verified(name, digest) {
  const file = path.resolve(__dirname, '../.local/inputs/navigation/Sources/TeleOS/Home', name)
  const bytes = readDirect(file, 32768)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), digest)
  return bytes.toString('utf8')
}

function sources() {
  const navigation = verified('Navigation.swift', 'bda74aa906381f1a662a7805fb685299fc4cc16fc0fa712bd3435828ad98b119')
  const home = verified('Console.swift', 'c5a2297515bb31f4fe1d9ec3b39bb4e272f9bb596d41a45d25a1901c81ffa9a1')
  return { navigation, home }
}

module.exports = { sources }
