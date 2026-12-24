'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { spawnSync } = require('node:child_process')
const { host } = require('../tools/targets.cjs')
const { createServices } = require('../src/host/services.cjs')
const policy = require('../src/host/isolation.cjs')

test('reserve a tiny static origin and fail closed on every other request', async () => {
  const request = { method: 'GET', url: policy.entry }
  const html = policy.serve(request)
  assert.equal(html.status, 200)
  assert.match(html.headers.get('Content-Security-Policy'), /connect-src 'none'/)
  assert.match(html.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/)
  assert.equal(html.headers.get('X-Content-Type-Options'), 'nosniff')
  assert.equal(html.headers.get('Cache-Control'), 'no-store')
  assert.match(await html.text(), /Host diagnostic/)
  for (const suffix of ['probe.js', 'probe.css']) {
    assert.equal(policy.serve({ ...request, url: new URL(suffix, policy.entry).href }).status, 200)
  }
  for (const url of ['file:///secret', 'https://example.invalid', 'data:text/html,blocked',
    'teleos-lab://else/index.html', 'teleos-lab://probe/%2e%2e/package.json',
    'teleos-lab://name@probe/index.html', 'teleos-lab://probe:8000/index.html',
    policy.entry + '?q=1', policy.entry + '/extra']) {
    assert.equal(policy.serve({ ...request, url }).status, 403)
  }
  assert.equal(policy.serve({ ...request, method: 'POST' }).status, 403)
})

test('probe replies bind sender, current main frame, document, URL and empty argument list', () => {
  const frame = { url: policy.entry }
  const contents = { mainFrame: frame, isDestroyed: () => false, getURL: () => policy.entry }
  const event = { sender: contents, senderFrame: frame }
  policy.authorize(contents, event, [])
  for (const change of [{ sender: {} }, { senderFrame: null }, { senderFrame: { ...frame } }]) {
    assert.throws(() => policy.authorize(contents, { ...event, ...change }, []))
  }
  assert.throws(() => policy.authorize(contents, event, [{}]))
  frame.url = 'about:blank'
  assert.throws(() => policy.authorize(contents, event, []))
  frame.url = policy.entry
  contents.getURL = () => 'about:blank'
  assert.throws(() => policy.authorize(contents, event, []))
  contents.isDestroyed = () => true
  assert.throws(() => policy.authorize(contents, event, []))
})

test('host service never exports platform operations or environment data', () => {
  const host = createServices({ id: 'linux-arm64' }, { electron: 'probe', chrome: 'engine', other: 42 })
  assert.deepEqual(Object.keys(host), ['describeProbe'])
  const result = host.describeProbe()
  assert.ok(Object.isFrozen(result))
  assert.deepEqual(result, { protocol: 1, target: 'linux-arm64', runtime: 'probe', engine: 'engine' })
})

test('sandbox, permission, navigation, download and popup restrictions', () => {
  const mock = new EventEmitter()
  const pref = policy.preferences(mock, 'preload')
  assert.equal(pref.disableBlinkFeatures, 'FileSystemAccessLocal')
  for (const name of ['contextIsolation', 'sandbox', 'webSecurity']) assert.equal(pref[name], true)
  for (const name of ['nodeIntegration', 'nodeIntegrationInWorker', 'nodeIntegrationInSubFrames',
    'webviewTag', 'allowRunningInsecureContent', 'navigateOnDragDrop', 'devTools']) assert.equal(pref[name], false)
  mock.isPersistent = () => true
  assert.throws(() => policy.denyCapabilities(mock))
  assert.throws(() => policy.denyCapabilities(mock, 'approved'))
  mock.isPersistent = () => false
  assert.throws(() => policy.denyCapabilities(mock, 'approved'))
  for (const prop of ['PermissionCheck', 'PermissionRequest', 'DisplayMediaRequest', 'DevicePermission', 'WindowOpen']) {
    mock['set' + prop + 'Handler'] = fn => { mock[prop] = fn }
  }
  mock.setWebRTCIPHandlingPolicy = value => { mock.rtc = value }
  policy.denyCapabilities(mock)
  policy.limitNavigation(mock)
  assert.equal(mock.PermissionCheck(), false)
  assert.equal(mock.DevicePermission(), false)
  assert.equal(mock.WindowOpen().action, 'deny')
  assert.equal(mock.rtc, 'disable_non_proxied_udp')
  let granted = true
  mock.PermissionRequest(null, 'media', value => { granted = value })
  assert.equal(granted, false)
  mock.DisplayMediaRequest(null, value => { granted = value })
  assert.equal(granted, null)
  for (const type of ['will-download', 'will-redirect', 'will-navigate', 'will-frame-navigate', 'will-attach-webview']) {
    let stopped = false
    mock.emit(type, { preventDefault: () => { stopped = true } })
    assert.ok(stopped)
  }
})

test('launcher rejects foreign runtime tests and arbitrary Electron switches', () => {
  const other = host().platform === 'win32' ? 'linux-arm64' : 'windows-arm64'
  for (const arg of [other, '--no-sandbox', '--remote-debugging-port=9000']) {
    const result = spawnSync(process.execPath, [require.resolve('../tools/run.cjs'), '--smoke', arg],
      { encoding: 'utf8', timeout: 5000 })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Use native Node|Usage:/)
  }
})
