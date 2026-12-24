'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { releaseInfo, manifestFor, limitFor, policyLabel } = require('../src/updates/manifest.cjs')
const { readGame } = require('../src/packages/cartridge.cjs')
const { project } = require('../src/packages/project.cjs')
const { personalProfile } = require('../src/input/manifest.cjs')

const fixtures = path.resolve(__dirname, '../vendor/contract/fixtures')
const read = kind => fs.readFileSync(path.join(fixtures, kind === 'controller' ? 'Pad' : 'Bench', manifestFor(kind)))
const source = 'https://github.com/example/cartridges'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

test('UPD-04 read the same game and profile declarations without fetching or executing their resources', () => {
  const game = read('game')
  const profile = read('controller')
  const { game: cart } = project(path.join(fixtures, 'Bench'))
  const mapping = personalProfile(profile)
  const meta = releaseInfo('game', game)
  assert.equal(meta.id, cart.id)
  assert.equal(meta.title, cart.info.title)
  assert.equal(meta.version, cart.info.version)
  assert.equal(meta.digest, cart.manifest)
  assert.equal(meta.network, 'offline')
  assert.equal(meta.upstream, undefined)
  assert.equal(policyLabel(meta), 'Shared copy default')
  assert.throws(() => readGame(new Map([['cartridge.xml', game]])), /Missing/)
  const pad = releaseInfo('controller', profile)
  assert.equal(pad.id, mapping.id)
  assert.equal(pad.title, mapping.name)
  assert.equal(pad.digest, mapping.manifest)
  assert.equal(pad.network, 'offline')
  assert.ok(Object.isFrozen(pad) && Object.isFrozen(meta))
  assert.throws(() => releaseInfo('system', game))
  assert.throws(() => releaseInfo('controller', game))
  assert.throws(() => releaseInfo('game', profile))
  assert.throws(() => releaseInfo('controller', Buffer.alloc(limitFor('controller') + 1)))
})

test('CART-02, UPD-04 blank game labels keep the legacy shared copy behavior', () => {
  const game = read('game').toString().replace('<version>1.0.0</version>', '<version> \n </version>')
    .replace('<developer>TeleOS</developer>', '<developer/><genre> </genre><updated/>')
  const item = releaseInfo('game', Buffer.from(game))
  assert.equal(item.version, undefined)
  assert.equal(policyLabel(item), 'Shared copy default')
  for (const label of ['<minimumTeleOSVersion/>', '<repository/>', '<updatePolicy/>',
    '<updatePolicy>version</updatePolicy>', '<version/>', '<controls/>']) {
    assert.throws(() => releaseInfo('game', Buffer.from(game.replace('</cartridge>', label + '</cartridge>'))))
  }
})

test('UPD-06, UPD-09 retain a future minimum and upstream without enabling that channel', () => {
  const xml = read('game').toString().replace('offline" suspension', 'https" suspension').replace('</cartridge>',
    '<repository>' + source + '.git</repository><minimumTeleOSVersion>2.10+one</minimumTeleOSVersion>' +
    '<updatePolicy>release</updatePolicy><icon src="art/icon.png"/></cartridge>')
  const item = releaseInfo('game', Buffer.from(xml))
  assert.equal(item.minimum, '2.10+one')
  assert.equal(item.network, 'https')
  assert.equal(item.digest, digest(xml))
  assert.equal(item.upstream, source)
  assert.ok(!Object.hasOwn(item, 'source'))
  assert.equal(policyLabel(item), 'Published releases')
  assert.equal(policyLabel({ ...item, pin: {} }), 'Reviewed shop versions')
  assert.equal(policyLabel({ ...item, policy: 'version' }), 'Newer versions')
  assert.equal(policyLabel({ ...item, policy: 'commit' }), 'Each commit')
  assert.equal(policyLabel({ ...item, policy: undefined, commit: 'b'.repeat(40) }), 'Each commit (default)')
  const pad = read('controller').toString().replace('version="1.0" driver=', 'version="1.0" updatePolicy="version" driver=')
    .replace('</controller>', '<repository>' + source + '</repository></controller>')
  const profile = releaseInfo('controller', Buffer.from(pad))
  assert.equal(profile.upstream, source)
  assert.equal(profile.policy, 'version')
  for (const invalid of [
    xml.replace('2.10+one', '2.010'), xml.replace('<runtime', '<runtime network="offline"'),
    xml.replace('<icon', '<minimumTeleOSVersion>0</minimumTeleOSVersion><icon'),
    xml.replace('art/icon.png', '../other.png'), xml.replace('index.html', '../file.html'),
    xml.replace('<icon', '<repository>' + source + '</repository><icon'),
    xml.replace('https://github.com/', 'https://example.com/'), xml.replace('release', 'unknown')
  ]) assert.throws(() => releaseInfo('game', Buffer.from(invalid)))
})
