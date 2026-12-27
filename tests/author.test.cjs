'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { scratch } = require('../tools/scratch.cjs')
const { location, validateProject, available } = require('../tools/project.cjs')

const root = path.resolve(__dirname, '..')
const source = path.join(root, 'vendor/contract/fixtures')
const groups = { game: 'MyCartridges', controller: 'MyControllers', shop: 'MyShops/Projects' }

function workspace(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'Project tests '))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const under = (...parts) => path.join(base, ...parts)
  for (const dir of Object.values(groups)) fs.mkdirSync(under(dir), { recursive: true })
  const folder = (kind, name = 'Sample') => under(groups[kind], name)
  function cli(name, ...args) {
    return spawnSync(process.execPath, [path.join(root, 'tools', name + '.cjs'), ...args],
      { cwd: base, encoding: 'utf8', timeout: 10000 })
  }
  return { base, under, folder, cli }
}

test('AGENT-02 tool discovery reports presence only without launching project executables', t => {
  const { under, base } = workspace(t)
  const fake = under('git' + (process.platform === 'win32' ? '.exe' : ''))
  fs.writeFileSync(fake, '#!/bin/sh\nexit 9\n', { mode: 0o700 })
  assert.deepEqual(available({ search: base, platform: process.platform === 'win32' ? 'win32' : 'linux' }),
    { git: true, node: false, ffmpeg: false, cwebp: false, blender: false })
  assert.deepEqual(available({ search: '.:relative::', platform: 'linux' }),
    { git: false, node: false, ffmpeg: false, cwebp: false, blender: false })
})

test('AGENT-02/03 only an exact personal folder is eligible, independent of parent Git', t => {
  const { cli, folder, under, base } = workspace(t)
  fs.mkdirSync(under('.git'))
  const paths = [['game', 'Bench'], ['controller', 'Pad'], ['shop', '']]
  for (const [kind, rel] of paths) {
    const target = folder(kind)
    fs.cpSync(path.join(source, rel), target, { recursive: true })
    fs.mkdirSync(folder(kind, 'Unrelated'))
    fs.writeFileSync(path.join(folder(kind, 'Unrelated'), 'cartridge.xml'), 'malformed')
    fs.writeFileSync(path.join(target, 'do-not-run.cjs'), 'throw Error("unexpected execution")')
    const report = validateProject(kind, target)
    const result = cli('project', '--check', kind, target)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), report.join('\n'))
    assert.ok(!result.stdout.includes(base))
    assert.ok(!fs.existsSync(path.join(target, '.git')))
    for (const invalid of [base, path.dirname(target), path.join(target, 'More'), 'relative', target + path.sep,
      under('MyShops/Subscriptions/Sample'), under('MyShops/Cache/Sample'), under('Shops/Sample')]) {
      assert.throws(() => location(kind, invalid))
    }
  }
  assert.throws(() => location('other', folder('game')))
  assert.equal(cli('project', '--check', 'game', folder('controller')).status, 64)
  assert.deepEqual(fs.readdirSync(under('.git')), [])
  fs.writeFileSync(under('owner'), 'console')
  for (const kind of Object.keys(groups)) assert.throws(() => validateProject(kind, folder(kind)))
})

test('AGENT-03 a linked personal shop cannot lend access to a different project', t => {
  const { folder, under } = workspace(t)
  const other = under('Elsewhere')
  fs.cpSync(source, other, { recursive: true })
  fs.symlinkSync(other, folder('shop'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => validateProject('shop', folder('shop')))
})

const { create } = require('../tools/create.cjs')
const { project } = require('../src/packages/project.cjs')
const { reviewedGame } = require('../src/runtime/package.cjs')
const { personalProfile } = require('../src/input/manifest.cjs')
const { readShop } = require('../src/packages/shop.cjs')

test('AGENT-02 Harbor Lights becomes a real editable, offline cartridge with a fresh stable identity', t => {
  const { cli, folder, base } = workspace(t)
  const name = "Lighthouse & Port's $&"
  const target = folder('game', name)
  const result = cli('create', 'game', target)
  assert.equal(result.status, 0, result.stderr)
  assert.ok(!result.stdout.includes(base))
  const first = project(target)
  const opened = reviewedGame(first.files)
  const id = opened.metadata.id
  assert.match(id, /^personal\.game\.p[-a-z0-9]+-[a-f0-9]{32}$/)
  assert.equal(opened.metadata.title, name)
  assert.equal(opened.access.entry, 'teleos://' + id + '/index.html')
  assert.equal(first.game.network, 'offline')
  assert.equal(first.game.icon.format, 'png')
  assert.equal(first.game.icon.width, 384)
  assert.match(first.files.get('site/index.html').toString(), /Lighthouse &amp; Port&apos;s \$&amp;/)
  assert.ok(!first.files.has('README.md') && !first.files.has('LICENSE') && !first.files.has('.gitignore'))
  const initial = fs.readdirSync(target).sort()
  assert.deepEqual(initial, ['.gitignore', 'LICENSE', 'README.md', 'cartridge.xml', 'cover.png', 'site'])
  assert.equal(cli('create', 'game', target).status, 64)
  assert.equal(project(target).fingerprint, first.fingerprint)
  fs.appendFileSync(path.join(target, 'site/harbor.js'), '\n// project edit\n')
  const revised = project(target)
  assert.equal(revised.game.id, id)
  assert.notEqual(revised.fingerprint, first.fingerprint)
  const other = create('game', folder('game', '夜の港'))
  assert.notEqual(other.id, id)
  assert.match(other.summary[0], /夜の港/)
})

test('AGENT-02 a new game recommends Universal Saves before its first durable feature', t => {
  const { folder } = workspace(t)
  const game = folder('game', 'Harbor')
  create('game', game)
  const notes = fs.readFileSync(path.join(game, 'README.md'), 'utf8')
  assert.match(notes, /use Universal Saves spec 1 by default/)
  assert.match(notes, /docs\/game-saves\.md/)
  assert.match(notes, /older saves readable/)
  const original = project(game)
  assert.equal(original.game.saves, undefined)

  // Follow the first independent-file example in the guide. The author
  // adds the declaration and the matching validator in their own project.
  const guide = fs.readFileSync(path.join(root, 'docs/game-saves.md'), 'utf8')
  const declaration = guide.match(/<portableSaves [^>]+\/>/)[0]
  const validator = guide.match(/```json\n([^`]+?)\n```/)[1]
  const manifest = path.join(game, 'cartridge.xml')
  const xml = fs.readFileSync(manifest, 'utf8')
  fs.writeFileSync(manifest, xml.replace('</cartridge>', '  ' + declaration + '\n</cartridge>'))
  assert.throws(() => project(game))
  const dir = path.join(game, 'site', 'validators')
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'score-v1.json'), validator)
  const updated = project(game)
  assert.equal(updated.game.id, original.game.id)
  assert.ok(updated.files.has('site/validators/score-v1.json'))
  assert.equal(updated.game.saves.api, 1)
  assert.equal(updated.game.saves.model, 'independent')
  assert.equal(updated.game.saves.slots, 1)
  assert.throws(() => create('game', game))
  assert.equal(project(game).fingerprint, updated.fingerprint)
  assert.equal(fs.readFileSync(path.join(game, 'README.md'), 'utf8'), notes)
})

test('AGENT-02 do not overwrite a partial project, an alias, an installed library or a parent', t => {
  const { folder, under, base } = workspace(t)
  const original = folder('game', 'Café')
  fs.mkdirSync(original)
  fs.writeFileSync(path.join(original, 'draft'), 'keep')
  fs.mkdirSync(under('.git'))
  fs.writeFileSync(under('.git/index'), 'parent')
  for (const name of ['Café', 'CAFÉ', 'Cafe\u0301', 'con', '  Game', 'about.', 'more:info', 'one\ntwo',
    'x'.repeat(65), '.private', 'Jump.asar', 'back\\slash', 'test/more']) {
    assert.throws(() => create('game', folder('game', name)))
  }
  assert.throws(() => create('game', under('Game')))
  fs.writeFileSync(under('running'), 'console')
  assert.throws(() => create('game', folder('game')))
  assert.equal(fs.readFileSync(path.join(original, 'draft'), 'utf8'), 'keep')
  assert.deepEqual(fs.readdirSync(original), ['draft'])
  assert.deepEqual(fs.readdirSync(path.join(base, 'MyCartridges')).map(v => v.normalize()), ['Café'])
  assert.equal(fs.readFileSync(under('.git/index'), 'utf8'), 'parent')
})

test('AGENT-03 a new mapping and separate shop do not subscribe, match a real vendor or use a device', t => {
  const { folder, under } = workspace(t)
  const first = folder('controller', 'Pad A')
  const pad = create('controller', first)
  const second = create('controller', folder('controller', 'Pad B'))
  assert.notEqual(pad.id, second.id)
  const profile = personalProfile(fs.readFileSync(path.join(first, 'Controller.xml')))
  assert.equal(profile.id, pad.id)
  assert.equal(profile.driver, 'gamecontroller')
  assert.deepEqual(profile.matches[0].vendor, 'Workshop ' + pad.id)
  const shop = folder('shop', 'Orr & Shore')
  const created = create('shop', shop)
  for (const other of [first, shop]) {
    assert.doesNotMatch(fs.readFileSync(path.join(other, 'README.md'), 'utf8'), /Universal Saves/)
  }
  const xml = fs.readFileSync(path.join(shop, 'TeleOS-Shop.xml'))
  const read = bytes => readShop({ get(name) { return name === 'TeleOS-Shop.xml' ? bytes :
    fs.readFileSync(path.join(shop, name)) } })
  assert.equal(read(xml).id, created.id)
  assert.equal(read(xml).entries.length, 0)
  // The author can add a local listing without linking to the mapping.
  fs.mkdirSync(path.join(shop, 'Example'))
  fs.copyFileSync(path.join(first, 'Controller.xml'), path.join(shop, 'Example/Controller.xml'))
  const next = xml.toString().replace('</shop>', '<collection name="Inputs"><controller id="' + pad.id +
    '"><folder>Example</folder></controller></collection></shop>')
  fs.writeFileSync(path.join(shop, 'TeleOS-Shop.xml'), next)
  assert.equal(read(Buffer.from(next)).entries[0].packageID, pad.id)
  assert.ok(validateProject('shop', shop).some(row => row.includes(pad.id)))
  assert.deepEqual(fs.readdirSync(under('MyShops')), ['Projects'])
})
