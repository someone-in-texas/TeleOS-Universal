'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { project, candidates, fingerprint, exportPath } = require('../src/packages/project.cjs')
const { reviewedGame } = require('../src/runtime/package.cjs')
const { releaseInfo } = require('../src/updates/manifest.cjs')
const { readGame, gameListing } = require('../src/packages/cartridge.cjs')
const { scratch } = require('../tools/scratch.cjs')
const { validate } = require('../tools/validate.cjs')

const xml = '<cartridge schema="1" id="demo.race"><title>Road</title><runtime type="web" root="site"/></cartridge>'
const example = path.resolve(__dirname, '../vendor/contract/fixtures/Bench')
const command = '--validate-cartridge'

function setup(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'projects-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const put = (file, value) => {
    const full = path.join(base, file)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, value)
    return full
  }
  const create = (name, text = xml) => {
    put(name + '/cartridge.xml', text)
    put(name + '/site/index.html', '<!doctype html><script src="demo.js"></script>')
    put(name + '/site/demo.js', 'throw Error("validator executed the game")')
    return path.join(base, name)
  }
  return { base, put, create }
}

test('CART-01 discovery stops at a direct manifest and skips hidden and reserved folders', t => {
  const { base, put, create } = setup(t)
  const z = create('Z')
  const a = create('A game')
  for (const name of ['.hidden', 'myShOpS', 'other/deep', 'node_modules']) create(name)
  assert.deepEqual(candidates(base), [a, z])
  put('cartridge.xml', 'invalid')
  assert.deepEqual(candidates(base), [base])
  assert.throws(() => project(base))
})

test('CART-04 read a literal percent sign in local game paths without decoding the filename', async t => {
  const { base, put, create } = setup(t)
  for (const network of ['https', 'offline']) {
    const text = xml.replace('root="site"', 'root="site" entry="%20.html" network="' + network + '"')
    const manifest = text.replace('</cartridge>', '<developerLog src="100%.html"/></cartridge>')
    const folder = create(network, manifest)
    put(network + '/site/%20.html', 'main')
    put(network + '/site/100%.html', 'log')
    put(network + '/site/A%20B.txt', 'literal')
    put(network + '/site/A B.txt', 'space')
    assert.equal(releaseInfo('game', Buffer.from(manifest)).network, network)
    assert.ok(candidates(base).includes(folder))
    const { files } = project(folder)
    if (network === 'https') assert.throws(() => reviewedGame(files), /separate review/)
    const { access } = reviewedGame(files, { reviewNetwork: true })
    assert.equal(access.entry, access.origin + '%2520.html')
    assert.equal(access.log, access.origin + '100%25.html')
    const body = url => access.serve({ method: 'GET', url, headers: new Headers() }).text()
    assert.equal(await body(access.entry), 'main')
    assert.equal(await body(access.log), 'log')
    assert.equal(await body(access.origin + 'A%2520B.txt'), 'literal')
    assert.equal(await body(access.origin + 'A%20B.txt'), 'space')
    assert.equal(access.document(access.origin + '%20.html'), false)
    assert.equal(access.document(access.origin + '%252520.html'), false)
    assert.throws(() => readGame(files, { shop: true }))
    assert.throws(() => gameListing(files, () => true))
    assert.equal(exportPath('site/%20.html', false), false)
  }
})

test('CART-04 a local name cannot encode a delimiter, traversal or a control byte', t => {
  const { put, create } = setup(t)
  const folder = create('Bad')
  for (const name of ['%2e%2E', 'a%2Fb', 'x%5cy', '%00', '%0a', '%23', '%3F', '%3a', '%252f']) {
    const file = put('Bad/site/' + name + '.html', 'body')
    const bytes = Buffer.from(xml.replace('root="site"', 'root="site" entry="' + name + '.html"'))
    assert.throws(() => releaseInfo('game', bytes), name)
    assert.throws(() => project(folder), name)
    fs.unlinkSync(file)
  }
})

test('CART-02 cartridge check works on a single folder or file, without running the game', t => {
  const { base, put, create } = setup(t)
  const selected = create('My Game')
  const file = path.join(selected, 'cartridge.xml')
  const lines = validate(command, [selected])
  assert.deepEqual(lines, validate(command, [file]))
  assert.doesNotMatch(lines.join('\n'), new RegExp('projects-|validator executed'))
  assert.match(lines.join('\n'), /3 files .* bytes/)
  assert.match(lines.join('\n'), /SHA-256 [0-9a-f]{64}/)
  const sample = validate(command, [example])
  assert.match(sample[0], /Signal Bench .*example\.bench/)
  assert.match(sample[1], /1–4 players .*managed .*developer log/)
  const invalid = put('NotAManifest.xml', xml)
  for (const args of [[], [base], ['--wrong'], [selected, file], [invalid]]) {
    assert.throws(() => validate(command, args))
  }
  const reader = path.resolve(__dirname, '../tools/validate.cjs')
  const result = spawnSync(process.execPath, [reader, command, invalid], { encoding: 'utf8' })
  assert.equal(result.status, 64)
  assert.equal(result.stdout, '')
  assert.ok(!result.stderr.includes(base))
})

test('CART-04 local snapshots exclude unrelated content and bind all runtime bytes and names', t => {
  const { create, put } = setup(t)
  const folder = create('Game')
  for (const file of ['draft.html', 'site/credentials.json', 'site/.env', 'site/.git/HEAD',
    'site/.git/config.json', 'site/node_modules/unrelated.js', 'site/unrelated.pem', 'site/myshops/main.html']) {
    put('Game/' + file, 'unrelated')
  }
  put('Game/site/blank.css', '')
  const first = project(folder)
  assert.deepEqual([...first.files.keys()].sort(),
    ['cartridge.xml', 'site/blank.css', 'site/demo.js', 'site/index.html'])
  assert.equal(fingerprint(new Map([...first.files].reverse())), first.fingerprint)
  const unchanged = create('Moved')
  put('Moved/site/blank.css', '')
  assert.equal(project(unchanged).fingerprint, first.fingerprint)
  put('Game/site/demo.js', 'changed')
  assert.notEqual(project(folder).fingerprint, first.fingerprint)
  put('Game/site/demo.js', first.files.get('site/demo.js'))
  fs.renameSync(path.join(folder, 'site/blank.css'), path.join(folder, 'site/other.css'))
  assert.notEqual(project(folder).fingerprint, first.fingerprint)
})

test('CART-05 capture common media in local and portable projects without admitting new code', async t => {
  const { create, put } = setup(t)
  const folder = create('Game')
  const supported = 'bmp tif TIFF heic heif oga ogv flac aiff mid midi mpg mpeg mov M4V'.split(' ')
  for (const ext of [...supported, 'obj', 'dll', 'exe', 'bak', 'pem']) put('Game/site/test.' + ext, ext)
  for (const name of ['draft.mov', 'site/token.mov', 'site/.hidden.midi', 'site/.secret/part.heic']) {
    put('Game/' + name, 'excluded')
  }
  const { access } = reviewedGame(project(folder).files)
  for (const ext of supported) {
    const name = 'test.' + ext
    assert.equal(exportPath('site/' + name), true)
    const response = access.serve(new Request(access.origin + name))
    assert.equal(response.status, 200, ext)
    assert.notEqual(response.headers.get('content-type'), 'application/octet-stream')
    assert.equal(await response.text(), ext)
  }
  for (const name of ['token.mov', '.hidden.midi', '.secret/part.heic', 'test.obj', 'test.dll',
    'test.exe', 'test.bak', 'test.pem']) {
    assert.equal(exportPath('site/' + name), false)
    assert.equal(access.owns(access.origin + name), false)
  }
  assert.equal(access.owns(access.origin + 'draft.mov'), false)
})

test('CART-03 examine future requirements and network declarations without granting online access', t => {
  const { create } = setup(t)
  const file = create('Test', xml.replace('root="site"',
    'root="site" network="https"').replace('</cartridge>', '<minimumTeleOSVersion>99</minimumTeleOSVersion></cartridge>'))
  const { files } = project(file)
  assert.match(validate(command, [file]).join(' '), /https .*Requires TeleOS 99/)
  assert.throws(() => reviewedGame(files))
})

test('LOG-02 only expose the declared log source, mounts and runtime under their intended grants', t => {
  const { create, put } = setup(t)
  const declaration = '<developerLog src="history.html"><source html="src/index.html" assets="public">' +
    '<import path="view.js" bundle="demo*.js"/></source></developerLog>'
  const folder = create('Game', xml.replace('</cartridge>', declaration + '</cartridge>'))
  put('Game/site/history.html', 'built')
  assert.equal(reviewedGame(project(folder).files).reader, undefined)
  put('Game/src/index.html', 'source')
  put('Game/src/private.js', 'private')
  put('Game/public/image.jpg', 'demo')
  const result = project(folder)
  const { access, reader } = reviewedGame(result.files)
  assert.ok(reader.owns(reader.origin + 'image.jpg'))
  assert.ok(reader.owns(reader.origin + 'view.js'))
  assert.ok(!access.owns(access.origin + 'image.jpg'))
  assert.ok(!access.owns(access.origin + 'view.js'))
  assert.ok(!result.files.has('src/private.js'))
})

test('CART-04 reject aliasing, links, hostile counts and unapproved file names', t => {
  const { create, put } = setup(t)
  const folder = create('Game')
  const script = path.join(folder, 'site/demo.js')
  fs.linkSync(script, path.join(folder, 'site/clone.js'))
  assert.throws(() => project(folder))
  fs.unlinkSync(path.join(folder, 'site/clone.js'))
  if (process.platform !== 'win32') {
    const link = path.join(folder, 'site/Linked')
    fs.symlinkSync(create('Other'), link)
    assert.throws(() => project(folder))
    fs.unlinkSync(link)
  }
  const invalid = put('Game/site/one#two.txt', 'test')
  assert.throws(() => project(folder))
  fs.unlinkSync(invalid)
  for (let i = 0; i < 4097; i++) put('Game/site/.ignored-' + i, '')
  assert.throws(() => project(folder), /Too many/)
})

test('UPD-04 recheck external game files and runtime names even with matching timestamps', t => {
  require('./coarse-clock.cjs').coarseClock(t)
  const { recheck } = require('../src/packages/tree.cjs')
  const { create } = setup(t)
  const folder = create('External')
  const file = path.join(folder, 'site', 'demo.js')
  const first = []
  project(folder, { records: first })
  const changed = fs.readFileSync(file)
  changed[0] ^= 1
  fs.writeFileSync(file, changed)
  assert.throws(() => recheck(structuredClone(first)))
  const next = []
  project(folder, { records: next })
  fs.writeFileSync(path.join(folder, 'site', 'later.js'), 'added')
  assert.throws(() => recheck(structuredClone(next)))
})
