'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { generateKeyPairSync } = require('node:crypto')
const { reviewRelease, requireRelease, requireUpgrade } = require('../src/updates/system-release.cjs')
const { targets } = require('../targets.json')
const { issuer, sha } = require('./distribution.cjs')

test('BUILD-04 check the selected HTTPS location, publisher and exact target on all six layouts', () => {
  const { envelope } = issuer()
  for (const { id } of targets) {
    const { data, bytes, signature, review, trust } = envelope(1, { target: id })
    const approved = review()
    assert.ok(Object.isFrozen(approved))
    assert.equal(approved.identity, sha(bytes))
    assert.equal(approved.target, id)
    assert.equal(approved.source, data.source)
    requireRelease(approved)
    assert.throws(() => requireRelease({ ...approved }))
    const { url } = trust
    for (const changed of [url.replace('https:', 'http:'), url + '#ok', url + '?credential', url + '/',
      url.replace('github.com', 'example.invalid'), url.replace('github.com', 'github.com.evil.invalid'),
      url.replace('https://', 'https://user@'), url.replace('download', 'x/../download'), url + '\n']) {
      assert.throws(() => review({ url: changed }))
    }
    for (const extra of [{ target: targets.find(t => t.id !== id).id }, { source: trust.source + '-fork' },
      { key: null }, { key: generateKeyPairSync('ed25519').publicKey },
      { key: generateKeyPairSync('ed25519').privateKey }, { key: generateKeyPairSync('ed448').publicKey }]) {
      assert.throws(() => review(extra))
    }
    signature[0] ^= 1
    assert.throws(review)
    signature[0] ^= 1
    bytes[1] ^= 1
    assert.throws(review)
    assert.equal(approved.build, 1)
  }
})

test('BUILD-04 a valid signature is insufficient for ambiguous or incompatible release data', () => {
  const { envelope, signBytes } = issuer()
  const { data, bytes, trust } = envelope()
  for (const change of [{ extra: true }, { version: '01.2.3' }, { electron: '1.0' }, { version: '1.0.0-rc.1' },
    { library: 'console-v2' }, { application: 'TeleOS-for-Mac' }, { format: '1' }, { build: 0 }, { build: 1.5 },
    { archiveBytes: 0 }, { archiveBytes: 1024 ** 3 + 1 }, { archive: undefined }, { inventory: '1'.repeat(63) },
    { payload: '0'.repeat(64) }, { commit: 'A'.repeat(40) }, { target: 'linux-ia32' }]) {
    assert.throws(() => envelope(1, change).review())
  }
  for (const source of ['http://github.com/example/console', 'https://github.com/example/console.git',
    'https://github.com/example/console/', 'https://example.invalid/console']) {
    assert.throws(() => envelope(1, { source }).review({ source }))
  }
  for (const bad of [bytes.subarray(0, -1), Buffer.from(bytes.toString().replace('{', '{"format":1,')),
    Buffer.from(JSON.stringify(data, null, 2) + '\n'), Buffer.from(' '.repeat(4100)), Buffer.from([0xff])]) {
    assert.throws(() => reviewRelease(bad, signBytes(bad), trust))
  }
})

test('UPD-12 allow a publisher rebuild and reject replay, older versions or a change of authority', () => {
  const { envelope } = issuer()
  const first = envelope(11, { version: '1.2.3' }).review()
  const newer = envelope(12, { version: '1.2.4' }).review()
  requireUpgrade(first, newer)
  requireUpgrade(first, envelope(12, { version: first.version, commit: first.commit, payload: first.payload }).review())
  for (const next of [first, { ...newer }, envelope(10, { version: '1.2.4' }).review(),
    envelope(12, { version: '1.1.9' }).review(), envelope(12, { version: first.version, archive: first.archive }).review(),
    envelope(12, { version: first.version, inventory: first.inventory }).review(),
    envelope(12, { version: first.version, target: targets.find(t => t.id !== first.target).id }).review(),
    envelope(12, { version: first.version, source: first.source + '-fork' }).review({ source: first.source + '-fork' }),
    issuer().envelope(12, { version: first.version }).review()]) {
    assert.throws(() => requireUpgrade(first, next))
  }
})
