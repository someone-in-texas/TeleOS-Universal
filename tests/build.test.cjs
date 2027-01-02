'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { command, python } = require('./build-command.cjs')
const { createHash } = require('node:crypto')
const path = require('node:path')
const fs = require('node:fs')
const { validate } = require('../tools/targets.cjs')
const { declaration } = require('../src/packages/cartridge.cjs')
const { compareVersions } = require('../src/packages/identity.cjs')
const { openCartridge, openHome, bundledManifest } = require('../src/runtime/cartridge.cjs')
const { verifyPreview } = require('../src/host/portable.cjs')

const root = path.resolve(__dirname, '..')
const { scratch } = require('../tools/scratch.cjs')

test('BUILD-02 default offline selection launches Comet Run with portable pilots, Gallery and both controllers', t => {
  const cwd = fs.mkdtempSync(path.join(scratch().temp, 'play build-'))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  for (const file of ['vendor', 'reference', 'contract.lock.json', 'LICENSE', 'NOTICE', 'targets.json',
    'package.json', 'package-lock.json', 'tools', 'src']) {
    fs.cpSync(path.join(root, file), path.join(cwd, file), { recursive: true })
  }
  const build = (...args) => command(process.execPath, ['tools/build.cjs', ...args], { cwd, timeout: 60000 })
  const result = build('all')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(fs.existsSync(path.join(cwd, '.local')), false)
  const out = path.join(cwd, 'out')
  const folders = fs.readdirSync(out).sort()
  assert.equal(folders.length, 6)
  const { files: delta, release: { version } } = require('../reference/comet-starter.json')
  const baseVersion = '4.0.1'
  const gallery = require('../reference/gallery-v1.json')
  const updates = {
    'teleos.comet-run': { version, files: delta },
    [gallery.id]: { version: gallery.version, files: {
      'TeleOS-Shop.xml': '27cda31fcfff2cb0d57e8e57a52cb112d409c89100276a1f5af72a27356917f4',
      'TeleOS-Source-Moves.xml': '0878a11037a2d3399693a127687902bf0db49a28842c8de54316bba232d83bca',
      NOTICE: '754c168a2ac236c8af3ff4f780aba11e2df84d4cc36e04571ff683a6b8a4791a'
    } }
  }
  const selection = require('../vendor/contract/profiles/official.json')
  for (const target of validate()) {
    const dir = path.join(out, folders.find(s => s.startsWith(target.id + '-')))
    const app = path.join(dir, 'app')
    const home = openHome(app, target.id)
    assert.equal(home.game.id, 'teleos.comet-run')
    assert.equal(home.starter, true)
    assert.equal(home.starterID, home.game.id)
    const comet = declaration(fs.readFileSync(bundledManifest(app, target.id, home.game.id)))
    assert.equal(comet.policy, 'version')
    assert.equal(comet.info.version, home.game.version)
    assert.equal(baseVersion, selection.resources.find(item => item.id === home.game.id).version)
    assert.equal(home.game.version, version)
    assert.ok(compareVersions(version, baseVersion) > 0)
    assert.equal(comet.portable.model, 'independent')
    assert.equal(comet.portable.slots, 6)
    assert.equal(home.game.hasLog, true)
    assert.deepEqual(home.profiles.map(p => p.id).sort(), ['teleos.horipad', 'teleos.switch-pro'])
    assert.deepEqual(home.shops.map(s => s.id), ['org.teleos.game-gallery'])
    assert.equal(home.media.size, 22)
    assert.ok(home.media.has('cover.jpg') && home.media.has('Twilight.png'))
    assert.equal(openCartridge(app, target.id).access.entry, 'teleos://teleos.comet-run/index.html')
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'build.json')))
    assert.deepEqual(manifest.target, target)
    assert.equal(manifest.profilePreview, undefined)
    const catalog = JSON.parse(fs.readFileSync(path.join(app, 'catalog.json')))
    assert.equal(catalog.bundle, manifest.files['resources/manifest.json'])
    assert.deepEqual(catalog.games.map(g => g.id), ['teleos.comet-run'])
    assert.equal(catalog.games[0].managed, true)
    assert.deepEqual(catalog.shops, [{ id: gallery.id, manifest: gallery.manifest, version: gallery.version }])
    const expected = { 'manifest.json': catalog.bundle }
    for (const item of selection.resources) {
      if (item.id === home.game.id) {
        for (const [key, hash] of Object.entries(delta)) expected['Starter/CometRun/' + key] = hash
        continue
      }
      const overlay = updates[item.id]?.files ?? {}
      for (const [key, hash] of Object.entries({ ...item.files, ...overlay })) expected[item.destination + '/' + key] = hash
    }
    for (const item of selection.notices) expected[item.destination] = item.sha256
    const files = Object.entries(manifest.files).filter(([name]) => name.startsWith('resources/'))
    assert.deepEqual(Object.fromEntries(files.map(([key, hash]) => [key.slice('resources/'.length), hash])), expected)
    for (const [file, hash] of Object.entries(manifest.files)) {
      assert.ok(!file.startsWith('orbit/'))
      assert.equal(createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex'), hash)
    }
    const notices = fs.readFileSync(path.join(dir, 'NOTICES.txt'), 'utf8')
    for (const item of selection.resources) {
      assert.ok(notices.includes(item.id + '  ' + (updates[item.id]?.version ?? item.version)))
    }
    assert.match(notices, /Shops\/Game Gallery\/NOTICE/)
    assert.doesNotMatch(notices, /example\.bench|Orbit Arcade/)
  }
  const id = validate()[0].id
  assert.equal(build(id, '--bundle', 'official').status, 0)
  assert.deepEqual(fs.readdirSync(out).sort(), folders)
  const pin = path.join(cwd, 'reference/comet-starter.json')
  const original = fs.readFileSync(pin)
  for (const change of [{ files: {} }, { release: { version: baseVersion } }]) {
    fs.writeFileSync(pin, JSON.stringify({ ...JSON.parse(original), ...change }))
    assert.notEqual(build(id).status, 0)
  }
  fs.writeFileSync(pin, original)
  const tar = path.join(cwd, 'reference/CometRun.tar')
  const archive = fs.readFileSync(tar)
  fs.appendFileSync(tar, 'x')
  assert.notEqual(build(id).status, 0)
  fs.writeFileSync(tar, archive)
  for (const asset of ['TeleOS-Shop.xml', 'TeleOS-Source-Moves.xml', 'NOTICE']) {
    const file = path.join(cwd, 'reference/gallery-v1', asset)
    const bytes = fs.readFileSync(file)
    fs.appendFileSync(file, ' ')
    assert.notEqual(build(id).status, 0)
    fs.writeFileSync(file, bytes)
  }
  // A modified original must fail before independent game selection.
  const xml = path.join(cwd, 'reference/mac/bundle/Cartridges/CometRun/cartridge.xml')
  fs.appendFileSync(xml, ' ')
  assert.notEqual(build(id).status, 0)
  assert.notEqual(build(id, '--plain').status, 0)
  assert.equal(build(id, '--bundle', 'bench').status, 0)
  assert.equal(fs.readdirSync(out).length, 7)
})

test('build all six Signal Bench payloads offline, check every selected byte and preserve altered output', t => {
  const { temp } = scratch()
  const cwd = fs.mkdtempSync(path.join(temp, 'target build-'))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  for (const file of ['vendor', 'reference', 'contract.lock.json', 'LICENSE', 'NOTICE', 'targets.json',
    'package.json', 'package-lock.json', 'tools', 'src']) {
    fs.cpSync(path.join(root, file), path.join(cwd, file), { recursive: true })
  }
  fs.writeFileSync(path.join(cwd, 'src/unreviewed.txt'), 'do not include')
  const build = (...args) => command(process.execPath, ['tools/build.cjs', ...args,
    ...(!args.includes('--bundle') ? ['--bundle', 'bench'] : [])], { cwd, timeout: 60000 })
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
    const home = openHome(app, target.id)
    assert.equal(home.buildID, match.slice(-16))
    const notices = fs.readFileSync(path.join(dir, 'NOTICES.txt'), 'utf8')
    for (const value of ['app/LICENSE', 'app/NOTICE', 'resources/Legal/NOTICE', 'resources/Legal/LICENSE',
      'example.bench', 'example.test-pad', 'LICENSES.chromium.html']) assert.ok(notices.includes(value))
    assert.ok(!notices.includes('Game Gallery') && !notices.includes('Orbit Arcade') && !notices.includes(cwd))
    assert.equal(home.game.id, 'example.bench')
    assert.equal(home.game.hasLog, true)
    assert.equal(home.game.cover, null)
    assert.equal(home.game.developer, 'TeleOS')
    const pin = require('../vendor/contract/home.json')
    assert.equal(pin.default, 'mac')
    assert.equal(home.media.size, 9)
    for (const [name, digest] of Object.entries(pin.files)) {
      assert.equal(manifest.files['presentation/' + name], digest)
      if (name.startsWith('Resources/')) {
        const bytes = home.media.get(name.slice('Resources/'.length))
        assert.equal(createHash('sha256').update(bytes).digest('hex'), digest)
      } else assert.ok(notices.includes('presentation/' + name))
    }
    assert.equal(home.shops.length, 0)
    assert.ok(!Object.keys(manifest.files).some(name => name.startsWith('orbit/')))
    assert.equal(home.profiles.length, 1)
    assert.equal(home.profiles[0].name, 'Test Pad')
    assert.equal(home.profiles[0].report.fields.length, 5)
    assert.equal(home.profiles[0].device.vendorID, 0xf00d)
    assert.equal(home.profiles[0].report.id, 1)
    const testPad = home.inputProfiles.direct(home.profiles[0].device)
    assert.equal(require('../src/input/usb.cjs').usbProfile(home, home.profiles[0].manifest), testPad)
    assert.equal(testPad.gamepadID, 'f00d-1234-Test Pad')
    const testInput = testPad.reader.decode(1, Buffer.from([1, 7, 7, 255]))
    assert.deepEqual(testInput.axes, [1, 0, 0, 0])
    assert.deepEqual(testInput.buttons.slice(12), [1, 0, 1, 0])
    assert.ok(testInput.home && testInput.capture && testInput.buttons[0])
    assert.equal(home.inputProfiles.standard('Example Test Pad', 'Other'), testPad)
    assert.equal(home.profiles[0].report.bytes, 4)
    assert.equal('directory' in home.game, false)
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
    // Exercise the same application bytes in the relocated desktop layout.
    assert.equal(verifyPreview(app, target, process.execPath, []), undefined)
    const copy = path.join(cwd, 'Relocated preview ' + target.id)
    const resources = path.join(copy, 'resources')
    const portableApp = path.join(resources, 'app')
    const name = { win32: 'TeleOS-Universal.exe', linux: 'TeleOS-Universal',
      darwin: 'Electron.app/Contents/MacOS/Electron' }[target.platform]
    const binary = path.join(copy, name)
    const check = (...args) => verifyPreview(portableApp, target, binary, args).root
    fs.cpSync(dir, resources, { recursive: true })
    const stamp = path.join(resources, 'teleos.sha256')
    assert.throws(() => check())
    fs.writeFileSync(stamp, 'a'.repeat(64) + '\n')
    assert.throws(() => openHome(portableApp, target.id))
    const digest = createHash('sha256').update(fs.readFileSync(path.join(dir, 'build.json'))).digest('hex')
    fs.writeFileSync(stamp, digest + '\n')
    assert.equal(check(), copy)
    assert.equal(check('--smoke'), copy)
    assert.equal(openHome(portableApp, target.id).buildID, home.buildID)
    assert.equal(openCartridge(portableApp, target.id).access.entry, opened.access.entry)
    // Moving a checkout profile into a stamped preview must not give it
    // the ordinary preview's library, even with an identical starter.
    const fork = JSON.stringify({ ...manifest, profilePreview: manifest.files['resources/manifest.json'] })
    const buildFile = path.join(resources, 'build.json')
    fs.writeFileSync(buildFile, fork)
    fs.writeFileSync(stamp, createHash('sha256').update(fork).digest('hex') + '\n')
    assert.throws(() => check())
    fs.copyFileSync(path.join(dir, 'build.json'), buildFile)
    fs.writeFileSync(stamp, digest + '\n')
    assert.equal(check(), copy)
    assert.throws(() => verifyPreview(portableApp, target, process.execPath, []))
    assert.throws(() => verifyPreview(portableApp, { ...target, arch: 'wrong' }, binary, []))
    for (const flag of ['--battery', '--managed-installs', '--channels', '--channels=0', '--channel-reader', '--channel-reader=0', '--gamepads',
      '--gamepads=bad', '--storage', '--power=0', '--power', '--bluetooth', '--bluetooth=0',
      '--controllers=0', '--usb-profile', '--switch-input', '--switch-input=1',
      '--no-sandbox', '--remote-debugging-port=9222']) {
      assert.throws(() => check(flag))
    }
    const extra = path.join(portableApp, 'unrecognized')
    fs.writeFileSync(extra, 'preserve')
    assert.throws(() => check())
    fs.unlinkSync(extra)
    fs.appendFileSync(path.join(portableApp, 'NOTICE'), 'unreviewed')
    assert.throws(() => check())
    if (target.platform === 'darwin') verifyMacResources(dir, target, copy)
  }
  const target = validate()[0]
  assert.equal(build(target.id).status, 0)
  assert.equal(build(target.id, '--theme').status, 0)
  assert.notEqual(build(target.id, '--theme', '--plain').status, 0)
  assert.notEqual(build(target.id, '--plain', '--plain').status, 0)
  assert.notEqual(build(target.id, '--orbit').status, 0)
  assert.notEqual(build(target.id, '--orbit', '--orbit').status, 0)
  const orbit = path.join(cwd, '.local/inputs/orbit')
  fs.mkdirSync(orbit, { recursive: true })
  fs.writeFileSync(path.join(orbit, 'NOTICE'), 'unexpected')
  assert.notEqual(build(target.id, '--orbit').status, 0)
  assert.notEqual(build(target.id, '--bundle', '--theme').status, 0)
  const presentation = path.join(cwd, '.local/inputs/home')
  fs.mkdirSync(presentation, { recursive: true })
  fs.writeFileSync(path.join(presentation, 'NOTICE'), 'unexpected')
  assert.equal(build(target.id, '--theme').status, 0)
  assert.equal(build(target.id).status, 0)
  assert.equal(fs.readFileSync(path.join(presentation, 'NOTICE'), 'utf8'), 'unexpected')
  assert.deepEqual(fs.readdirSync(path.join(cwd, 'out')).sort(), folders.sort())
  const dir = path.join(cwd, 'out', folders.find(s => s.startsWith(target.id)))
  const asset = path.join(cwd, 'reference/mac/home/Resources/Mark.png')
  const originalMark = fs.readFileSync(asset)
  fs.writeFileSync(asset, 'unreviewed')
  const refusal = build(target.id)
  assert.notEqual(refusal.status, 0)
  assert.match(refusal.stderr, /check the Home files.*--plain/i)
  assert.notEqual(build(target.id, '--theme').status, 0)
  assert.equal(build(target.id, '--plain').status, 0)
  const other = fs.readdirSync(path.join(cwd, 'out')).filter(name => !folders.includes(name))
  assert.equal(other.length, 1)
  const plain = path.join(cwd, 'out', other[0])
  assert.equal(openHome(path.join(plain, 'app'), target.id).media.size, 0)
  assert.equal(fs.existsSync(path.join(plain, 'presentation')), false)
  assert.deepEqual(fs.readFileSync(path.join(plain, 'resources/manifest.json')),
    fs.readFileSync(path.join(dir, 'resources/manifest.json')))
  assert.equal(fs.readFileSync(asset, 'utf8'), 'unreviewed')
  fs.writeFileSync(asset, originalMark)
  verifyReuse(cwd, target.id, dir, build)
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

test('BUILD-02 create shared parents once and verify staged resources before publishing', t => {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'build tree-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const result = python('-c', [String.raw`
import sys
from pathlib import Path
from types import SimpleNamespace
sys.dont_write_bytecode = True
sys.path[:0] = ['tools', 'vendor']
import payload

root = Path(sys.argv[1])
dest = root / "assembled"
plan = SimpleNamespace(sources=(), content=b"manifest", files={"A/one.txt": b"1", "A/two.txt": b"2"})
files = {"resources/" + name: data for name, data in plan.files.items()}
files.update({"resources/manifest.json": plan.content, "app/NOTICE": b"Notice"})
def refused(action):
    try:
        action()
    except (ValueError, FileExistsError):
        return
    raise AssertionError("expected an invalid build to be refused")

for name in ["../escape", "A/../escape", "A//name", "A:stream", "A%20B", "A", "A/one.txt/two"]:
    refused(lambda: payload.output_tree({**files, "resources/" + name: b"other"}))

# A pre-existing parent, even an empty one, is never reused for new output.
existing = root / "existing"
(existing / "resources").mkdir(parents=True)
refused(lambda: payload.write_tree(existing, payload.output_tree(files)))
assert not list((existing / "resources").iterdir())
refused(lambda: payload.publish(root, dest, plan, {**files, "resources/A/two.txt": b"3"}))

write = payload.write_tree
def damage(folder, tree):
    write(folder, tree)
    if folder.parent == root:
        (folder / "resources/A/one.txt").write_bytes(b"3")

payload.write_tree = damage
refused(lambda: payload.publish(root, dest, plan, files))
assert not dest.exists() and not list(root.glob(".assembling-*"))
payload.write_tree = write
payload.publish(root, dest, plan, files)
assert all((dest / name).read_bytes() == data for name, data in files.items())
`, base], { cwd: root })
  assert.equal(result.status, 0, result.stderr)
})

test('BUILD-02 write exact binary bytes, handle short writes and close failed outputs', t => {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'short writes-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const result = python('-c', [String.raw`
import os, sys
from pathlib import Path
from unittest.mock import patch
sys.dont_write_bytecode = True
sys.path[:0] = ["tools", "vendor"]
import payload

root = Path(sys.argv[1])
data = b"\x00\x1a\n\r\n\xff"
write = os.write
with patch("os.write", lambda fd, chunk: write(fd, chunk[:2])):
    payload.write_tree(root, {"sample.bin": data, "empty": b""})
file = root / "sample.bin"
assert file.read_bytes() == data
assert (root / "empty").read_bytes() == b""
try:
    payload.write_file(file, b"replacement")
except FileExistsError:
    pass
else:
    raise AssertionError("pre-existing output was overwritten")
assert file.read_bytes() == data
failed = root / "failed"
with patch("os.write", return_value=0), patch("os.close", wraps=os.close) as close:
    try:
        payload.write_file(failed, data)
    except OSError as error:
        assert "short build write" in str(error)
    else:
        raise AssertionError("accepted a stalled write")
    close.assert_called_once()
failed.unlink()
`, base], { cwd: root })
  assert.equal(result.status, 0, result.stderr)
})

// Reuse must verify the tree against the source without creating a second
// payload or taking the paths and checksums from the existing index.
function verifyReuse(cwd, target, dir, build) {
  const result = python('-c', [`
import sys, pathlib
sys.path.insert(0, str(pathlib.Path("tools").resolve()))
sys.dont_write_bytecode = True
import payload
def unexpected(*args, **kwargs):
    raise AssertionError("unexpected staging")
payload.tempfile.mkdtemp = unexpected
payload.build(sys.argv[1], "bench")
`, target], { cwd })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(path.resolve(cwd, result.stdout.trim()), dir)
  const refuse = () => {
    const rejected = build(target)
    assert.notEqual(rejected.status, 0)
    assert.match(rejected.stderr, /existing output differs, preserved for review/)
  }
  const extra = path.join(dir, 'app', 'empty')
  fs.mkdirSync(extra)
  refuse()
  assert.ok(fs.statSync(extra).isDirectory())
  fs.rmdirSync(extra)
  const notice = path.join(dir, 'NOTICES.txt')
  const hardlink = path.join(cwd, 'linked notice')
  fs.linkSync(notice, hardlink)
  refuse()
  assert.equal(fs.statSync(hardlink).ino, fs.statSync(notice).ino)
  fs.unlinkSync(hardlink)
  const index = path.join(dir, 'build.json')
  const original = fs.readFileSync(index)
  fs.appendFileSync(index, ' ')
  refuse()
  assert.equal(fs.readFileSync(index, 'utf8'), original.toString() + ' ')
  const text = fs.readFileSync(notice)
  const replacement = Buffer.alloc(text.length, 65)
  const declared = JSON.parse(original)
  declared.files['NOTICES.txt'] = createHash('sha256').update(replacement).digest('hex')
  fs.writeFileSync(index, JSON.stringify(declared, null, 2) + '\n')
  fs.writeFileSync(notice, replacement)
  refuse()
  assert.deepEqual(fs.readFileSync(notice), replacement)
  fs.writeFileSync(notice, text)
  fs.writeFileSync(index, original)
  assert.equal(build(target).status, 0)
}

// Exercise the packaged layout on every OS without executing or signing
// a binary. Native verification belongs to the Mac development builder.
function verifyMacResources(dir, target, copy) {
  const root = path.join(copy, 'Relocated.app')
  const binary = path.join(root, 'Contents/MacOS/TeleOS Universal Preview')
  const folder = path.join(root, 'Contents/Resources')
  const app = path.join(folder, 'app')
  fs.cpSync(dir, folder, { recursive: true })
  const manifest = path.join(folder, 'build.json')
  const stamp = path.join(folder, 'teleos.sha256')
  const data = JSON.parse(fs.readFileSync(manifest))
  const hash = bytes => createHash('sha256').update(bytes).digest('hex')
  const verify = () => verifyPreview(app, target, binary, ['--smoke'])
  function seal() {
    const content = JSON.stringify(data)
    fs.writeFileSync(manifest, content)
    fs.writeFileSync(stamp, hash(content) + '\n')
  }
  seal()
  assert.throws(verify)
  fs.mkdirSync(path.join(folder, 'Settings'))
  for (const [name, text] of Object.entries({ LICENSE: 'runtime', 'LICENSES.chromium.html': 'terms',
    'electron.icns': 'icon', version: data.electron, 'AGENTS.md': 'player',
    'GAME-TESTING.md': 'optional guide', 'Settings/Contributor.conf': '0\n' })) {
    fs.writeFileSync(path.join(folder, name), text)
    data.files[name] = hash(text)
  }
  data.locales = ['en.lproj', 'pt_BR.lproj']
  seal()
  assert.throws(verify)
  for (const name of data.locales) fs.mkdirSync(path.join(folder, name))
  assert.equal(verify().root, root)
  assert.equal(openHome(app, target.id).game.id, 'example.bench')
  assert.throws(() => verifyPreview(app, target, path.join(root, 'Contents/MacOS/Electron'), []))
  assert.throws(() => verifyPreview(app, target, binary, ['--channels']))
  const extra = path.join(folder, 'en.lproj', 'unapproved')
  fs.writeFileSync(extra, 'extra')
  assert.throws(verify)
  fs.unlinkSync(extra)
  for (const bad of ['en.lproj', '../test.lproj', 'fr.lproj/extra', 'Settings']) {
    data.locales.push(bad)
    seal()
    assert.throws(verify)
    data.locales.pop()
  }
  const name = 'Settings/Contributor.conf'
  fs.writeFileSync(path.join(folder, name), '1\n')
  data.files[name] = hash('1\n')
  seal()
  assert.throws(verify)
}
