'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { catalog } = require('../src/packages/catalog.cjs')

const fixture = fs.readFileSync(path.resolve(__dirname, '../vendor/contract/fixtures/TeleOS-Shop.xml'))
const start = '<shop format="1"><id>example.games</id><name>Arcade</name><version>1</version>' +
  '<publisher>Studio</publisher><description>Play</description>'
const doc = (contents = '') => start + contents + '</shop>'
const read = xml => catalog(Buffer.from(xml))
const bad = xml => assert.throws(() => read(xml))
const group = (items, name = 'New') => '<collection name="' + name + '">' + items + '</collection>'
const item = (body, id = 'demo.game') => '<cartridge' + (id ? ' id="' + id + '"' : '') + '>' + body + '</cartridge>'
const source = '<repository>https://github.com/Studio/Example.git</repository>'
const folder = '<folder>Game</folder>'
const pin = '<commit>' + 'a'.repeat(40) + '</commit>'
const shot = '<screenshot src="game.png" caption="Play together"/>'
const preview = shot.replace('screenshot', 'preview')

test('SHOP-01 match the pinned empty catalog behavior and require exact declarations', () => {
  const empty = read(doc())
  assert.equal(empty.policy, 'version')
  assert.deepEqual(empty.entries, [])
  assert.equal(read(doc().padEnd(262144)).name, 'Arcade')
  bad(doc().padEnd(262145))
  for (const text of ['<shop format="1">', '<publisher>Studio</publisher>', '<description>Play</description>',
    '<name>Arcade</name>', '<version>1</version>', '<id>example.games</id>']) {
    bad(doc().replace(text, ''))
    bad(doc().replace(text, text + text))
  }
  for (const extra of ['<x/>', '<updatePolicy>public</updatePolicy>', '<theme/><theme/>',
    '<!-- <?restricted?> -->', '<!-- <![CDATA[raw]]> -->', '<theme><textColor>#777</textColor></theme>',
    '<theme><background>not-an-image</background></theme>', '<theme><logo>../icon.png</logo></theme>',
    '<theme><music>song.m4a</music></theme>', '<theme><music> https://example.org/song.mp3</music></theme>']) bad(doc(extra))
  for (const text of ['V1', 'a', 'a..b', 'A.b', 'aaa.b-', 'a b.c']) bad(doc().replace('example.games', text))
  for (const text of ['v1', '0.0.1.2', '1.01', 'latest']) bad(doc().replace('>1<', '>' + text + '<'))
  for (const text of ['&#x2000;', 'A&#x202e;B', 'A\nB', 'A<!-- edited -->', 'x'.repeat(81)]) {
    bad(doc().replace('Arcade', text))
  }
  assert.equal(read(doc('<theme><textColor>#AAbbCC</textColor></theme>')).theme.textColor, '#AAbbCC')
})

test('SHOP-01 count displayed characters separately from the four-byte-per-character budget', () => {
  const name = 'e\u0301'.repeat(80)
  const xml = doc(group(item(source + pin + preview.replace('Play together', name.repeat(2))), name))
    .replace('Arcade', '&#x85;' + name + '&#x200b;')
  const shop = read(xml)
  assert.equal(shop.name, name)
  assert.equal(shop.shelves[0].name, name)
  assert.equal(shop.entries[0].previews[0].caption, name.repeat(2))
  assert.equal(read(doc().replace('Arcade', '\uFEFFPlay')).name, 'Play')
  assert.equal(read(doc().replace('Arcade', '🍎'.repeat(80))).name, '🍎'.repeat(80))
  for (const text of [name + 'x', '🇺🇸'.repeat(41), 'x' + '\u0301'.repeat(160), 'a\u200bb',
    'Arcade\uFEFF', 'a\u200db', 'a\u2028b', 'a\u0009b']) bad(doc().replace('Arcade', text))
  bad(doc().replace('>1<', '>1\uFEFF<'))
})

test('SHOP-02 keep the first equivalent spelling and hash the original manifest bytes', () => {
  const variant = caption => item(source + pin + '<label>' + caption + '</label>' +
    preview.replace('Play together', caption))
  const one = variant('Cafe\u0301'), two = variant('Café')
  const readPair = (a, b) => read(doc(group(a + b)))
  const shop = readPair(one, two)
  assert.equal(shop.entries[0].label, 'Cafe\u0301')
  assert.equal(shop.entries[0].previews[0].caption, 'Cafe\u0301')
  assert.equal(readPair(two, one).entries[0].label, 'Café')
  assert.notEqual(shop.manifest, readPair(two, one).manifest)
  assert.equal(shop.collectionRevision, readPair(two, one).collectionRevision)
  bad(doc(group(one + variant('Cafe'))))
  bad(doc(group(one + variant('CAFÉ'))))
})

test('SHOP-02 collection names use context-independent lowercase and canonical equality', () => {
  const pair = (a, b) => doc(group(item(source), a) + group(item(source), b))
  for (const [a, b] of [['ΟΣ', 'οσ'], ['ΣΣ', 'σσ'], ['İ', 'i\u0307'], ['É', 'e\u0301']]) bad(pair(a, b))
  for (const [a, b] of [['ΟΣ', 'ος'], ['ß', 'ss'], ['I', 'ı']]) {
    assert.deepEqual(read(pair(a, b)).shelves.map(s => s.name), [a, b])
  }
})

test('SHOP-02 match shelf order and the Swift membership digest independently of repeated placements and pins', () => {
  const shop = catalog(fixture)
  assert.equal(shop.collectionRevision, 'd947925f2d41902f5bf029fe68a6c55c1e64fe6a3ff25cf217b349e165e355cc')
  assert.deepEqual(shop.entries.map(e => e.id), ['game/folder/Bench', 'controller/folder/Pad'])
  assert.deepEqual(shop.shelves.map(s => s.members), [['game/folder/Bench'], ['game/folder/Bench'], ['controller/folder/Pad']])
  const first = item(source + pin, '')
  const next = item(source.toLowerCase() + pin + '<label>Rally</label><cover src="poster.png"/>')
  const listed = read(doc(group(first + next) + group(next, 'Again')))
  assert.equal(listed.entries.length, 1)
  assert.deepEqual(listed.shelves[0].members, ['game/https://github.com/studio/example'])
  assert.deepEqual(listed.shelves[0].members, listed.shelves[1].members)
  assert.equal(listed.entries[0].expectedID, 'demo.game')
  assert.equal(listed.entries[0].label, 'Rally')
  assert.equal(listed.entries[0].cover.mode, 'fallback')
  assert.equal(listed.collectionRevision, read(doc(group(item(source)))).collectionRevision)
  assert.notEqual(listed.collectionRevision, read(doc(group(item(source + pin + '<subdirectory>Play</subdirectory>')))).collectionRevision)
})

test('SHOP-02 enforce limits on collections, references and distinct package sources independently', () => {
  const game = item(folder)
  const groups = n => Array.from({ length: n }, (_, i) => group(game, 'Group ' + i)).join('')
  const sources = n => Array.from({ length: n }, (_, i) => item('<folder>Folder ' + i + '</folder>', '')).join('')
  assert.equal(read(doc(groups(32))).shelves.length, 32)
  bad(doc(groups(33)))
  bad(doc(group('')))
  bad(doc(group(game, 'Café') + group(game, 'CAFE\u0301')))
  assert.equal(read(doc(group(game.repeat(512)))).entries.length, 1)
  bad(doc(group(game.repeat(513))))
  assert.equal(read(doc(group(sources(128)))).entries.length, 128)
  bad(doc(group(sources(129))))
})

test('SHOP-02 reject ambiguous sources, pins, personal controller identities and conflicting repeats', () => {
  for (const body of ['', folder + folder, source + folder, folder + pin, '<folder> Game</folder>',
    '<folder>Game </folder>', '<folder>.hidden/game</folder>', '<folder>Game<!--s--></folder>',
    '<repository>git@github.com:Studio/Example</repository>', source + pin.replace(/a/g, 'A'),
    source + pin.replace(/a/g, '0'), source + pin.slice(0, -10) + '</commit>', source + '<subdirectory>A</subdirectory>',
    folder + '<access type="account" url="https://example.org/"/>', folder + '<identity owner="1" repository="3"/>']) {
    bad(doc(group(item(body))))
  }
  for (const id of ['teleos.remote', 'solo', 'a.1', 'a.' + 'b'.repeat(95)]) {
    bad(doc(group('<controller id="' + id + '">' + source + '</controller>')))
  }
  const entry = item(source + pin + '<label>One</label>' + preview)
  for (const other of [item(source), item(source + pin, 'another.game'), item(folder),
    item(source + pin.replace(/a/g, 'b')), item(source + pin + '<label>Two</label>'),
    item(source + pin + preview.replace('game.png', 'two.png')),
    item(source + pin + '<screenshots>' + shot + '</screenshots>'),
    '<controller>' + source + pin + '</controller>']) bad(doc(group(entry) + group(other, 'More')))
})

test('SHOP-03 keep curated and fallback previews separate and require a pin before describing remote images', () => {
  const remote = '<screenshots source="repository">' + shot + '</screenshots>'
  for (const body of [preview, remote, '<subdirectory>Game</subdirectory>']) {
    bad(doc(group(item(source + body))))
    bad(doc(group(item(source + pin + body, ''))))
    assert.equal(read(doc(group(item(source + pin + body)))).entries[0].commit, 'a'.repeat(40))
  }
  for (const body of ['<screenshots/>', '<screenshots source="local">' + shot + '</screenshots>',
    '<screenshots>' + shot + shot.replace('game.png', 'GAME.png') + '</screenshots>',
    '<screenshots>' + shot.replace(/ caption="[^"]+"/, '') + '</screenshots>',
    '<cover src="game.exe"/>', '<cover src="game.jpg" mode="preferred"/>', remote + preview]) {
    bad(doc(group(item(source + pin + body))))
  }
  const frames = n => Array.from({ length: n }, (_, i) => preview.replace('game.', i + '.')).join('')
  assert.equal(read(doc(group(item(source + pin + frames(8))))).entries[0].previews.length, 8)
  bad(doc(group(item(source + pin + frames(9)))))
})

test('SHOP-04 and SHOP-14 read numeric constraints and access destinations without any authorization', () => {
  const identity = '<identity owner="1" repository="9223372036854775807"/>'
  const url = 'https://pay.example.org/purchase'
  const access = '<access type="purchase" url="' + url + '"/>'
  const entry = read(doc(group(item(source + identity + access)))).entries[0]
  assert.deepEqual(entry.identity, { owner: '1', repository: '9223372036854775807' })
  assert.deepEqual(entry.access, { type: 'purchase', url })
  for (const value of ['0', '-1', '01', '+1', '1e3', '9223372036854775808', '12345678901234567891']) {
    bad(doc(group(item(source + identity.replace('9223372036854775807', value)))))
  }
  for (const value of ['http://example.org', 'https://localhost', 'https://x.local', 'https://foo.localhost/',
    'https://127.0.0.1/', 'https://bad..org', 'https://-bad.org', 'https://@host.example.org/',
    'https://example.org:443', url + '?session', url + '#pin', url + '%2f', url + '\\file', url + ' space']) {
    bad(doc(group(item(source + access.replace(url, value)))))
  }
  bad(doc(group(item(source + access.replace('purchase', 'login')))))
})
