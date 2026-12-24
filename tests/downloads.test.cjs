'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const { setImmediate: later } = require('node:timers/promises')
const { scratch } = require('../tools/scratch.cjs')
const { source, download } = require('../src/runtime/downloads.cjs')
const { grant } = require('../src/runtime/assets.cjs')
const { limit } = require('../src/host/transfers.cjs')

const access = grant({ id: 'demo.game', entry: 'play.html' }, new Map([
  ['play.html', Buffer.from('start')], ['sprite.png', Buffer.from('image')]
]))
const blob = 'blob:' + access.origin + '9d045558-79b5-4131-8074-fb0465f69b23'
const asset = access.origin + 'sprite.png'
function item(url, changes = {}) {
  return Object.assign(new EventEmitter(), {
    hasUserGesture: () => true, getURL: () => url, getURLChain: () => [url],
    getInitiatorOrigin: () => 'teleos://demo.game', getFilename: () => 'data.txt',
    getTotalBytes: () => 5, getReceivedBytes: () => 5,
    ...changes
  })
}

test('WEB-07 accept only one deliberate main-origin asset or bounded blob', () => {
  assert.deepEqual(source(access, item(asset)), { url: asset })
  assert.deepEqual(source(access, item(blob)), { url: blob, length: 5 })
  for (const url of [blob + '#changed', blob + '/more', blob.replace('demo.game', 'another'),
    'data:text/plain,save', 'blob:null/' + blob.slice(-36), 'https://example.org/file.json',
    'file:///asset', access.origin + 'missing', access.origin + 'play.html?'.padEnd(5000, 'a')]) {
    assert.equal(source(access, item(url)), undefined)
  }
  for (const size of [-1, 0, 1.2, NaN, limit + 1]) {
    assert.equal(source(access, item(blob, { getTotalBytes: () => size })), undefined)
  }
  for (const change of [{ hasUserGesture: () => false }, { getInitiatorOrigin: () => 'teleos://other' },
    { getURLChain: () => [blob, asset] }, { getURLChain: () => [asset] }]) {
    assert.equal(source(access, item(blob, change)), undefined)
  }
})

test('WEB-07 detached, secondary and missing frames get no staging path', () => {
  const frame = { detached: true }
  let calls = 0
  const contents = { isDestroyed: () => false, mainFrame: frame }
  const gate = { guest: { contents, access }, begin() { calls++ } }
  for (const rejected of [frame, undefined, {}, null]) assert.equal(download(gate, item(blob), rejected), false)
  assert.equal(calls, 0)
  frame.detached = false
  assert.equal(download(gate, item(blob), frame), false)
  assert.equal(calls, 1)
})

test('WEB-07 interruptions, size changes and wrong output paths never reach Save', async t => {
  const temp = fs.mkdtempSync(path.join(scratch().temp, 'downloads-'))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  const frame = {}
  const contents = { isDestroyed: () => false, mainFrame: frame }
  let saves = 0, failures = 0, cancelled = 0
  const gate = { guest: { contents, access }, begin: () => () => true, dialogs: {
    scratch: temp, save() { saves++ }, failed() { failures++ }
  } }
  for (const failure of ['interrupted', 'partial', 'wrong', 'oversized']) {
    let spelling
    const request = item(blob, {
      setSavePath(file) { spelling = file },
      getSavePath: () => failure === 'wrong' ? 'other' : spelling,
      getReceivedBytes: () => failure === 'oversized' ? 6 : 5,
      cancel() { cancelled++ }
    })
    assert.equal(download(gate, request, frame), true)
    fs.writeFileSync(spelling, failure === 'partial' ? 'part' : 'bytes')
    request.emit('updated')
    request.emit('done', {}, failure === 'interrupted' ? failure : 'completed')
    await later()
    assert.equal(saves, 0)
    assert.deepEqual(fs.readdirSync(temp), [])
    assert.equal(gate.busy, false)
  }
  assert.equal(failures, 4)
  assert.equal(cancelled, 1)
})
