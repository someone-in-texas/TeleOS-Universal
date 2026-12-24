'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { installGame, stageGame, stageExport, publish, discard } = require('../src/packages/install.cjs')
const { tree } = require('../src/packages/tree.cjs')
const { directory, readLocked } = require('../src/packages/files.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { scratch } = require('../tools/scratch.cjs')

const yes = () => true
const hash = data => createHash('sha256').update(data).digest('hex')
function setup(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'checked-install-'))
  const storage = openStorage(base)
  t.after(() => {
    storage.close()
    fs.rmSync(base, { recursive: true, force: true })
  })
  const root = storage.cartridgeFolder()
  const name = 'example.bench'
  const target = path.join(root, name)
  const manifest = path.join(target, 'cartridge.xml')
  const asset = path.join(target, 'site/index.html')
  const files = new Map()
  for (const file of ['cartridge.xml', 'site/index.html', 'site/log.html']) {
    files.set(file, fs.readFileSync(path.resolve(__dirname, '../vendor/contract/fixtures/Bench', file)))
  }
  files.set('NOTICE', Buffer.from('Fixture'))
  const expected = Object.fromEntries([...files].map(([key, bytes]) => [key, hash(bytes)]))
  const install = check => installGame(root, name, files, expected, check)
  return { root, target, files, expected, install, manifest, asset, base, storage }
}

function staged(t) {
  const setupData = setup(t)
  const { root, base, files } = setupData
  const input = path.join(base, 'Project')
  fs.mkdirSync(path.join(input, 'site', 'locale'), { recursive: true })
  for (const [key, bytes] of files) fs.writeFileSync(path.join(input, key), bytes)
  fs.writeFileSync(path.join(input, 'site', 'extra.dat'), Buffer.alloc(1024 ** 2 + 128, 0xbb))
  fs.writeFileSync(path.join(input, 'site', 'blank'), '')
  fs.writeFileSync(path.join(input, '.hidden'), 'skip')
  const { digest } = tree(input)
  const origin = directory(root)
  const copy = signal => stageGame(input, root, 'example.bench', digest, origin, signal)
  return { ...setupData, input, digest, copy }
}

test('SHOP-15 stage a complete portable tree and activate it once only after the final guard', t => {
  const { root, input, copy, target, digest, manifest } = staged(t)
  const stage = structuredClone(copy())
  assert.ok(!fs.existsSync(manifest))
  assert.equal(tree(input).digest, digest)
  assert.equal(publish(stage, yes), target)
  assert.equal(tree(target, { strict: true }).digest, digest)
  assert.equal(fs.existsSync(path.join(target, '.hidden')), false)
  discard(stage)
  assert.throws(() => publish(stage, yes))
  assert.throws(() => copy())
  assert.equal(tree(target).digest, digest)
  assert.deepEqual(fs.readdirSync(root).sort(), ['example.bench', 'owner'])
})

test('SHOP-15 late content, path and permission changes never publish a staged game', t => {
  const { root, input, asset, copy, target, manifest } = staged(t)
  assert.throws(() => publish(copy(), () => false))
  assert.equal(fs.existsSync(target), false)
  let checks = 0
  assert.throws(() => copy(() => ++checks > 14), /canceled/)
  assert.deepEqual(fs.readdirSync(root), ['owner'])
  const stage = copy()
  fs.writeFileSync(path.join(input, 'new'), '')
  assert.throws(() => publish(stage, yes))
  assert.equal(fs.existsSync(target), false)
  assert.throws(() => copy(), /changed/)
  fs.unlinkSync(path.join(input, 'new'))
  assert.throws(() => publish(copy(), () => {
    fs.writeFileSync(asset, 'do not remove')
    return true
  }))
  assert.equal(fs.existsSync(manifest), false)
  assert.equal(fs.readFileSync(asset, 'utf8'), 'do not remove')
})

test('SHOP-15 detect changed files in a checked source even when the directory listing stays the same', t => {
  const { root, input, copy } = staged(t)
  const stage = copy()
  fs.appendFileSync(path.join(input, 'site', 'blank'), 'changed')
  assert.throws(() => publish(stage, yes))
  assert.deepEqual(fs.readdirSync(root), ['owner'])
})

test('SHOP-15 install an independent copy, publish the manifest last, preserve every original and refuse a repeat', t => {
  const { root, target, files, expected, install, manifest, asset } = setup(t)
  let calls = 0
  const location = install(() => {
    assert.equal(fs.existsSync(manifest), false)
    assert.equal(fs.existsSync(asset), !!calls++)
    return true
  })
  assert.equal(calls, 2)
  assert.equal(location, target)
  assert.deepEqual(readLocked(location, expected), files)
  files.get('site/index.html').fill(0)
  assert.equal(hash(fs.readFileSync(asset)), expected['site/index.html'])
  assert.deepEqual(fs.readdirSync(root).sort(), ['example.bench', 'owner'])
  files.set('site/index.html', fs.readFileSync(asset))
  assert.throws(() => install(yes), /exists/)
  assert.deepEqual(readLocked(location, expected), files)
})

test('SHOP-15 block stale permission and remove only unchanged files written by this attempt', t => {
  const { root, target, install, manifest } = setup(t)
  for (const denied of [() => false, () => undefined, () => Promise.resolve(true)]) {
    assert.throws(() => install(denied), /canceled/)
  }
  let attempts = 0
  assert.throws(() => install(() => !attempts++), /canceled/)
  assert.deepEqual(fs.readdirSync(root), ['owner'])
  assert.throws(() => install(() => {
    if (fs.existsSync(target)) {
      fs.writeFileSync(path.join(target, 'other'), 'Preserve')
      throw new Error('Lost focus')
    }
    return true
  }), /Lost focus/)
  assert.equal(fs.existsSync(manifest), false)
  assert.deepEqual(fs.readdirSync(target), ['other'])
  assert.equal(fs.readFileSync(path.join(target, 'other'), 'utf8'), 'Preserve')
})

test('SHOP-15 reject a changed inactive tree and retain edits without exposing a game', t => {
  const { install, manifest, asset, target } = setup(t)
  assert.throws(() => install(() => {
    if (fs.existsSync(asset)) fs.writeFileSync(asset, 'External edit')
    return true
  }))
  assert.equal(fs.readFileSync(asset, 'utf8'), 'External edit')
  assert.equal(fs.existsSync(manifest), false)
  assert.deepEqual(fs.readdirSync(target), ['site'])
})

test('SHOP-15 preserve a changed staging file and reject a new manifest at the final path', t => {
  const { root, install, manifest, target } = setup(t)
  let file
  assert.throws(() => install(() => {
    if (fs.existsSync(target)) {
      file = path.join(root, fs.readdirSync(root).find(n => n.startsWith('.manifest-')))
      fs.writeFileSync(file, 'New file')
    }
    return true
  }))
  assert.equal(fs.readFileSync(file, 'utf8'), 'New file')
  assert.equal(fs.existsSync(target), false)
  assert.throws(() => install(() => {
    if (fs.existsSync(target)) fs.writeFileSync(manifest, 'Owner')
    return true
  }))
  assert.equal(fs.readFileSync(manifest, 'utf8'), 'Owner')
  assert.deepEqual(fs.readdirSync(target), ['cartridge.xml'])
})

test('SHOP-15 keep a swapped folder untouched and never traverse a replacement link', t => {
  const { base, install, target, manifest } = setup(t)
  const elsewhere = path.join(base, 'Elsewhere')
  fs.mkdirSync(elsewhere)
  fs.writeFileSync(path.join(elsewhere, 'keep'), 'intact')
  const previous = path.join(base, 'Previous')
  assert.throws(() => install(() => {
    if (fs.existsSync(target)) {
      fs.renameSync(target, previous)
      fs.symlinkSync(elsewhere, target, 'junction')
    }
    return true
  }))
  assert.deepEqual(fs.readdirSync(elsewhere), ['keep'])
  assert.equal(fs.existsSync(manifest), false)
  assert.equal(fs.existsSync(path.join(previous, 'cartridge.xml')), false)
})

test('SHOP-15 reject traversal and incomplete or modified byte selections before creating any file', t => {
  const { root, files, expected, install } = setup(t)
  for (const name of ['../outside', '.private', 'drive:ads', 'site/CON', 'sub//page.html']) {
    files.set(name, Buffer.from('reject'))
    assert.throws(() => installGame(root, 'game', files, { ...expected, [name]: hash('reject') }, yes))
    files.delete(name)
  }
  assert.throws(() => installGame(root, '../item', files, expected, yes))
  files.set('cartridge.xml', Buffer.from('changed'))
  assert.throws(() => install(yes))
  files.delete('cartridge.xml')
  assert.throws(() => install(yes))
  assert.deepEqual(fs.readdirSync(root), ['owner'])
})

test('SHOP-15 clean up our short writes and fail closed on a volume without hard links', t => {
  const { root, install } = setup(t)
  const write = fs.writeFileSync
  for (const length of [0, 4]) {
    const mock = t.mock.method(fs, 'writeFileSync', (fd, bytes) => {
      if (bytes.toString().includes('<cartridge')) return write(fd, bytes)
      write(fd, bytes.subarray(0, length))
      throw new Error('No space')
    })
    assert.throws(() => install(yes), /No space/)
    mock.mock.restore()
    assert.deepEqual(fs.readdirSync(root), ['owner'])
  }
  const link = t.mock.method(fs, 'linkSync', () => { throw new Error('Unsupported volume') })
  assert.throws(() => install(yes), /Unsupported volume/)
  link.mock.restore()
  assert.deepEqual(fs.readdirSync(root), ['owner'])
})

test('UPD-08 stage only complete checked exports and mark only a fresh empty folder before writing', t => {
  const { root, files, expected, manifest, target } = setup(t)
  const create = mark => stageExport(root, 'example.bench', 'cartridge.xml', files, expected, mark)
  assert.throws(() => create(() => { throw new Error('Unsupported') }))
  assert.ok(!fs.existsSync(target))
  const stage = create(folder => {
    assert.equal(folder, target)
    assert.deepEqual(fs.readdirSync(folder), [])
    assert.ok(!fs.existsSync(manifest))
  })
  assert.ok(!fs.existsSync(manifest))
  fs.writeFileSync(path.join(target, 'Other'), 'keep')
  assert.throws(() => publish(stage, yes))
  assert.deepEqual(fs.readdirSync(target), ['Other'])
  assert.throws(() => create(() => assert.fail('Must not mark an existing folder')))
  assert.equal(fs.readFileSync(path.join(target, 'Other'), 'utf8'), 'keep')
})

test('SHOP-12 stage a single XML document and publish only after review', t => {
  const { storage } = setup(t)
  const root = storage.controllerFolder()
  const bytes = Buffer.from('Sample')
  const files = new Map([['Controller.xml', bytes]])
  const expected = { 'Controller.xml': hash(bytes) }
  const create = () => stageExport(root, 'Pad', 'Controller.xml', files, expected, () => {})
  const stage = create()
  assert.deepEqual(fs.readdirSync(stage.target), [])
  assert.throws(() => publish(stage, () => false))
  assert.ok(!fs.existsSync(stage.target))
  files.set('other.bin', bytes)
  assert.throws(() => stageExport(root, 'Pad', 'Controller.xml', files,
    { ...expected, 'other.bin': hash(bytes) }))
  files.delete('other.bin')
  const copy = create()
  assert.equal(publish(copy, yes), copy.target)
  assert.deepEqual(fs.readdirSync(copy.target), ['Controller.xml'])
  assert.deepEqual(fs.readFileSync(path.join(copy.target, 'Controller.xml')), bytes)
})

// Simulate a volume whose metadata is unchanged within one clock tick.
// Keep device and inode numbers, modes and actual file sizes intact.
function coarseClock(t) {
  for (const name of ['lstatSync', 'fstatSync']) {
    const raw = fs[name]
    t.mock.method(fs, name, (...args) => {
      const stat = raw(...args)
      if (typeof stat?.ino === 'bigint') {
        stat.ctimeNs = stat.mtimeNs = 1n
        if (stat.isDirectory()) {
          stat.nlink = 2n
          stat.size = 4096n
        }
      }
      return stat
    })
  }
}

test('SHOP-15 detect a same-size edit to either copy even if timestamps stay fixed', t => {
  coarseClock(t)
  for (const source of [true, false]) {
    const { input, copy, target, manifest } = staged(t)
    const stage = structuredClone(copy())
    const notice = path.join(source ? input : target, 'NOTICE')
    fs.writeFileSync(notice, 'Changed')
    assert.throws(() => publish(stage, yes), /changed/i)
    assert.equal(fs.existsSync(manifest), false)
    assert.equal(fs.readFileSync(notice, 'utf8'), 'Changed')
  }
})

test('SHOP-15 detect a new child in either nested folder even when directory metadata stays fixed', t => {
  coarseClock(t)
  for (const source of [true, false]) {
    const { input, copy, target, manifest } = staged(t)
    const stage = structuredClone(copy())
    const added = path.join(source ? input : target, 'site', 'locale', '.draft')
    fs.writeFileSync(added, 'Later')
    assert.throws(() => publish(stage, yes))
    assert.equal(fs.existsSync(manifest), false)
    assert.equal(fs.readFileSync(added, 'utf8'), 'Later')
  }
})

test('UPD-08 refuse an extra file in a staged export with unchanged directory metadata', t => {
  coarseClock(t)
  for (const controller of [true, false]) {
    const { root, files, expected } = setup(t)
    const entry = controller ? 'Controller.xml' : 'cartridge.xml'
    const bytes = Buffer.from('Checked')
    const stage = stageExport(root, 'example.package', entry,
      controller ? new Map([[entry, bytes]]) : files, controller ? { [entry]: hash(bytes) } : expected)
    const added = path.join(stage.target, 'Extra')
    fs.writeFileSync(added, 'Keeper')
    assert.throws(() => publish(stage, yes))
    assert.equal(fs.existsSync(path.join(stage.target, entry)), false)
    assert.equal(fs.readFileSync(added, 'utf8'), 'Keeper')
  }
})
