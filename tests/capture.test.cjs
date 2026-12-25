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
  for (const [key, screen] of [['order', 'Change Order'], ['test', 'Test Controls'], ['player', 'Player']]) {
    menu.layer = { key, index: 3, device: 'private', name: 'private' }
    assert.deepEqual(origin(menu, '0'), { source: 'TeleOS', title: 'TeleOS', version: '0', screen })
  }
  menu.layer = { key: 'paired' }
  assert.equal(origin(menu, '0'), undefined)
  menu.layer = { key: 'other' }
  assert.equal(origin(menu, '0', false, game), undefined)
})

async function joined(scale, { height = 612, readScale = async () => scale, crop = true } = {}) {
  const width = 1087, top = 71
  const pixels = size => Math.ceil(size * scale)
  const rows = pixels(top)
  const page = { ...image, getSize: () => ({ width: pixels(width), height: pixels(height - top) }) }
  const cuts = []
  function band(h) {
    return {
      ...image, getSize: () => ({ width: pixels(width), height: h }),
      toPNG: () => Buffer.from(String(h)),
      crop(box) {
        if (!crop) throw new Error('unavailable')
        cuts.push(box)
        return band(box.height)
      }
    }
  }
  const header = {
    contents: { capturePage: async () => band(rows) }, rect: { width, height: top }, generation: 2, readScale
  }
  const contents = { capturePage: async () => page }
  const target = () => ({ contents, header, rect: { width, height: height - top }, serial: 1 })
  const writes = []
  const gate = new Capture({ request: async (_, data) => { writes.push(data) } }, '0', target, () => {})
  await gate.take()
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0].bytes, page.toPNG())
  return { cuts, height: page.getSize().height + Number(writes[0].header.toString()) }
}

test('PHOTO-01 a Log photo has the same pixel height as Home at fractional display scales', async () => {
  for (const scale of [1.25, 1.5, 1.75]) {
    const result = await joined(scale)
    assert.equal(result.height, 612 * scale)
    assert.deepEqual(result.cuts, [{ x: 0, y: 0, width: Math.ceil(1087 * scale), height: Math.ceil(71 * scale) - 1 }])
  }
  for (const scale of [1, 2, 3]) assert.deepEqual(await joined(scale), { cuts: [], height: 612 * scale })
  assert.deepEqual(await joined(1.5, { height: 611 }), { cuts: [], height: 917 })
})

test('PHOTO-01 keep both original images when scale or rounding cannot be confirmed', async () => {
  const unchanged = { cuts: [], height: 919 }
  for (const readScale of [() => 1.75, () => NaN, () => Promise.reject(new Error('closing'))]) {
    assert.deepEqual(await joined(1.5, { readScale }), unchanged)
  }
  assert.deepEqual(await joined(1.5, { crop: false }), unchanged)
})

test('PHOTO-02 drop a Log photo if a display change arrives while measuring the toolbar', async () => {
  let serial = 1
  const page = { ...image, getSize: () => ({ width: 1631, height: 812 }) }
  const bar = { ...image, getSize: () => ({ width: 1631, height: 107 }) }
  const header = { contents: { capturePage: () => bar }, rect: { width: 1087, height: 71 }, generation: 1,
    readScale() { serial++; return 1.5 } }
  const contents = { capturePage: () => page }
  const target = () => ({ contents, serial, header, rect: { width: 1087, height: 541 } })
  const writes = [], notices = []
  const gate = new Capture({ request: () => writes.push(true) }, '0', target, text => notices.push(text))
  await gate.take()
  assert.equal(serial, 2)
  assert.deepEqual(writes, [])
  assert.deepEqual(notices, [])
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
  gate.protect(true)
  await gate.take()
  gate.protect(false)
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

test('PHOTO-02 attach only a bounded receipt after storage, including the reader toolbar', async () => {
  const { encode } = require('../src/photos/pixels.cjs')
  const calls = [], notices = []
  function frame(width, height, color) {
    return {
      ...image, getSize: () => ({ width, height }),
      resize({ width, height }) {
        calls.push('resize')
        const rgba = Buffer.alloc(width * height * 4, color)
        return { toPNG: () => encode({ rgba, width, height }) }
      }
    }
  }
  const content = frame(1440, 740, 16), bar = frame(1440, 70, 240)
  const contents = { capturePage: async () => content }
  const header = { contents: { capturePage: async () => bar }, generation: 1 }
  const photos = { request: async () => {
    calls.push('saved')
    return { id: 'record' }
  } }
  const gate = new Capture(photos, '0', () => ({ contents, header, serial: 0 }), (...args) => notices.push(args))
  const record = await gate.take()
  assert.deepEqual(calls, ['saved', 'resize', 'resize'])
  assert.deepEqual(record, { id: 'record' })
  const [text, success, metadata, preview] = notices[0]
  assert.equal(text, 'Screenshot saved')
  assert.equal(success, true)
  assert.equal(metadata, record)
  assert.equal(preview.width, 174)
  assert.equal(preview.height, 98)
  assert.equal(preview.rgba.byteLength, 174 * 98 * 4)
  assert.ok(preview.rgba.subarray(0, 174 * 8 * 4).every(value => value === 240))
  assert.ok(preview.rgba.subarray(174 * 8 * 4).every(value => value === 16))
  content.resize = () => { throw new Error('unavailable') }
  await gate.take()
  assert.deepEqual(notices[1], ['Screenshot saved', true, { id: 'record' }])
})

test('PHOTO-02 a burst produces one preview and never exposes a failed write', async () => {
  const { encode } = require('../src/photos/pixels.cjs')
  const notices = [], complete = []
  let resized = 0
  const portrait = { ...image, getSize: () => ({ width: 600, height: 960 }),
    resize({ width, height }) {
      resized++
      return { toPNG: () => encode({ width, height, rgba: Buffer.alloc(width * height * 4, 63) }) }
    }
  }
  const contents = { capturePage: async () => portrait }
  const photos = { request: () => new Promise((resolve, reject) => complete.push({ resolve, reject })) }
  const gate = new Capture(photos, '0', () => ({ contents, serial: 1 }), (...args) => notices.push(args))
  const shots = [gate.take(), gate.take(), gate.take()]
  await Promise.resolve()
  complete[1].resolve({ id: 2 })
  await shots[1]
  complete[0].reject(new Error('full'))
  await shots[0]
  assert.deepEqual(notices, [['', true, { id: 2 }], ['Couldn’t save screenshot', false]])
  assert.equal(resized, 0)
  complete[2].resolve({ id: 3 })
  await shots[2]
  assert.equal(resized, 1)
  assert.equal(notices[2][3].width, 65)
  assert.equal(notices[2][3].height, 104)
})

test('PHOTO-02 wait for Home and reject transitions before reading any pixels', async () => {
  let serial = 0, reads = 0, writes = 0, answer
  const notices = []
  const painted = () => new Promise(resolve => { answer = resolve })
  const contents = { capturePage() { reads++; return Promise.resolve(image) } }
  const photos = { request: async () => { writes++; return { id: 1 } } }
  const gate = new Capture(photos, '0', () => ({ contents, serial, painted }), (...args) => notices.push(args))
  const leaving = gate.take()
  serial++
  answer(true)
  await leaving
  const blocked = gate.take()
  gate.protect(true)
  answer(true)
  await blocked
  assert.equal(gate.pending.size, 0)
  assert.deepEqual(notices, [])
  gate.clock = () => 100
  gate.protect(false)
  gate.clock = () => 400
  const missed = gate.take()
  answer(false)
  await missed
  assert.deepEqual(notices, [['Couldn’t save screenshot', false]])
  assert.equal(reads, 0)
  assert.equal(writes, 0)
  const ready = gate.take()
  assert.equal(reads, 0)
  answer(true)
  await ready
  assert.equal(reads, 1)
  assert.equal(writes, 1)
})

test('PHOTO-02 restore Home announcements after stale, failed and overlapping captures', async () => {
  let outstanding = 0, serial = 1, mode = 'pass'
  const release = []
  const contents = {
    capturePage: async () => {
      assert.ok(outstanding > 0)
      if (mode === 'failed') throw new Error('No image')
      await new Promise(resolve => release.push(resolve))
      return image
    }
  }
  const feedback = [], writes = []
  const gate = new Capture({ request: async kind => { writes.push(kind) } }, '0', () => ({
    contents, serial, painted: async () => {
      outstanding++
      if (mode === 'stale') serial++
      return mode !== 'missed'
    },
    restoreNotices() { outstanding-- }
  }), (...args) => feedback.push(args))
  for (mode of ['failed', 'stale', 'missed']) {
    await gate.take()
    assert.equal(outstanding, 0)
  }
  assert.deepEqual(writes, [])
  assert.equal(feedback.length, 2)
  mode = 'pass'
  const first = gate.take(), second = gate.take()
  await Promise.resolve()
  assert.equal(outstanding, 2)
  release[1]()
  await second
  assert.equal(outstanding, 1)
  release[0]()
  await first
  assert.equal(outstanding, 0)
  assert.deepEqual(writes, ['capture', 'capture'])
})
