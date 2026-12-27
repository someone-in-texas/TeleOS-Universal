'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { storageBase, previewBase, openStorage } = require('../src/console/storage.cjs')
const preview = require('../src/host/portable.cjs')
const { scratch } = require('../tools/scratch.cjs')

function fixture(t) {
  const { temp } = scratch()
  const base = fs.mkdtempSync(path.join(temp, 'library-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  return base
}

test('developer storage stays in the approved workspace, smoke profiles stay separate', t => {
  const base = fixture(t)
  const { temp, local } = scratch(base)
  const home = fs.mkdtempSync(path.join(temp, 'universal-'))
  const app = path.join(base, 'out', 'target', 'app')
  assert.equal(storageBase(app, home, true), home)
  assert.equal(storageBase(app, home, false), local)
  assert.throws(() => storageBase(app, temp, false))
  assert.throws(() => storageBase(path.join(base, 'other'), home, true))
})

test('BUILD-03 relocated previews keep persistent data outside the app and protect it from game transfers', t => {
  const base = fixture(t)
  const appData = path.join(base, 'App Data')
  const root = path.join(base, 'Portable')
  const appDir = path.join(root, 'resources', 'app')
  fs.mkdirSync(appData)
  fs.mkdirSync(appDir, { recursive: true })
  const home = preview.scratch(base)
  assert.match(path.basename(home), /^universal-[a-zA-Z0-9]{6}$/)
  assert.equal(path.dirname(home), base)
  assert.throws(() => previewBase(appDir, root))
  const data = previewBase(appData, root)
  const store = openStorage(data)
  store.values.language = 'en'
  store.write()
  const sessions = store.sessionRoot()
  assert.deepEqual(preview.exclusions(appDir, home, sessions), [root, home, data])
  store.close()
  const renamed = path.join(base, 'Second copy')
  fs.renameSync(root, renamed)
  const next = openStorage(previewBase(appData, renamed))
  assert.equal(next.values.language, 'en')
  next.close()
  assert.deepEqual(fs.readdirSync(renamed), ['resources'])
  assert.deepEqual(fs.readdirSync(path.join(renamed, 'resources', 'app')), [])
  fs.writeFileSync(path.join(data, 'owner'), 'unrelated')
  assert.throws(() => previewBase(appData, renamed))
  assert.equal(fs.readFileSync(path.join(data, 'owner'), 'utf8'), 'unrelated')
})

test('a retired browser journal cannot block a relaunch or conceal a linked file', t => {
  const base = fixture(t)
  const storage = openStorage(base)
  const folder = storage.gameFolder('example.temporary')
  const transient = path.join(folder, 'DIPS-journal')
  fs.writeFileSync(transient, 'disposable')
  const list = fs.readdirSync
  t.mock.method(fs, 'readdirSync', (dir, options) => {
    const names = list(dir, options)
    if (dir === folder && names.includes('DIPS-journal')) fs.unlinkSync(transient)
    return names
  })
  assert.equal(storage.gameFolder('example.temporary'), folder)
  const keep = path.join(base, 'keep')
  fs.writeFileSync(keep, 'original')
  fs.linkSync(keep, path.join(folder, 'unsafe'))
  fs.writeFileSync(transient, 'disposable')
  assert.throws(() => storage.gameFolder('example.temporary'), /Browser profile check found a file with multiple links/)
  assert.equal(fs.readFileSync(keep, 'utf8'), 'original')
  storage.close()
})

test('WEB-08 recheck a recreated journal once without admitting aliases or bypassing errors', t => {
  const base = fixture(t)
  const storage = openStorage(base)
  const open = () => storage.gameFolder('example.journal')
  const folder = open()
  const file = path.join(folder, 'DIPS-journal')
  const keep = path.join(base, 'keep')
  fs.writeFileSync(keep, 'original')
  const resolve = fs.realpathSync
  for (const action of ['new', 'retired', 'linked', 'directory', 'alias', 'missing', 'denied']) {
    fs.writeFileSync(file, 'temporary')
    let attempts = 0
    const lookup = t.mock.method(fs, 'realpathSync', (name, ...args) => {
      if (name !== file) return resolve(name, ...args)
      if (++attempts === 1) {
        if (action === 'denied') throw Object.assign(new Error('denied'), { code: 'EACCES' })
        fs.unlinkSync(file)
        if (action === 'linked') fs.linkSync(keep, file)
        else if (action === 'directory') fs.mkdirSync(file)
        else if (action !== 'retired') fs.writeFileSync(file, 'replacement')
      } else if (action !== 'missing') {
        return action === 'alias' ? keep : resolve(name, ...args)
      }
      throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    })
    if (action === 'new' || action === 'retired') assert.equal(open(), folder)
    else if (action === 'missing') assert.throws(open, { code: 'ENOENT' })
    else if (action === 'denied') assert.throws(open, { code: 'EACCES' })
    else assert.throws(open, /Unrecognized developer state/)
    lookup.mock.restore()
    assert.equal(attempts, ['new', 'alias', 'missing'].includes(action) ? 2 : 1)
    if (action === 'directory') fs.rmdirSync(file)
    else if (action !== 'retired') fs.unlinkSync(file)
    assert.equal(fs.readFileSync(keep, 'utf8'), 'original')
  }
  storage.close()
})

test('WEB-08 browser profile failures report the kind of entry without its path or game ID', t => {
  const base = fixture(t)
  const storage = openStorage(base)
  const id = 'example.private'
  const open = () => storage.gameFolder(id)
  const file = path.join(open(), 'private-name')
  fs.writeFileSync(file, 'unrelated')
  const stat = fs.lstatSync
  for (const [link, kind] of [[true, 'a symbolic link'], [false, 'a special file']]) {
    const changed = t.mock.method(fs, 'lstatSync', (name, options) => {
      if (name !== file) return stat(name, options)
      return { isDirectory: () => false, isFile: () => false, isSymbolicLink: () => link }
    })
    assert.throws(open, {
      message: 'Unrecognized developer state. Browser profile check found ' + kind + '. Original data preserved.'
    })
    changed.mock.restore()
  }
  assert.equal(fs.readFileSync(file, 'utf8'), 'unrelated')
  storage.close()
})

test('a last zero-link stat requires a vanished regular file and cannot hide a replacement', t => {
  const root = fixture(t)
  const storage = openStorage(root)
  const open = () => storage.gameFolder('example.leveldb')
  const folder = open()
  const file = path.join(folder, 'MANIFEST-000001')
  const original = path.join(root, 'keep')
  fs.writeFileSync(original, 'untouched')
  const stat = fs.lstatSync
  for (const action of ['retired', 'present', 'replaced', 'linked']) {
    fs.writeFileSync(file, 'temporary')
    let observed = false
    const during = t.mock.method(fs, 'lstatSync', (name, options) => {
      const info = stat(name, options)
      if (!observed && name === file && info) {
        observed = true
        if (action !== 'present') fs.unlinkSync(file)
        if (action === 'replaced') fs.writeFileSync(file, 'new')
        if (action === 'linked') fs.linkSync(original, file)
        info.nlink = 0n
      }
      return info
    })
    if (action === 'retired') assert.equal(open(), folder)
    else assert.throws(open, /Unrecognized developer state\. Browser profile check found a file with zero links at an occupied path/)
    assert.ok(observed)
    during.mock.restore()
    if (action !== 'retired') fs.unlinkSync(file)
  }
  assert.equal(fs.readFileSync(original, 'utf8'), 'untouched')
  storage.close()
})

test('per-ID state survives reopen with a single writer and no cross-game access', t => {
  const base = fixture(t)
  const store = openStorage(base)
  assert.throws(() => openStorage(base), /already running/)
  const original = store.gameFolder('example.one')
  assert.notEqual(original, store.gameFolder('example.two'))
  assert.ok(original.startsWith(base + path.sep))
  assert.ok(!original.includes('example.one'))
  store.values.settings = { motion: false }
  store.write()
  store.write()
  store.close()
  store.close()
  assert.throws(() => store.write())
  const next = openStorage(base)
  assert.equal(next.gameFolder('example.one'), original)
  assert.deepEqual(next.values.settings, { motion: false })
  next.close()
})

test('preserve unrelated folders, external changes, hard links and unknown versions', t => {
  const base = fixture(t)
  const root = path.join(base, 'console-v1')
  fs.mkdirSync(root)
  assert.throws(() => openStorage(base))
  assert.deepEqual(fs.readdirSync(root), [])
  fs.rmdirSync(root)
  const store = openStorage(base)
  const file = path.join(root, 'state.json')
  const dest = store.gameFolder('example.one')
  store.write()
  fs.linkSync(file, path.join(dest, 'alias'))
  assert.throws(() => store.gameFolder('example.one'))
  assert.throws(() => store.write())
  fs.unlinkSync(path.join(dest, 'alias'))
  fs.writeFileSync(file, '{"format":2}')
  assert.throws(() => store.write())
  store.close()
  assert.throws(() => openStorage(base))
  assert.equal(fs.readFileSync(file, 'utf8'), '{"format":2}')
  assert.equal(fs.existsSync(path.join(root, 'running')), false)
})

test('SHOP-10 independent registration file rejects external edits, stale handles, aliases and lost ownership', t => {
  const base = fixture(t)
  const store = openStorage(base)
  const parent = path.join(base, 'console-v1/MyShops')
  const directory = path.join(parent, 'Subscriptions')
  const file = path.join(directory, 'registrations.json')
  const record = store.shops()
  assert.equal(record.current(), null)
  const stale = store.shops()
  const first = '{"version":1}'
  record.write(first)
  assert.throws(() => stale.write('changed'))
  assert.equal(store.shops().current(), first)
  assert.throws(() => record.write('x'.repeat(16 * 1024 ** 2 + 1)))
  const alias = path.join(parent, 'alias')
  fs.linkSync(file, alias)
  assert.throws(() => record.current())
  fs.unlinkSync(alias)
  fs.writeFileSync(file, 'external edit')
  assert.throws(() => record.write('{}'))
  assert.equal(fs.readFileSync(file, 'utf8'), 'external edit')
  fs.writeFileSync(file, first)
  fs.writeFileSync(path.join(parent, 'owner'), 'unknown')
  assert.throws(() => record.write('{}'))
  assert.throws(() => store.shops())
  assert.equal(fs.readFileSync(file, 'utf8'), first)
  store.values.example = true
  store.write()
  store.close()
  assert.throws(() => record.current())
  const next = openStorage(base)
  assert.equal(next.values.example, true)
  next.close()
})

test('SHOP-10 an unreadable record or linked folder cannot block unrelated settings', t => {
  const base = fixture(t)
  const store = openStorage(base)
  const folder = path.join(base, 'console-v1/MyShops')
  const outside = fs.mkdtempSync(path.join(base, 'other-'))
  fs.symlinkSync(outside, folder, 'junction')
  assert.throws(() => store.shops())
  assert.deepEqual(fs.readdirSync(outside), [])
  fs.unlinkSync(folder)
  store.shops()
  fs.writeFileSync(path.join(folder, 'Subscriptions/registrations.json'), Buffer.from([0xff]))
  assert.throws(() => store.shops())
  store.write()
  store.close()
})

test('a linked profile is never opened and no files are written through it', t => {
  const base = fixture(t)
  const store = openStorage(base)
  const outside = fs.mkdtempSync(path.join(base, 'unrelated-'))
  fs.symlinkSync(outside, path.join(base, 'console-v1/games'), 'junction')
  assert.throws(() => store.gameFolder('example.one'))
  assert.deepEqual(fs.readdirSync(outside), [])
  store.close()
})

test('BUILD-04 a release can check the same library binding without reading or locking its contents', t => {
  const { libraryID } = require('../src/console/storage.cjs')
  const base = fixture(t)
  const original = openStorage(base)
  const root = path.join(base, 'console-v1')
  const id = original.approvalScope
  original.close()
  fs.writeFileSync(path.join(root, 'state.json'), 'unreadable as settings')
  assert.equal(libraryID(root), id)
  assert.equal(fs.existsSync(path.join(root, 'running')), false)
  fs.renameSync(root, path.join(base, 'older'))
  assert.throws(() => libraryID(root))
  assert.throws(() => libraryID(path.join(base, 'older')))
  const other = openStorage(base)
  other.close()
  assert.notEqual(libraryID(root), id)
  fs.writeFileSync(path.join(root, 'owner'), 'unknown')
  assert.throws(() => libraryID(root))
})

test('a retiring cache directory cannot block a launch or hide a replaced browser folder', t => {
  const base = fixture(t)
  const storage = openStorage(base)
  const id = 'example.ephemeral'
  const profile = storage.gameFolder(id)
  const cache = path.join(profile, 'cache')
  const saved = path.join(base, 'previous')
  const stat = fs.lstatSync
  for (const action of ['retire', 'replace', 'link', 'drop-root']) {
    fs.mkdirSync(cache)
    let applied = false
    const replaced = t.mock.method(fs, 'lstatSync', (name, options) => {
      const result = stat(name, options)
      if (!applied && name === cache && result) {
        applied = true
        if (action === 'retire') fs.rmdirSync(cache)
        if (action === 'replace') {
          fs.renameSync(cache, saved)
          fs.mkdirSync(cache)
        }
        if (action === 'link') {
          fs.renameSync(cache, saved)
          fs.symlinkSync(saved, cache, 'junction')
        }
        if (action === 'drop-root') fs.renameSync(profile, saved)
      }
      return result
    })
    if (action === 'retire') assert.equal(storage.gameFolder(id), profile)
    // A failed rename or unsupported junction in the test itself must
    // not count as the profile guard rejecting a changed directory.
    else assert.throws(() => storage.gameFolder(id), /Unrecognized developer state/)
    assert.ok(applied)
    replaced.mock.restore()
    if (action === 'link') fs.unlinkSync(cache)
    if (action === 'replace') fs.rmdirSync(cache)
    if (action !== 'retire') fs.rmSync(saved, { recursive: true })
  }
  storage.close()
})
