'use strict'
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { read } = require('./renderer.cjs')
const { LogOverlay } = require('../runtime/log-overlay.cjs')
const { allowOnce, reviewedGame } = require('../runtime/package.cjs')
const { deadline } = require('../runtime/session.cjs')

function sample(mode) {
  const xml = '<cartridge schema="1" id="example.relay"><title>Relay</title>' +
    '<runtime type="web" network="' + mode + '"/><developerLog src="log.html"/></cartridge>'
  const files = new Map([
    ['cartridge.xml', Buffer.from(xml)],
    ['index.html', Buffer.from('<!doctype html><title>Relay</title>')],
    ['log.html', Buffer.from('<!doctype html><title>Log</title>')]
  ])
  return reviewedGame(files, { reviewNetwork: true })
}

// The browser stays offline. The document can only reach a synthetic
// protocol handler. Never resolve a real host or allow a socket to open.
function intercept(partition) {
  assert.ok(process.argv.includes('--smoke'))
  const resolved = []
  const loaded = []
  Object.defineProperty(partition, 'resolveHost', { configurable: true, value: async host => {
    resolved.push(host)
    if (host === 'socket.example.net') return { endpoints: [] }
    const address = host === 'private.example.net' ? '10.0.0.1' : '93.184.216.34'
    return { endpoints: [{ family: 'ipv4', address }] }
  } })
  partition.protocol.handle('https', request => {
    loaded.push(request.url)
    return new Response('From the fixture', { headers: {
      'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*'
    } })
  })
  return { resolved, loaded, finish() {
    partition.protocol.unhandle('https')
    delete partition.resolveHost
  } }
}

async function offline(contents) {
  assert.deepEqual(await read(contents, async function offlinePolicy() {
    try { await fetch('https://relay.example.net/offline'); return false }
    catch { return !window.RTCPeerConnection && !window.WebTransport }
  }), true)
}

async function network(window, open) {
  const cartridge = sample('https')
  const permission = allowOnce(cartridge)
  const page = open(window, cartridge, undefined, permission)
  const partition = page.contents.session
  const probe = intercept(partition)
  try {
    await page.game.load()
    const result = await read(page.contents, async function connected() {
      async function attempt(url) {
        try { return await (await fetch(url)).text() } catch { return false }
      }
      const success = await attempt('https://relay.example.net/test')
      const denied = await Promise.all(['https://127.0.0.1/path', 'https://router.local/path',
        'https://private.example.net/path', 'http://relay.example.net/path', 'file:///missing']
        .map(attempt))
      const socket = await new Promise(resolve => {
        const value = new WebSocket('wss://socket.example.net/room')
        value.onerror = () => resolve('denied')
        value.onopen = () => resolve('unexpected')
      })
      return { success, denied, socket, blocked: !window.WebTransport && !window.RTCPeerConnection &&
        !window.open('https://relay.example.net/popup') }
    })
    assert.deepEqual(probe.resolved, ['relay.example.net', 'private.example.net', 'socket.example.net'])
    assert.deepEqual(probe.loaded, ['https://relay.example.net/test'])
    assert.deepEqual(result, { success: 'From the fixture', denied: Array(5).fill(false), socket: 'denied', blocked: true })
    await read(page.contents, function redirect() { location.href = 'https://relay.example.net/leave' })
    assert.equal(await read(page.contents, function current() { return location.href }), cartridge.access.entry)

    let failed
    const log = new LogOverlay(window, cartridge, { failure: error => { failed = error } })
    await log.open()
    assert.ok(!failed)
    const reader = log.reader.contents
    assert.notEqual(reader.session, partition)
    await offline(reader)
    const done = once(reader, 'destroyed')
    log.close()
    await deadline(done, 3000, 'Log did not retire')
  } finally {
    probe.finish()
    await page.close()
  }
  for (const next of [cartridge, sample('https'), sample('offline')]) {
    const denied = open(window, next, undefined, permission)
    assert.equal(denied.contents.session, partition)
    const check = intercept(partition)
    try {
      await denied.game.load()
      await offline(denied.contents)
      assert.deepEqual([check.resolved, check.loaded], [[], []])
    } finally {
      check.finish()
      await denied.close()
    }
  }
}

module.exports = { network }
