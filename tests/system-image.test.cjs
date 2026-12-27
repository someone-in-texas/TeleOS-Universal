'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { targets } = require('../targets.json')
const { home, packageAt } = require('./system-fixture.cjs')
const { verifyImage, verifyDownload } = require('../src/updates/system-image.cjs')

test('BUILD-04 compare the entire signed archive and exact directory with independent CPU headers', t => {
  const base = home(t)
  for (const target of targets) {
    // Windows cannot retain POSIX mode bits on an extracted Unix image.
    if (process.platform === 'win32' && target.platform !== 'win32') continue
    const p = packageAt(base, { target })
    assert.ok(verifyDownload(p.release, p.archive))
    const app = verifyImage(p.release, p.root)
    assert.ok(Object.isFrozen(app))
    assert.equal(app.entry, p.file(p.entry))
    assert.equal(app.binary, p.file(p.binary))
    assert.throws(() => verifyImage({ ...p.release }, p.root))
    const wrong = packageAt(base, { target, edit(data, { binary }) {
      const at = { win32: 84, linux: 18, darwin: 4 }[target.platform]
      data[binary][at] ^= 1
    } })
    assert.throws(() => verifyImage(wrong.release, wrong.root))
    const alias = path.join(p.folder, 'different.zip')
    fs.copyFileSync(p.archive, alias)
    assert.throws(() => verifyDownload(p.release, alias))
    fs.writeFileSync(p.archive, Buffer.alloc(p.release.archiveBytes))
    assert.throws(() => verifyDownload(p.release, p.archive))
    fs.appendFileSync(p.archive, 'x')
    assert.throws(() => verifyDownload(p.release, p.archive))
  }
})

test('BUILD-04 a valid distribution signature cannot opt a player into development or change the product', t => {
  const base = home(t)
  for (const fields of [
    { 'Settings/Contributor.conf': '1\n' }, { 'Settings/Contributor.conf': '0' },
    { 'Settings/Contributor.local.conf': '1\n' }, { 'Settings/Website.local.conf': 'example' },
    { 'resources/app/Contributor.LOCAL.conf': '1\n' }, { 'resources/app/MyPhotos/sample.png': 'secret' },
    { 'resources/app/LocalCartridges.txt': 'private' }, { 'resources/app/Repository.json': '{}' },
    { 'resources/app/package.json': '{"name":"Other","main":"src/main.cjs","version":"0.0.0"}' },
    { version: 'unexpected' }, { 'resources/app/NOTICE': '' }, { 'resources/other': 'unreviewed' }
  ]) {
    const p = packageAt(base, { edit(data) { Object.assign(data, fields) } })
    assert.throws(() => verifyImage(p.release, p.root))
  }
  const missing = packageAt(base, { edit(data) { delete data['resources/app/LICENSE'] } })
  assert.throws(() => verifyImage(missing.release, missing.root))
  for (const changed of [{ version: '20.0.1' }, { payload: 'a'.repeat(64) }, { inventory: 'b'.repeat(64) }]) {
    const p = packageAt(base, { changed })
    assert.throws(() => verifyImage(p.release, p.root))
  }
})

test('BUILD-04 recheck the contents and membership after inspecting release metadata', t => {
  require('./coarse-clock.cjs').coarseClock(t)
  const base = home(t)
  for (const edit of ['same size', 'extra', 'index']) {
    const p = packageAt(base)
    const open = fs.openSync
    let opens = 0, changed = false
    const hook = t.mock.method(fs, 'openSync', (file, ...args) => {
      // The second open reads the app metadata after the image walk.
      if (file === p.file('resources/app/package.json') && ++opens === 2) {
        changed = true
        if (edit === 'extra') fs.writeFileSync(p.file('resources/other'), 'Keep')
        else {
          const name = edit === 'index' ? 'teleos-preview.json' : 'resources/app/LICENSE'
          const data = fs.readFileSync(p.file(name))
          data[0] ^= 1
          fs.writeFileSync(p.file(name), data)
        }
      }
      return open(file, ...args)
    })
    try {
      assert.throws(() => verifyImage(p.release, p.root), undefined, edit)
      assert.ok(changed)
    } finally { hook.mock.restore() }
  }
})

test('UPD-12 refuse changes to any package file, modes, links, extra or missing entries and hard links', t => {
  const base = home(t)
  const p = packageAt(base)
  const check = () => verifyImage(p.release, p.root)
  const file = p.file('resources/app/src/main.cjs')
  const original = fs.readFileSync(file)
  fs.writeFileSync(file, Buffer.alloc(original.length))
  assert.throws(check)
  fs.unlinkSync(file)
  assert.throws(check)
  fs.writeFileSync(file, original)
  assert.ok(check())
  const elsewhere = path.join(base, 'other')
  fs.linkSync(file, elsewhere)
  assert.throws(check)
  fs.unlinkSync(elsewhere)
  fs.mkdirSync(p.file('extra'))
  assert.throws(check)
  fs.rmdirSync(p.file('extra'))
  if (process.platform !== 'win32') {
    fs.chmodSync(file, 0o700)
    assert.throws(check)
    fs.chmodSync(file, 0o600)
    fs.renameSync(file, elsewhere)
    fs.symlinkSync(elsewhere, file)
    assert.throws(check)
    assert.deepEqual(fs.readFileSync(elsewhere), original)
  }
})

// Test the platform's real directory indirection. Windows cannot represent
// the relative POSIX framework links in a Mac image.
if (process.platform === 'win32') {
  test('UPD-12 refuse a junction in a verified Windows package even with identical contents', t => {
    for (const target of targets.filter(t => t.platform === 'win32')) {
      const p = packageAt(home(t), { target })
      assert.ok(verifyImage(p.release, p.root))
      const source = p.file('resources/app/src')
      const moved = path.join(p.folder, 'outside')
      fs.renameSync(source, moved)
      fs.symlinkSync(moved, source, 'junction')
      assert.ok(fs.lstatSync(source).isSymbolicLink())
      assert.throws(() => verifyImage(p.release, p.root))
      fs.unlinkSync(source)
      fs.renameSync(moved, source)
      assert.ok(verifyImage(p.release, p.root))
    }
  })
} else test('UPD-12 accept only pinned framework aliases with present destinations on Mac', t => {
  const base = home(t)
  const target = targets.find(t => t.platform === 'darwin')
  const folder = 'Electron.app/Contents/Frameworks/Mantle.framework/'
  const build = (current = 'A', name = 'Mantle', destination = 'Versions/Current/Mantle', content = true) =>
    packageAt(base, { target, edit(data, { links }) {
      data[folder + 'Versions/A/Base'] = 'present'
      if (content) data[folder + 'Versions/A/Mantle'] = 'library'
      links[folder + 'Versions/Current'] = current
      links[folder + name] = destination
    } })
  const valid = build()
  assert.ok(verifyImage(valid.release, valid.root))
  for (const p of [build('B'), build('../A'), build('A', 'Other'), build('A', 'Mantle', '/elsewhere'),
    build('A', 'Mantle', 'Versions/A/Mantle'), build('A', 'Mantle', undefined, false)]) {
    assert.throws(() => verifyImage(p.release, p.root))
  }
})
