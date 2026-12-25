'use strict'
const assert = require('node:assert/strict')
const { spawnFixtureSync } = require('./fixture-input.cjs')
const { readers } = require('./mac-readers.cjs')
const { checkResults } = require('./recorded.cjs')
const { catalog } = require('../src/packages/catalog.cjs')

// Keep the shop tree empty. Repository listings describe data only.
// Local packages and shop-owned files are exercised in mac-validation.
const start = '<shop format="1"><id>example.games</id><name>Arcade</name><version>1</version>' +
  '<publisher>Studio</publisher><description>Play</description>'
const doc = (contents = '') => start + contents + '</shop>'
const group = (items, name = 'New') => '<collection name="' + name + '">' + items + '</collection>'
const item = (body, id = 'demo.game') => '<cartridge' + (id ? ' id="' + id + '"' : '') + '>' + body + '</cartridge>'
const source = '<repository>https://github.com/Studio/Example.git</repository>'
const pin = '<commit>' + 'a'.repeat(40) + '</commit>'
const game = item(source)
const pinned = extra => item(source + pin + extra)
const listing = body => doc(group(body))
const card = extra => listing(pinned(extra))
const sequence = (count, fn) => Array.from({ length: count }, (_, i) => fn(i)).join('')
const examples = new Set()
const add = xml => examples.add(xml)

add(doc())
add(listing(''))
add(listing(game))
add(listing(game.replaceAll('cartridge', 'controller')))
add(listing(game + item(source, '')))
add(listing(game + game.replaceAll('cartridge', 'controller')))
add(listing(game + game.replace('Example', 'Other')))
add(listing(pinned('') + game))
add(listing(pinned('') + item(source + pin.replace('aaa', 'bac'))))
add(listing(pinned('') + item(source + pin, 'other.game')))
add(doc(group(item(source + pin, '')) + group(pinned('<label>Mission</label>'), 'All')))
add(doc(group(game, ' NEW ') + group(game)))
add(doc(group(game, 'É') + group(game, 'e\u0301')))
add(doc('<theme><textColor>#AAbbCc</textColor><accentColor>#ef1234</accentColor></theme>'))

for (const n of [0, 1]) {
  add(doc().padEnd(256 * 1024 + n))
  add(doc('<!--ok-->'.repeat(4090 + n)))
  add(doc(sequence(32 + n, i => group(game, 'Set ' + i))))
  add(listing(game.repeat(512 + n)))
  add(listing(sequence(128 + n, i => item(source.replace('Example', 'Game-' + i), ''))))
  add(card('<subdirectory>' + 'a/'.repeat(63 + n) + 'last</subdirectory>'))
  add(card('<subdirectory>' + 'x'.repeat(255 + n) + '</subdirectory>'))
  const directory = ('a'.repeat(254) + '/').repeat(4) + 'x'.repeat(4 + n)
  add(card('<subdirectory>' + directory + '</subdirectory>'))
}

for (const header of ['\uFEFF', '<?xml version="1.0"?>', '<?xml version="1.0" encoding="UTF-8"?>',
  '<?xml version="1.1"?>', '<?test?>', '<!DOCTYPE shop>']) add(header + doc())
for (const extra of [' duplicate="1"', ' x:name="Test"', ' xmlns="urn:shop"']) add(doc().replace('<shop', '<shop' + extra))
for (const extra of ['<unknown/>', '<description/>', '<![CDATA[foo]]>', '\u0085', '\uFEFF', '\u200b', ' ', 'text']) add(doc(extra))
for (const policy of ['latest', 'version', 'commit', 'release', 'local', '']) {
  add(doc('<updatePolicy>' + policy + '</updatePolicy>'))
}
for (const version of ['0', 'v1', '1.0.0', '01', '1.0.0.0', '9223372036854775807', '9223372036854775808']) {
  add(doc().replace('>1<', '>' + version + '<'))
}
const identity = owner => '<identity owner="' + owner + '" repository="24"/>'
for (const owner of ['01', '+1', '-1', '0', '1', '9223372036854775807', '9223372036854775808']) add(card(identity(owner)))
const access = (url, type = 'purchase') => '<access type="' + type + '" url="' + url + '"/>'
for (const type of ['purchase', 'age-check', 'account', 'open']) add(card(access('https://shop.example/demo', type)))
for (const host of ['shop.example', 'shop.example/?x', 'shop.example/path#test', 'shop.example:443', 'app.local',
  'app.localhost', 'shop.example/valid+path', 'shop.example/%41', '@shop.example', '127.0.0.1',
  'shop.example/' + 'x'.repeat(491), 'shop.example/' + 'x'.repeat(492)]) add(card(access('https://' + host)))
const preview = (i, caption = 'Play') => '<preview src="media/' + i + '.png" caption="' + caption + '"/>'
const shots = body => '<screenshots source="repository">' + body.replaceAll('<preview', '<screenshot') + '</screenshots>'
for (const count of [0, 1, 8, 9]) {
  const frames = sequence(count, i => preview(i))
  add(card(frames))
  add(card(shots(frames)))
  add(listing(item(source + frames)))
  add(listing(item(source + pin + frames, '')))
}
add(card(preview('a') + preview('A')))
add(card(shots(preview('a') + preview('A'))))
add(card(preview(1) + shots(preview(2))))
add(listing(pinned(preview(1)) + pinned(shots(preview(2)))))
for (const path of ['demo', ' demo', '../demo', 'demo//game', 'demo.v1/旧', '.git', 'a:b']) {
  add(card('<subdirectory>' + path + '</subdirectory>'))
}
const copy = (tag, value) => '<' + tag + '>' + value + '</' + tag + '>'
for (const make of [v => identity(v === 'A' ? 1 : 2), v => access('https://shop.example/' + v),
  v => preview(1, v), v => shots(preview(1, v)), ...['label', 'note', 'genre', 'description'].map(tag => v => copy(tag, v))]) {
  add(listing(pinned('') + pinned(make('A'))))
  add(listing(pinned(make('A')) + pinned(make('A'))))
  add(listing(pinned(make('A')) + pinned(make('B'))))
}
for (const [limit, make] of [
  [80, v => doc().replace('Arcade', v)], [100, v => doc().replace('Studio', v)], [480, v => doc().replace('Play', v)],
  [80, v => doc(group(game, v))], [160, v => card(preview(1, v))], [160, v => card(shots(preview(1, v)))],
  [80, v => card(copy('label', v))], [240, v => card(copy('note', v))],
  [40, v => card(copy('genre', v))], [480, v => card(copy('description', v))]
]) {
  for (const v of ['a'.repeat(limit), 'a'.repeat(limit + 1), 'e\u0301'.repeat(limit), '🍎'.repeat(limit),
    '🇺🇸'.repeat(limit), 'a' + '\u0301'.repeat(limit * 2), 'a\u200db', '&#x85;Hi&#x85;', 'a&#x202e;b',
    '\uFEFFHi', 'Hi\u200b', ' &#x20;Hi ', 'A&#x2028;B', 'A&#x9;B', 'A&amp;B', '']) add(make(v))
}
for (const make of [v => copy('label', v), v => preview(2, v), v => shots(preview(2, v))]) {
  add(listing(pinned(make('É')) + pinned(make('E\u0301'))))
}

for (const pad of ['\uFEFF','&#xfeff;', '&#8203;','&#x85;', '&#x9;', '\u202f','\u00a0','\u200d','\u2060','\u3000','\u2028']) {
  for (const value of [pad+'Hi', 'Hi'+pad, 'H'+pad+'i']) {
    add(doc().replace('Arcade', value))
    add(doc(group(game, value)))
  }
}
for (const value of ['é','É','e\u0301']) {
  const dir = v => '<subdirectory>' + v + '</subdirectory>'
  add(listing(pinned(dir('é')) + pinned(dir(value))))
  add(doc(group(pinned(dir('é'))) + group(pinned(dir(value)),'Two')))
  add(listing(pinned(preview('é')) + pinned(preview(value))))
}
for(const v of ['\uFEFF','&#xfeff;','&#x85;','\u200b']) {
  add(doc().replace('>1<','>'+v+'1<'))
  add(doc().replace('>1<','>1'+v+'<'))
  add(doc().replace('>example.games<','>'+v+'example.games<'))
  add(doc().replace('>example.games<','>example.games'+v+'<'))
}

for (const name of [' ', 'Arcade', '#12 4', 'Demo &amp; Co', 'Demo &#x1F3AE;', 'A&#xD;B', 'Moon &#10; Room',
  'a\tb', 'a\nb', 'a\r\nb', 'a\rb', '¡Fiesta!', '雪'.repeat(80), 'x\u0301'.repeat(81),
  'a' + '\u0301'.repeat(159), 'a' + '\u0301'.repeat(159) + 'b', 'a' + '\u0301'.repeat(158) + '🍎']) {
  add(doc(group(game, name)))
  add(doc().replace('Arcade', name))
}
for (const value of ['a', 'Demo', 'a.b', 'a-b', 'com.example.pack', 'a..b', 'a.b-', '.b', 'a.b.extra',
  'a'.repeat(63) + '.b', 'a'.repeat(64) + '.b', 'a'.repeat(62) + '.' + 'b'.repeat(57),
  'a'.repeat(62) + '.' + 'b'.repeat(58)]) {
  add(doc().replace('example.games', value))
  add(listing(item(source, value)))
  add(listing(item(source, value).replaceAll('cartridge', 'controller')))
}
for (const suffix of ['/', '.git', '/Sub', '?query', '#frag', '%2F', '.', '--', '_', ' ', '🚀']) {
  add(listing(game.replace('Example.git', 'Example' + suffix)))
}
for (const commit of ['0'.repeat(40), 'a'.repeat(39), 'a'.repeat(41), 'AB'.repeat(20), '07'.repeat(20)]) {
  add(listing(item(source + copy('commit', commit))))
}
for (const pair of [['abc', 'ABC'], ['É', 'E\u0301'], ['café', 'CAFE'], ['Σ', 'σ'], ['SS', 'ß'],
  ['ΟΣ', 'οσ'], ['ΟΣ', 'ος'], ['ΣΣ', 'σσ'], ['İ', 'i\u0307'], ['I', 'ı'], ['ẞ', 'ss'], ['ς', 'Σ']]) {
  add(doc(group(game, pair[0]) + group(game, pair[1])))
  add(card(preview(pair[0]) + preview(pair[1])))
}
for (const extra of [preview('a'), shots(preview('b')), '<subdirectory>Folder</subdirectory>']) {
  add(listing(item(source + extra)))
  add(listing(item(source + pin + extra, '')))
}
add(listing(item(source, '') + item(source.replace('Example', 'Beta'), 'demo.game')))
add(listing(item(source, 'demo.game') + item(source.replace('Example', 'Beta'), 'demo.game').replaceAll('cartridge', 'controller')))
add(listing(game + game.replace('Studio/Example.git', 'studio/example')))
add(listing(game + game.replace('Studio/Example.git', 'studio/example').replace('demo.game', 'demo.other')))
add(listing(pinned(identity(1)) + pinned(identity(2))))
add(listing(pinned(shots(preview(1) + preview(2))) + pinned(shots(preview(2) + preview(1)))))
add(listing(pinned(preview('blue')) + pinned(preview('Blue'))))
add(listing(pinned(identity(1) + shots(preview(1))) + pinned(access('https://shop.example/app') + copy('label', 'Demo'))))

const cases = Array.from(examples, xml => Buffer.from(xml))

const swift = String.raw`import Foundation

@main enum ReadShops {
    static func entry(_ item: ShopEntry) -> [String: Any] {
        let gallery = item.presentation.screenshots
        let pictures = gallery?.frames ?? item.previews
        let copy = [item.label ?? "", item.note ?? "", item.presentation.summary ?? "", item.presentation.genre ?? ""]
        let source = [item.id, item.expectedID ?? "", item.commit ?? "", item.subdirectory ?? ""]
        let owner = item.identity.map { [String($0.owner), String($0.repository)] } ?? []
        let access = item.access.map { [$0.purpose.rawValue, $0.destination.absoluteString] } ?? []
        return ["source": source, "copy": copy, "identity": owner, "access": access,
                "media": gallery?.source.rawValue ?? "", "frames": pictures.map { [$0.src, $0.caption] }]
    }

    static func read(_ shop: ShopCatalog) -> [String: Any] {
        let name = [shop.id, shop.name, shop.publisher, shop.summary, shop.version, shop.updatePolicy.rawValue]
        return ["shop": name, "theme": [shop.theme?.accentColor ?? "", shop.theme?.textColor ?? ""],
                "manifest": shop.manifestDigest, "revision": shop.collectionRevision,
                "shelves": shop.collections.map { [$0.name] + $0.members }, "items": shop.entries.map(entry)]
    }

    static func main() throws {
        let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        while let line = readLine(), let data = Data(base64Encoded: line) {
            do {
                let shop = try ShopCatalog(at: root, savedManifest: data)
                let result = try JSONSerialization.data(withJSONObject: read(shop))
                print(String(decoding: result, as: UTF8.self))
            } catch {
                print("null")
            }
        }
    }
}
`

function summary(shop) {
  const { id, name, publisher, description, version, policy, theme, manifest, collectionRevision } = shop
  return {
    shop: [id, name, publisher, description, version, policy],
    theme: [theme.accentColor ?? '', theme.textColor ?? ''], manifest, revision: collectionRevision,
    shelves: shop.shelves.map(({ name, members }) => [name, ...members]),
    items: shop.entries.map(item => ({
      source: [item.id, item.expectedID ?? '', item.commit ?? '', item.subdirectory ?? ''],
      copy: [item.label ?? '', item.note ?? '', item.description ?? '', item.genre ?? ''],
      identity: item.identity ? [item.identity.owner, item.identity.repository] : [],
      access: item.access ? [item.access.type, item.access.url] : [],
      media: item.screenshots?.source ?? '',
      frames: (item.screenshots?.frames ?? item.previews ?? []).map(image => [image.src, image.caption])
    }))
  }
}

function reference() {
  return readers(({ home, env, compile }) => {
    const exe = compile(swift)
    const result = spawnFixtureSync(exe, [], {
      cwd: home, env, input: cases.map(data => data.toString('base64')).join('\n') + '\n',
      encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 ** 2, killSignal: 'SIGKILL',
      stdio: ['pipe', 'pipe', 'inherit']
    })
    if (result.error) throw result.error
    assert.equal(result.status, 0)
    return result.stdout.trimEnd().split('\n').map(line => JSON.parse(line))
  })
}

function check(live = false) {
  const catalogs = cases.map(bytes => {
    let shop
    try { shop = catalog(bytes) } catch (error) { assert.equal(error.constructor, Error) }
    return shop ? summary(shop) : null
  })
  // No collections is distinct from a supplied but empty collection.
  assert.deepEqual(catalogs[0].shelves, [])
  assert.equal(catalogs[1], null)
  checkResults('shops', [...examples], { catalogs }, live ? { catalogs: reference() } : undefined)
  const accepted = catalogs.filter(Boolean).length
  return { accepted, rejected: cases.length - accepted }
}

if (require.main === module) console.log(JSON.stringify(check(true)))
module.exports = () => check()
