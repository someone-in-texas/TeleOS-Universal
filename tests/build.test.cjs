'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const path = require('node:path')
const fs = require('node:fs')
const { validate } = require('../tools/targets.cjs')
const { openCartridge } = require('../src/runtime/cartridge.cjs')

const root = path.resolve(__dirname, '..')
const { scratch } = require('../tools/scratch.cjs')

test('build all six payloads offline, check every selected byte and preserve altered output', t => {
  const { temp } = scratch()
  const cwd = fs.mkdtempSync(path.join(temp, 'target build-'))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  for (const file of ['vendor', 'reference', 'contract.lock.json', 'LICENSE', 'NOTICE', 'targets.json',
    'package.json', 'package-lock.json', 'tools', 'src']) {
    fs.cpSync(path.join(root, file), path.join(cwd, file), { recursive: true })
  }
  fs.writeFileSync(path.join(cwd, 'src/unreviewed.txt'), 'do not include')
  const build = (...args) => spawnSync(process.execPath, ['tools/build.cjs', ...args],
    { cwd, encoding: 'utf8', timeout: 60000 })
  const result = build('all')
  assert.equal(result.status, 0, result.stderr)
  const folders = fs.readdirSync(path.join(cwd, 'out'))
  assert.equal(folders.length, 6)
  for (const target of validate()) {
    const match = folders.find(s => s.startsWith(target.id + '-'))
    assert.ok(match)
    const dir = path.join(cwd, 'out', match)
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'build.json')))
    assert.deepEqual(manifest.target, target)
    assert.equal(fs.existsSync(path.join(dir, 'app/src/unreviewed.txt')), false)
    assert.equal(fs.existsSync(path.join(dir, 'resources/manifest.json')), true)
    assert.equal(fs.existsSync(path.join(dir, 'app/node_modules')), false)
    const app = path.join(dir, 'app')
    const opened = openCartridge(app, target.id)
    assert.equal(opened.access.entry, 'teleos://example.bench/index.html')
    assert.equal(opened.access.log, 'teleos://example.bench/log.html')
    assert.equal('root' in opened.metadata, false)
    assert.throws(() => openCartridge(app, 'other'))
    const catalog = JSON.parse(fs.readFileSync(path.join(dir, 'app/catalog.json')))
    assert.equal(catalog.bundle, manifest.files['resources/manifest.json'])
    assert.equal(catalog.games.length, 1)
    const [game] = catalog.games
    assert.equal(game.id, 'example.bench')
    assert.equal(game.root, 'Cartridges/Signal Bench/site')
    assert.equal(game.managed, true)
    assert.equal(game.maxPlayers, 4)
    assert.equal(game.log, 'log.html')
    assert.equal(game.entry, 'index.html')
    assert.equal(game.manifest, manifest.files['resources/Cartridges/Signal Bench/cartridge.xml'])
    for (const [name, value] of Object.entries(game.assets)) {
      assert.equal(value, manifest.files['resources/' + game.root + '/' + name])
    }
    for (const [file, hash] of Object.entries(manifest.files)) {
      const bytes = fs.readFileSync(path.join(dir, file))
      assert.equal(createHash('sha256').update(bytes).digest('hex'), hash)
    }
  }
  const target = validate()[0]
  assert.equal(build(target.id).status, 0)
  const dir = path.join(cwd, 'out', folders.find(s => s.startsWith(target.id)))
  const sample = path.join(cwd, 'out/sample')
  fs.cpSync(path.join(dir, 'resources'), sample, { recursive: true })
  assert.equal(build(target.id, '--bundle', 'sample').status, 0)
  for (const label of ['../sample', 'other', 'sample/..', 'sample/Cartridges']) {
    assert.notEqual(build(target.id, '--bundle', label).status, 0)
  }
  fs.writeFileSync(path.join(sample, 'unreviewed.txt'), 'extra')
  assert.notEqual(build(target.id, '--bundle', 'sample').status, 0)
  fs.unlinkSync(path.join(sample, 'unreviewed.txt'))
  const script = 'Cartridges/Signal Bench/site/bench.js'
  fs.writeFileSync(path.join(sample, script), 'throw Error("unsupported")')
  assert.notEqual(build(target.id, '--bundle', 'sample').status, 0)
  const file = path.join(sample, 'manifest.json')
  const updated = JSON.parse(fs.readFileSync(file))
  updated.files[script] = createHash('sha256').update(fs.readFileSync(path.join(sample, script))).digest('hex')
  fs.writeFileSync(file, JSON.stringify(updated, null, 2) + '\n')
  assert.notEqual(build(target.id, '--bundle', 'sample').status, 0)
  assert.equal(build(target.id).status, 0)
  const original = path.join(cwd, 'reference/mac/Bridge.js')
  const source = fs.readFileSync(original)
  fs.appendFileSync(original, '\n// unreviewed')
  assert.notEqual(build(target.id).status, 0)
  fs.writeFileSync(original, source)
  const preload = fs.readFileSync(path.join(dir, 'app/src/runtime/game-preload.cjs'), 'utf8')
  assert.doesNotMatch(preload, /__TELEOS_OPTIONS__|window[.]webkit|INSERT PINNED/)
  assert.match(preload, /Object.defineProperty\(window, 'TeleOS'/)
  const changed = path.join(dir, 'app/src/main.cjs')
  fs.writeFileSync(changed, 'preserve me')
  assert.notEqual(build(target.id).status, 0)
  assert.equal(fs.readFileSync(changed, 'utf8'), 'preserve me')
  assert.notEqual(build('windows-ia32').status, 0)
})
