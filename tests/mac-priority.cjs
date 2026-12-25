'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { checkResults } = require('./recorded.cjs')
const { compare } = require('./mac-readers.cjs')
const { readDirect } = require('../src/packages/files.cjs')
const { ControllerHub } = require('../src/input/hub.cjs')
const { neutral } = require('../src/input/gate.cjs')

function verified(name, digest) {
  const file = path.resolve(__dirname, '../.local/inputs/navigation/Sources/TeleOS/Home', name)
  const bytes = readDirect(file, 32768)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), digest)
  return bytes.toString('utf8')
}

function insertPriority(template) {
  const navigation = verified('Navigation.swift', 'bda74aa906381f1a662a7805fb685299fc4cc16fc0fa712bd3435828ad98b119')
  const home = verified('Console.swift', 'c5a2297515bb31f4fe1d9ec3b39bb4e272f9bb596d41a45d25a1901c81ffa9a1')
  const start = navigation.indexOf('struct NavigationPriority {')
  const end = navigation.indexOf('\n@MainActor', start)
  const reset = home.split('\n').filter(line => line.includes('if state != oldValue'))
  assert.ok(start >= 0 && end > start)
  assert.equal(reset.length, 1)
  return template.replace('// Insert NavigationPriority here.', () => navigation.slice(start, end))
    .replace('            // Insert the state change here.', () => reset[0])
}

const attempts = []
for (const owner of ['key', 'motion', 'keyThenMotion', 'first']) {
  for (const change of ['none', 'panel', 'focus', 'empty', 'refill', 'swap', 'cancel', 'resume', 'close']) {
    for (const elapsed of [150, 399, 400, 401, 899, 900, 901, 1999, 2000, 2001]) {
      for (let player = change === 'empty' ? 1 : 0; player < 4; player++) {
        for (const promotion of [false, true]) attempts.push({ owner, change, elapsed, player, promotion })
      }
    }
  }
}

function accepted({ owner, change, elapsed, player, promotion }) {
  let now = 0, received
  const hub = new ControllerHub({ action: (key, index) => { received = [key, index] } }, () => now)
  const show = (panel, active = true) => hub.context({ active, playing: panel === 'playing', panel, count: 4 })
  show(null)
  for (let token = 1; token <= 4; token++) hub.connect({ token, key: token })
  if (owner === 'first') hub.route('down', 0, hub.players[0])
  else hub.desktop(owner === 'motion')
  if (owner === 'keyThenMotion') {
    now = 100
    hub.desktop(true)
  }
  if (change === 'panel') show('settings')
  if (change === 'focus') show(null, false)
  if (change === 'cancel') show('loading')
  if (change === 'resume') show('playing')
  if (change === 'close') show('stopping')
  if (change === 'empty' || change === 'refill') hub.disconnect(1)
  if (change === 'refill') hub.connect({ token: 5, key: 5 })
  if (change === 'swap') {
    show('order')
    assert.ok(hub.move(1, 0))
  }
  show(promotion ? 'order' : null)
  received = undefined
  now = elapsed
  const token = hub.seats.slots[player]
  const buttons = neutral.buttons.map((_, i) => Number(i === (promotion ? 2 : 13)))
  hub.event({ kind: 'state', token, frame: neutral })
  hub.event({ kind: 'state', token, frame: { ...neutral, buttons } })
  if (!received) return false
  assert.deepEqual(received, [promotion ? 'details' : 'down', player])
  return true
}

function check(live = false) {
  const result = { accepted: attempts.map(accepted) }
  checkResults('priority', attempts, result, live ? compare('Priority', attempts, insertPriority) : undefined)
  return { decisions: attempts.length, accepted: result.accepted.filter(Boolean).length }
}

if (require.main === module) console.log(JSON.stringify(check(true)))
module.exports = () => check()
