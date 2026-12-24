'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { gameID, readGame, gameListing, declaration } = require('../src/packages/cartridge.cjs')
const { reviewedGame } = require('../src/runtime/package.cjs')
const { encode } = require('../src/photos/pixels.cjs')

const text = '<cartridge schema="1" id="sample.flight"><title>Moon</title><runtime type="web"/></cartridge>'
const data = input => Buffer.from(input)
const add = field => text.replace('</cartridge>', field + '</cartridge>')
const runtime = value => text.replace('type="web"', 'type="web" ' + value)
const packageFiles = manifest => new Map([['cartridge.xml', data(manifest)], ['index.html', data('Hello')]])
const parse = xml => readGame(packageFiles(xml))

test('CART-02 validate cartridge label and manifest bounds before opening files', () => {
  assert.equal(gameID('one'), true)
  assert.equal(gameID('a'.repeat(63) + '.' + 'b'.repeat(56)), true)
  for (const value of ['x'.repeat(64), 'a'.repeat(63) + '.' + 'b'.repeat(57), 'A', '-y', '0', 'a.a-',
    'a..b', 'a.1', '.a', '', 'm/other', 'a_b', 'ab\n', '1.2.3.4']) assert.ok(!gameID(value))
  for (const input of [text.replace('"1"', '"2"'), text.replace('Moon', ' '.repeat(3)),
    text.replace('Moon', 'x'.repeat(81)), text.replace('web', 'native'), add('<runtime type="web"/>'),
    add('<title>Duplicate</title>'), add('<updated>2025-02-29</updated>'), add('<players min="2"/>'),
    add('<players max="5"/>'), add('<players min="0"/>'), add('<developerLog src="index.html"/>'),
    add('<input gamepads="unsupported"/>'), add('<updatePolicy>release</updatePolicy>'),
    runtime('suspension="pause"'), runtime('network="http"'), runtime('viewportWidth="3841"'),
    runtime('viewportWidth="639"'), runtime('entry="missing.html"'), runtime('entry="index.js"'),
    '<!DOCTYPE cartridge>' + text, text.padEnd(8 * 1024 ** 2 + 1)]) assert.throws(() => parse(input))
})

test('CART-02 installed text counts visible characters and bounds combining sequences', () => {
  for (const symbol of ['e\u0301', '🎮️', '👨‍👩‍👧‍👦', '🇨🇦', '🏌🏽‍♀️']) {
    const title = symbol.repeat(80)
    const xml = text.replace('Moon', title)
    assert.equal(parse(xml).info.title, title)
    assert.throws(() => parse(text.replace('Moon', title + 'x')))
    assert.throws(() => declaration(data(xml)))
    assert.throws(() => readGame(packageFiles(xml), { shop: true }))
  }
  const long = 'e\u0301'.repeat(480)
  assert.equal(parse(add('<description>' + long + '</description>')).info.description, long)
  assert.throws(() => parse(add('<description>' + long + 'A</description>')))
  for (const unsafe of ['A\u200DB', 'A\u202EB', 'a\u2066b', 'B\u200C', 'x\u200By',
    'a' + '\u0301'.repeat(1280), '👩‍👧\u200D', '🔴\u200DA']) {
    assert.throws(() => parse(text.replace('Moon', unsafe)))
  }
})

test('CART-03 only XML whitespace may surround a minimum version', () => {
  const version = value => parse(add('<minimumTeleOSVersion>' + value + '</minimumTeleOSVersion>')).minimum
  assert.equal(version('\t 1.2.3&#13;\n'), '1.2.3')
  for (const text of ['&#xA0;1', '1&#xFEFF;', '1&#x2003;', '&#x85;1', '1\t.0', ' ']) {
    assert.throws(() => version(text))
  }
})

test('CART-02 flatten installed display text in document order and hash the original manifest', () => {
  const xml = add('<custom/><developer>A <i>Test</i></developer><genre>2<sup>D</sup></genre>' +
    '<description>First\r\nSecond<![CDATA[\r\n<fly> &amp;]]></description>' +
    '<controls>Up&#x9;Down\n<b>A</b> &amp; B</controls>')
    .replace('Moon', 'Moon <b>&amp; <em>Stars</em></b> <![CDATA[<Sky> &]]> Light')
  const files = packageFiles(xml)
  const game = readGame(files)
  assert.equal(game.info.title, 'Moon & Stars <Sky> & Light')
  assert.equal(game.metadata.title, game.info.title)
  assert.equal(game.info.description, 'First\nSecond\r\n<fly> &amp;')
  assert.equal(game.info.controls, 'Up\tDown\nA & B')
  assert.equal(game.info.developer, 'A Test')
  assert.equal(game.info.genre, '2D')
  assert.equal(game.manifest, createHash('sha256').update(xml).digest('hex'))
  assert.equal(reviewedGame(files).metadata.title, game.info.title)
  assert.equal(game.network, 'offline')
  assert.equal(parse(text.replace('Moon', 'a<![CDATA[]]><br/>b')).info.title, 'ab')
})

test('CART-02 installed display syntax never reaches a shop, preview or release declaration', () => {
  for (const xml of [add('<custom/>'), add('<custom name="tag">ignored</custom>'),
    add('<version><![CDATA[2]]></version>'), add('<updated><![CDATA[2024-02-29]]></updated>'),
    add('<minimumTeleOSVersion><![CDATA[2.1.0]]></minimumTeleOSVersion>'),
    add('<updatePolicy><![CDATA[commit]]></updatePolicy>'),
    add('<repository><![CDATA[https://github.com/example/game]]></repository>'),
    text.replace('Moon', '<span lang="en">Moon</span>'), text.replace('Moon', '<![CDATA[Moon]]>'),
    text.replace('Moon', '<b>Moon</b>'), add('<controls>A\nB</controls>'),
    add('<genre>Space <em>Flight</em></genre>')]) {
    const files = packageFiles(xml)
    assert.equal(parse(xml).info.title, 'Moon')
    assert.throws(() => declaration(data(xml)))
    assert.throws(() => readGame(files, { shop: true }))
    assert.throws(() => gameListing(files, () => true))
  }
})

test('CART-02 installed labels use nested text and ignore decorations and extensions', () => {
  const xml = add('<custom type="test"><runtime network="https"/><version>5</version>' +
    '<input gamepads="horipad-native"/><repository>https://github.com/example/game</repository></custom>' +
    '<controls>A<!-- &amp; -->B</controls><developer>Name<!--\r\nNext--></developer>' +
    '<version lang="en"><sup>1.</sup>0</version><updated>2024-<em>02-29</em></updated>')
    .replace('Moon', '<runtime network="https"/><b class="red">M</b><span lang="en">oo</span>n')
    .replace('<title>', '<title lang="en">')
  // A multiline developer label fails even if part of it is a comment.
  assert.throws(() => parse(xml))
  const clean = xml.replace('Name<!--\r\nNext-->', 'Name<!-- X -->')
  const game = parse(clean)
  assert.equal(game.info.title, 'Moon')
  assert.equal(game.info.developer, 'Name X')
  assert.equal(game.info.controls, 'A &amp; B')
  assert.equal(game.info.version, '1.0')
  assert.equal(game.info.updated, '2024-02-29')
  assert.equal(game.metadata.rawHoripad, false)
  assert.equal(game.repository, undefined)
  assert.equal(game.network, 'offline')
  assert.equal(game.manifest, createHash('sha256').update(clean).digest('hex'))
  assert.throws(() => parse(clean.replace('<runtime type="web"/>', '')))
  assert.equal(parse(add('<custom><![CDATA[extra]]></custom>')).info.title, 'Moon')
  assert.equal(parse(text.replace('Moon', 'A<script>B</script><i><version>C</version></i>')).info.title, 'ABC')
})

test('CART-03 enforce the single direct minimum even in ignored XML and inline labels', () => {
  const requirement = '<minimumTeleOSVersion>1</minimumTeleOSVersion>'
  for (const hidden of [requirement, '<span minimumTeleOSVersion="1"/>', '<b>' + requirement + '</b>']) {
    for (const xml of [text.replace('Moon', 'Moon' + hidden), add('<custom>' + hidden + '</custom>')]) {
      assert.throws(() => parse(xml), /requirement/)
      assert.throws(() => parse(xml.replace('</cartridge>', requirement + '</cartridge>')), /requirement/)
    }
  }
  assert.throws(() => parse(add('<custom minimumTeleOSVersion="2"/>')))
  assert.throws(() => parse(add('<version minimumTeleOSVersion="2">3</version>')))
  assert.throws(() => parse(text.replace('<title>', '<title minimumTeleOSVersion="1">')))
})

test('CART-03 literal sections still obey version, source, update and access checks', () => {
  const game = parse(add('<version><![CDATA[1.2.3]]></version><updatePolicy><![CDATA[release]]></updatePolicy>' +
    '<minimumTeleOSVersion>1<![CDATA[.0]]></minimumTeleOSVersion>' +
    '<repository><![CDATA[https://github.com/example/game]]></repository>'))
  assert.equal(game.info.version, '1.2.3')
  assert.equal(game.minimum, '1.0')
  assert.equal(game.policy, 'release')
  assert.equal(game.repository, 'https://github.com/example/game')
  for (const version of ['<version><b>1.2.3</b></version>', '<version a="1">1.2.3</version>',
    '<version>1.<!--2.-->3</version>']) {
    assert.equal(parse(add(version + '<updatePolicy>commit</updatePolicy>')).info.version, '1.2.3')
    for (const policy of ['release', 'version']) {
      assert.throws(() => parse(add(version + '<updatePolicy>' + policy + '</updatePolicy>')))
    }
  }
  assert.throws(() => parse(add('<minimumTeleOSVersion><![CDATA[02.0]]></minimumTeleOSVersion>')))
  assert.throws(() => parse(add('<repository><![CDATA[https://example.com/me/foo]]></repository>')))
  assert.throws(() => parse(add('<updatePolicy><![CDATA[unknown]]></updatePolicy>')))
  assert.throws(() => parse(add('<version><![CDATA[v1]]></version><updatePolicy>release</updatePolicy>')))
  assert.throws(() => reviewedGame(packageFiles(runtime('network="https"')
    .replace('Moon', '<runtime network="offline"/>Moon'))), /separate review/)
})

test('CART-02 keep inline text out of policy, source, structure and asset declarations', () => {
  for (const field of [
    '<custom x="a" x="b"/>', '<custom>&invalid;</custom>', '<custom><unclosed></custom>',
    '<custom/><runtime/>', '<custom/><title/>', '<custom/><input bad="1"/>',
    '<minimumTeleOSVersion/>', '<minimumTeleOSVersion><b>2</b></minimumTeleOSVersion>',
    '<minimumTeleOSVersion>1<!--2--></minimumTeleOSVersion>',
    '<updatePolicy>re<!--l-->ease</updatePolicy>', '<repository>https://git<!--hub-->.com/me/game</repository>',
    '<icon encoding="base64"><![CDATA[AA==]]></icon>', '<runtime><![CDATA[]]></runtime>',
    '<repository><span>https://github.com/example/game</span></repository>',
    '<shopListing><description><b>Text</b></description></shopListing>'
  ]) assert.throws(() => parse(add(field)))
  for (const title of [
    'A<b xmlns="test">B</b>', 'A<runtime x="1" x="2"/>B', 'A<custom/>B<custom>', '<b></b>', 'A\nB',
    'A<![CDATA[missing end', 'A<![CDATA[bad ]]>]]>', 'A<![CDATA[<!DOCTYPE demo>]]>',
    'A<![CDATA[<?unsafe?>]]>', 'A<![CDATA[<!ENTITY test "text">]]>', 'A<![CDATA[B]]>&unknown;',
    'A' + '<![CDATA[]]>'.repeat(4094), '<i>'.repeat(15) + 'A' + '</i>'.repeat(15),
    'A<![CDATA[' + 'x'.repeat(80) + ']]>', 'A<b>' + 'x'.repeat(80) + '</b>'
  ]) assert.throws(() => parse(text.replace('Moon', title)))
  assert.throws(() => parse(add('<description>A&#x85;B</description>')))
  assert.throws(() => parse(add('<controls>A&#x202E;B</controls>')))
  assert.throws(() => reviewedGame(packageFiles(runtime('network="https"')
    .replace('Moon', '<![CDATA[Offline]]>'))), /separate review/)
})

test('WEB-02 installed selectors share the 8 MiB manifest limit and remote offers stay bounded', () => {
  for (const key of ['controllerPanel', 'windowedOnly']) {
    const field = value => add('<input ' + key + '="' + value + '"/>')
    const local = '#' + 'é'.repeat(2048)
    const remote = 'é'.repeat(512)
    assert.equal(parse(field(local)).metadata[key === 'controllerPanel' ? 'panel' : key], local)
    assert.doesNotThrow(() => declaration(data(field(remote))))
    assert.throws(() => declaration(data(field(remote + 'A'))), /selector/)
    assert.throws(() => readGame(packageFiles(field(remote + 'A')), { shop: true }), /selector/)
    assert.throws(() => gameListing(packageFiles(field(remote + 'A')), () => true), /selector/)
  }
  const combined = value => add('<input controllerPanel="#' + value + '" windowedOnly="#&#xe9;"/>')
  const value = 'x'.repeat(8 * 1024 ** 2 - Buffer.byteLength(combined('')))
  const { metadata } = parse(combined(value))
  assert.equal(metadata.panel, '#' + value)
  assert.equal(metadata.windowedOnly, '#é')
  assert.throws(() => parse(combined(value + 'x')), /manifest size/)
})

test('CART-03 preserve web defaults, exact declared data and the distinction between review and execution', () => {
  const game = parse(text)
  assert.equal(game.entry, 'index.html')
  assert.equal(game.prefix, '')
  assert.equal(game.info.hasLog, false)
  assert.equal(game.network, 'offline')
  assert.deepEqual(game.metadata, { id: 'sample.flight', title: 'Moon', version: undefined, minPlayers: 1,
    maxPlayers: 1, managed: true, rawHoripad: false, panel: null, windowedOnly: null, viewportWidth: null })
  assert.equal(game.info.entryHash, createHash('sha256').update('Hello').digest('hex'))
  const files = packageFiles(add('<version>1.0</version><minimumTeleOSVersion>99.0</minimumTeleOSVersion>' +
    '<input controllerPanel="#players" windowedOnly=".file" gamepads="horipad-native"/>' +
    '<updated>2024-02-29</updated><players min="2" max="4"/><developerLog src="log.htm"/>')
    .replace('type="web"', 'type="web" viewportWidth="640" suspension="cooperative" network="https"'))
  files.set('log.htm', data('Log'))
  const other = readGame(files)
  assert.equal(other.metadata.managed, false)
  assert.equal(other.metadata.panel, '#players')
  assert.equal(other.metadata.windowedOnly, '.file')
  assert.equal(other.metadata.rawHoripad, true)
  assert.equal(other.metadata.viewportWidth, 640)
  assert.equal(other.metadata.maxPlayers, 4)
  assert.equal(other.minimum, '99.0')
  assert.throws(() => reviewedGame(files), /separate review/)
  files.set('index.html', Buffer.alloc(2 * 1024 ** 2 + 1))
  assert.equal(readGame(files).info.entryHash, null)
})

test('CART-03 read padded local attributes consistently without changing the approved bytes', () => {
  const xml = '<cartridge schema=" 1 " id="&#x85;sample.flight "><title>&#x200b;Moon&#x85;</title>' +
    '<players min=" 2 " max="4 "/><input gamepads=" horipad-native " controllerPanel=" #a "/>' +
    '<runtime type=" web " root=" site " entry=" index.html " network=" https " viewportWidth=" 800 "/>' +
    '<developerLog src=" log.htm "><source html=" src/log.htm " assets=" public ">' +
    '<import path=" src/style " bundle=" assets/style.css "/></source></developerLog></cartridge>'
  const files = new Map([['cartridge.xml', data(xml)], ['site/index.html', data('Page')], ['site/log.htm', data('Log')]])
  const game = readGame(files)
  assert.equal(game.id, 'sample.flight')
  assert.equal(game.info.title, 'Moon')
  assert.equal(game.info.minPlayers, 2)
  assert.equal(game.info.maxPlayers, 4)
  assert.equal(game.metadata.panel, '#a')
  assert.equal(game.metadata.rawHoripad, true)
  assert.equal(game.metadata.viewportWidth, 800)
  assert.equal(game.network, 'https')
  assert.equal(game.log, 'log.htm')
  assert.equal(game.source.imports.get('src/style'), 'assets/style.css')
  assert.equal(game.manifest, createHash('sha256').update(xml).digest('hex'))
  assert.throws(() => reviewedGame(files), /separate review/)
  assert.equal(reviewedGame(files, { reviewNetwork: true }).access.entry, 'teleos://sample.flight/index.html')
  for (const attrs of ['root=" . "', 'entry=" index.html "']) {
    const local = packageFiles(runtime(attrs))
    assert.equal(readGame(local).entry, 'index.html')
    assert.throws(() => declaration(local.get('cartridge.xml')))
    assert.throws(() => readGame(local, { shop: true }))
    assert.throws(() => gameListing(local, () => true))
  }
  assert.throws(() => parse(runtime('root=" ../private "')))
  assert.throws(() => parse(runtime('entry=" .GiT/index.html "')))
  assert.throws(() => parse(add('<updatePolicy>commit&#xFEFF;</updatePolicy>')))
  assert.throws(() => parse(add('<repository>https://github.com/example/game&#xFEFF;</repository>')))
  assert.throws(() => parse(add('<repository> </repository>')))
})

test('CART-03 validate local and embedded cover art without resolving other files', () => {
  const cover = encode({ width: 1, height: 1, rgba: Buffer.from([5, 4, 3, 255]) })
  const inline = parse(add('<icon encoding="base64">\n' + cover.toString('base64') + '\n</icon>'))
  assert.equal(inline.icon.width, 1)
  assert.deepEqual(inline.icon.bytes, cover)
  const files = packageFiles(add('<icon src="art/cover.png"/>'))
  assert.throws(() => readGame(files))
  files.set('art/cover.png', cover)
  assert.equal(readGame(files).icon.format, 'png')
  files.set('cartridge.xml', data(add('<icon src="art/75%.png"/>')))
  files.set('art/75%.png', cover)
  assert.equal(readGame(files).icon.src, 'art/75%.png')
  assert.throws(() => readGame(files, { shop: true }))
  for (const field of ['<icon encoding="base64">invalid!</icon>', '<icon src="cover" encoding="base64"/>',
    '<icon src="https://invalid/a.png"/>']) assert.throws(() => parse(add(field)))
})

test('CART-04 keep root, entry, imports and icons inside the approved snapshot', () => {
  for (const bad of ['', '.', '..', '../../file', '/absolute', 'C:/a', 'a\\b', '.GIT/config', 'a/.git/HEAD',
    'a//b', 'a/./b', 'x%2fy', '~', 'src/.env', 'a:b', 'a#b']) {
    const files = packageFiles(runtime('entry="' + bad + '.html"'))
    files.set(bad + '.html', data('test'))
    if (bad !== '..' && bad !== '.') assert.throws(() => readGame(files), bad)
    if (bad === '.') continue
    const nested = packageFiles(runtime('root="' + bad + '"'))
    nested.set(bad + '/index.html', data('inside'))
    assert.throws(() => readGame(nested), bad)
  }
})

test('LOG-02 development mounts are reader-only with exact bundle matching and all-or-nothing fallback', async () => {
  const manifest = add('<developerLog src="log.html"><source html="src/log.html" assets="public">' +
    '<import path="src/log.ts" bundle="bundles/log-*.mjs"/><import path="styles" bundle="site.css"/>' +
    '</source></developerLog>').replace('type="web"', 'type="web" root="dist"')
  const files = packageFiles(manifest)
  for (const [name, value] of Object.entries({
    'dist/index.html': 'entry', 'dist/log.html': 'built', 'src/log.html': 'current',
    'src/log.ts': 'source', 'public/cover.png': 'mounted', 'dist/site.css': 'body{}',
    'dist/bundles/log-2026.mjs': 'export default 2'
  })) files.set(name, data(value))
  const { access, reader } = reviewedGame(files)
  const get = (grant, name) => grant.serve(new Request(grant.origin + name))
  assert.equal(await get(access, 'log.html').text(), 'built')
  assert.equal(await get(reader, 'log.html').text(), 'current')
  assert.equal(await get(reader, 'cover.png').text(), 'mounted')
  assert.equal(get(access, 'cover.png').status, 404)
  assert.equal(get(access, 'src/log.ts').status, 404)
  assert.match(get(reader, 'src/log.ts').headers.get('Content-Type'), /javascript/)
  assert.equal(await get(reader, 'src/log.ts').text(), 'import "/bundles/log-2026.mjs";')
  assert.equal(await get(reader, 'styles').text(), '@import url("/site.css");')
  for (const missing of ['dist/site.css', 'src/log.html', 'public/cover.png', 'dist/bundles/log-2026.mjs']) {
    const changed = new Map(files)
    changed.delete(missing)
    assert.equal(reviewedGame(changed).reader, undefined)
  }
  files.set('dist/bundles/log-new.mjs', data('not unique'))
  assert.equal(reviewedGame(files).reader, undefined)
  for (const bad of ['../log.js', 'bundle*/log.js', 'src/a.ts', 'out/**.css']) {
    files.set('cartridge.xml', data(manifest.replace('bundles/log-*.mjs', bad)))
    assert.throws(() => reviewedGame(files))
  }
})

test('LOG-02 the source log encodes literal file names only when creating the import URL', async () => {
  const manifest = add('<developerLog src="log%.html"><source html="src/log%.html" assets="preview%">' +
    '<import path="src/dev%20file.ts" bundle="assets/log%20*.mjs"/></source></developerLog>')
    .replace('type="web"', 'type="web" root="dist%"')
  const files = packageFiles(manifest)
  for (const [name, value] of Object.entries({
    'dist%/index.html': 'main', 'dist%/log%.html': 'compiled', 'src/log%.html': 'source',
    'preview%/file%.txt': 'preview', 'dist%/assets/log%201.mjs': 'export default 1'
  })) files.set(name, data(value))
  const { access, reader } = reviewedGame(files)
  assert.equal(access.log, reader.log)
  assert.equal(await reader.serve(new Request(reader.log)).text(), 'source')
  assert.equal(await access.serve(new Request(reader.log)).text(), 'compiled')
  const get = name => reader.serve(new Request(reader.origin + name))
  assert.equal(await get('file%25.txt').text(), 'preview')
  assert.equal(await get('src/dev%2520file.ts').text(), 'import "/assets/log%25201.mjs";')
  assert.equal(get('src/dev%20file.ts').status, 404)
  assert.equal(await get('assets/log%25201.mjs').text(), 'export default 1')
})

test('CART-07 read the real offline diagnostic from a captured package', () => {
  const base = path.resolve(__dirname, '../vendor/contract/fixtures/Bench')
  const names = ['cartridge.xml', ...fs.readdirSync(path.join(base, 'site')).map(n => 'site/' + n)]
  const files = new Map(names.map(n => [n, fs.readFileSync(path.join(base, n))]))
  const game = reviewedGame(files)
  assert.equal(game.metadata.id, 'example.bench')
  assert.equal(game.access.entry, 'teleos://example.bench/index.html')
  assert.equal(game.access.log, 'teleos://example.bench/log.html')
  assert.ok(!game.access.owns('teleos://example.bench/cartridge.xml'))
})
