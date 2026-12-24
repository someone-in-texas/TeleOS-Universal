'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { publicEndpoint, remoteHost, connect } = require('../src/runtime/network.cjs')

const address4 = address => ({ address, family: 'ipv4' })
const address6 = address => ({ address, family: 'ipv6' })
const good = { endpoints: [address4('93.184.216.34'), address6('2606:4700:4700::1111')] }
const remote = 'https://relay.example.net'
const socket = { url: 'wss://relay.example.net/room', method: 'GET', resourceType: 'webSocket' }
const fetch = { url: remote + '/map?v=2', resourceType: 'xhr', method: 'GET' }
const origin = 'teleos://demo.map'
const page = origin + '/play.htm'
const local = { url: page, method: 'GET', resourceType: 'mainFrame' }

test('CART-06 filter reserved, private, non-routable and disguised addresses in both families', () => {
  for (const value of good.endpoints) assert.ok(publicEndpoint(value))
  for (const ip of ['0.0.0.0', '10.0.0.1', '100.127.255.255', '127.0.0.2', '169.254.169.254',
    '172.31.255.255', '192.0.0.9', '192.0.2.1', '192.88.99.2', '192.168.1.1', '198.19.0.2',
    '198.51.100.4', '203.0.113.9', '224.2.1.0', '255.255.255.255', '1.2.3', '1.2.3.4:80', '::1']) {
    assert.equal(publicEndpoint(address4(ip)), false, ip)
  }
  for (const ip of ['::', '::1', 'ff05::1', 'fd00::1', 'fe80::42', '::ffff:c0a8:101',
    '::ffff:127.0.0.1', '64:ff9b::1', '100::1', '2001:1::1', '2001:0DB8::7', '2002::1',
    '2620:4f:8000::9', '3fff:fff::1', '2001:300::1%7', '1.1.1.1', 'malformed', undefined]) {
    assert.equal(publicEndpoint(address6(ip)), false, ip)
  }
  assert.equal(publicEndpoint({ ...good.endpoints[0], family: 'unspec' }), false)
})

test('CART-06 admit only secure requests with an ordinary DNS name and no host file handle', () => {
  const host = 'relay.example.net'
  for (const resourceType of ['xhr', 'script', 'stylesheet', 'image', 'font', 'media']) {
    assert.equal(remoteHost({ ...fetch, resourceType }), host)
  }
  assert.equal(remoteHost(socket), host)
  for (const method of ['OPTIONS', 'HEAD', 'POST']) assert.equal(remoteHost({ ...fetch, method }), host)
  const post = { ...fetch, method: 'POST', uploadData: [{ bytes: Buffer.from('x') }] }
  assert.equal(remoteHost(post), host)
  for (const part of [{ file: 'path' }, { bytes: Buffer.of(1), file: '' }, { blobUUID: 'blob' }, {}]) {
    assert.equal(remoteHost({ ...post, uploadData: [...post.uploadData, part] }), undefined)
  }
  for (const resourceType of ['mainFrame', 'subFrame', 'object', 'ping', 'other', 'webSocket', 'cspReport']) {
    assert.equal(remoteHost({ ...fetch, resourceType }), undefined)
  }
  for (const change of [{ url: socket.url }, { method: 'PUT' }, { method: 'POST', resourceType: 'image' },
    { url: 'data:text/plain,x' }, { url: 'http://relay.example.net/example' }, { url: 'file:///x' },
    { url: remote.replace('//', '//user' + '@') + '/' },
    { url: remote + '/' + 'x'.repeat(8200) }, { uploadData: post.uploadData }]) {
    assert.equal(remoteHost({ ...fetch, ...change }), undefined)
  }
  for (const name of ['[::1]', '127.0.0.1', '10.1', '93.184.216.34', '0177.1', '0x7f000001', '2130706433',
    'printer', 'printer.local', 'x.home.arpa', 'x.localhost', 'games.test', 'games.invalid', 'x.lan',
    'x.internal', 'user@localhost', 'x..org', '-x.org', 'x-.org', '1.1.1.1.', 'relay.example.net:9443',
    host + '.', 'x'.repeat(64) + '.org', 'sub%2Eorg', 'example.01', 'bad host']) {
    assert.equal(remoteHost({ ...fetch, url: 'https://' + name + '/' }), undefined, name)
  }
})

function setup(resolve = async () => good) {
  const events = {}
  const webRequest = {}
  for (const key of ['BeforeRequest', 'BeforeSendHeaders', 'HeadersReceived', 'Completed', 'ErrorOccurred']) {
    webRequest['on' + key] = callback => { events[key] = callback }
  }
  const frame = { url: page, detached: false }
  const contents = { id: 9, mainFrame: frame, getURL: () => page, isDestroyed: () => false }
  const access = { origin: origin + '/', document: url => url === page }
  const close = connect({ webRequest }, contents, access, details => details.url === page, resolve)
  const details = { id: 8, webContentsId: 9, webContents: contents, frame, initiatorOrigin: origin,
    requestHeaders: {}, responseHeaders: {}, statusCode: 200, ...fetch }
  const emit = (key, changes) => new Promise(done => events[key]({ ...details, ...changes }, done))
  return { events, emit, frame, contents, close, request: change => emit('BeforeRequest', change) }
}

test('CART-06 bind network permission to the initiating document and live WebContents', async () => {
  const calls = []
  const { contents, frame, close, request } = setup(async host => { calls.push(host); return good })
  assert.deepEqual(await request(local), {})
  for (const change of [{ ...fetch, webContentsId: 2 }, { frame: null }, { frame: { ...frame } },
    { webContents: null }, { initiatorOrigin: undefined }, { initiatorOrigin: 'null' },
    { initiatorOrigin: origin + '.other' }, { url: 'https://example.local/' }]) {
    assert.ok((await request(change)).cancel)
  }
  frame.detached = true
  assert.ok((await request()).cancel)
  frame.detached = false
  frame.url = origin + '/other.html'
  assert.ok((await request()).cancel)
  frame.url = page
  contents.isDestroyed = () => true
  assert.ok((await request()).cancel)
  assert.deepEqual(calls, [])
  close()
  assert.ok((await request(local)).cancel)
})

test('CART-06 shut down pending lookups and reject ambiguous or stale public answers', async () => {
  for (const resolve of [async () => ({}), async () => ({ endpoints: [] }),
    async () => ({ endpoints: [...good.endpoints, address4('127.0.0.1')] }),
    async () => { throw Error('offline') }]) {
    const { request, close } = setup(resolve)
    assert.ok((await request()).cancel)
    close()
  }
  let finish
  const { frame, events, request, close } = setup(() => new Promise(done => { finish = done }))
  const first = request()
  frame.detached = true
  finish(good)
  assert.ok((await first).cancel)
  frame.detached = false
  const second = request()
  events.ErrorOccurred({ id: 8 })
  assert.ok((await second).cancel)
  const third = request()
  close()
  assert.ok((await third).cancel)
  finish(good)
  assert.ok((await request()).cancel)
})

test('CART-06 filter headers, preserve CORS and refuse unscreened redirects and ambient authentication', async () => {
  const { close, frame, emit, request, events } = setup()
  const send = change => emit('BeforeSendHeaders', change)
  const receive = change => emit('HeadersReceived', change)
  assert.ok((await send()).cancel)
  assert.ok((await receive()).cancel)
  assert.deepEqual(await request(), { cancel: false })
  assert.deepEqual(await send({ requestHeaders: { Cookie: 'x', 'Proxy-Authorization': 'x', authorization: 'x',
    Referer: page, Origin: origin, Range: 'bytes=0-4' } }), { requestHeaders: { Origin: origin, Range: 'bytes=0-4' } })
  assert.deepEqual(await receive({ responseHeaders: { 'Set-Cookie': ['x'], 'alt-svc': ['x'],
    'Clear-Site-Data': ['*'], 'REPORT-TO': ['x'], 'Reporting-Endpoints': ['x'], 'access-control-allow-origin': [origin] }
  }), { responseHeaders: { 'access-control-allow-origin': [origin] } })
  for (const statusCode of [301, 302, 307, 308, 401, 407]) assert.ok((await receive({ statusCode })).cancel)
  assert.ok((await send({ id: 9 })).cancel)
  assert.ok((await send({ url: remote + '/other' })).cancel)
  frame.detached = true
  assert.ok((await receive()).cancel)
  frame.detached = false
  events.Completed({ id: 8 })
  assert.ok((await send()).cancel)
  assert.deepEqual(await request(socket), { cancel: false })
  assert.deepEqual(await send(socket), { requestHeaders: {} })
  assert.deepEqual(await receive({ ...socket, statusCode: 101 }), { responseHeaders: {} })
  events.ErrorOccurred({ id: 8 })
  assert.ok((await send(socket)).cancel)
  close()
})

test('CART-03 require a reviewed network declaration and one decision per exact game snapshot', () => {
  const { reviewedGame, allowOnce, consume } = require('../src/runtime/package.cjs')
  const game = mode => reviewedGame(new Map([
    ['cartridge.xml', Buffer.from('<cartridge id="demo.map" schema="1"><title>Map</title>' +
      '<runtime type="web" network="' + mode + '"/></cartridge>')],
    ['index.html', Buffer.from('Game')], ['level.js', Buffer.from('0')]
  ]), { reviewNetwork: true })
  const one = game('https')
  const two = game('https')
  const offline = game('offline')
  assert.throws(() => allowOnce(offline))
  assert.throws(() => allowOnce({ ...one }))
  const permission = allowOnce(one)
  assert.ok(!consume(one, {}))
  assert.ok(!consume(two, permission))
  assert.ok(!consume(one, permission))
  const choice = allowOnce(one)
  assert.ok(consume(one, choice))
  assert.ok(!consume(one, choice))
  function policy({ access }, online, file = 'index.html') {
    return access.serve(new Request(access.origin + file), online).headers.get('Content-Security-Policy')
  }
  for (const value of [policy(one, true), policy(one, false), policy(offline, true)]) {
    for (const key of ['frame-src', 'form-action', 'object-src']) assert.ok(value.includes(key + " 'none'"))
  }
  assert.match(policy(one, true), /https: wss:/)
  assert.match(policy(one, true), /worker-src 'self'/)
  for (const value of [policy(one, undefined), policy(one, false), policy(offline, true), policy(one, true, 'level.js')]) {
    assert.doesNotMatch(value, /https:|wss:/)
  }
})
