'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { Capture, origin } = require('../src/photos/capture.cjs')

const game = { id: 'example.flight', title: 'Flight', version: '1', path: 'omit' }
const image = {
  isEmpty: () => false, getSize: () => ({ width: 1280, height: 720 }), toPNG: () => Buffer.from('test')
}

test('PHOTO-01 uses the live game, never the selected or suspended title on Home', () => {
  const menu = { phase: 'playing', home: { game: { id: 'example.other' } } }
  assert.deepEqual(origin(menu, '0', false, game),
    { source: 'Game', screen: 'Game', title: 'Flight', gameID: game.id, version: '1' })
  menu.phase = 'loading'
  assert.equal(origin(menu, '0', false, game), undefined)
  menu.phase = 'home'
  menu.suspended = true
  assert.deepEqual(origin(menu, '0', false, game), { source: 'TeleOS', screen: 'Home', title: 'TeleOS', version: '0' })
  menu.layer = { key: 'libraryGame' }
  assert.equal(origin(menu, '0', false, game).screen, 'Game Actions')
  assert.equal(origin(menu, '0', true, game).screen, 'Developer Log')
  menu.layer = { key: 'shop' }
  assert.equal(origin(menu, '0', false, game), undefined)
  menu.layer = { key: 'other' }
  assert.equal(origin(menu, '0', false, game), undefined)
})

test('PHOTO-02 discard a stale reader header even if the page itself stays open', async () => {
  let generation = 1
  const contents = { capturePage: async () => image }
  const writes = []
  const photos = { request: async (kind, data) => { writes.push(data) } }
  const gate = new Capture(photos, '0', () => ({
    contents, serial: 1, header: { contents, generation }
  }), () => {})
  const shot = gate.take()
  generation++
  await shot
  assert.equal(writes.length, 0)
  await gate.take()
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0].header, image.toPNG())
})

test('PHOTO-02 blocks capture in Discover and its exit grace, drops stale frames and reports failures', async () => {
  let now = 20
  let shots = 0
  let writes = 0
  let serial = 0
  const feedback = []
  const contents = { capturePage() { shots++; return Promise.resolve(image) } }
  const photos = { request: async () => { writes++; throw new Error('full') } }
  const gate = new Capture(photos, '0', () => ({ contents, serial }), (...args) => feedback.push(args), () => now)
  gate.browsing(true)
  await gate.take()
  gate.browsing(false)
  now += 299
  await gate.take()
  assert.equal(shots, 0)
  now++
  const pending = gate.take()
  serial++
  await pending
  assert.equal(writes, 0)
  await gate.take()
  assert.equal(shots, 2)
  assert.equal(writes, 1)
  assert.deepEqual(feedback, [['Couldn’t save screenshot', false]])
})

test('PHOTO-02 three outstanding writes, receipt after completion, no new captures during quit', async () => {
  const finish = []
  const feedback = []
  const contents = { capturePage: async () => image }
  const photos = { request: () => new Promise(resolve => finish.push(resolve)) }
  const gate = new Capture(photos, '0', () => ({ contents, serial: 0 }), (...args) => feedback.push(args))
  const shots = [gate.take(), gate.take(), gate.take()]
  await gate.take()
  assert.equal(finish.length, 3)
  assert.deepEqual(feedback, [['Still saving photos', false]])
  const closing = gate.drain()
  finish[0]({ id: 1 })
  finish[1]({ id: 2 })
  await Promise.all(shots.slice(0, 2))
  assert.equal(gate.pending.size, 1)
  assert.equal(feedback.some(([text]) => text === 'Screenshot saved'), false)
  await gate.take()
  finish[2]({ id: 3 })
  await closing
  assert.equal(gate.pending.size, 0)
  assert.equal(finish.length, 3)
  assert.deepEqual(feedback.at(-1), ['Screenshot saved', true, { id: 3 }])
})
