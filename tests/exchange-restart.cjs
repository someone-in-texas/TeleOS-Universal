'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')
const { scratch } = require('../tools/scratch.cjs')
const { host } = require('../tools/targets.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { channels } = require('../src/host/channels.cjs')
const { ProfileCatalog } = require('../src/input/catalog.cjs')
const { GameLibrary } = require('../src/runtime/library.cjs')
const { receipts } = require('../src/updates/receipts.cjs')
const { pendingExchange } = require('../src/updates/exchange-journal.cjs')
const { reviewExchange, restoreExchange } = require('../src/runtime/restore-export.cjs')
const { reviewPublication, finishPublication } = require('../src/runtime/resume-install.cjs')
const { verifiedCopy } = require('../src/runtime/verified-copy.cjs')

// A real process must own the working directory and marker service.
// Run only with the explicit native helper in replace-export.test.cjs.
async function restart(t, build, kind, point) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'received-'))
  t.after(() => fs.rmSync(base, { recursive: true, maxRetries: 4 }))
  // A runtime can create its own cache before the first script runs.
  // Keep the console fixture empty until the child validates it.
  const home = fs.mkdtempSync(path.join(scratch().temp, 'process-'))
  t.after(() => fs.rmSync(home, { recursive: true, maxRetries: 4 }))
  const env = { HOME: home, USERPROFILE: home, TMP: home, TMPDIR: home, TEMP: home }
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot
  const child = spawnSync(process.execPath, [path.join(__dirname, 'exchange-child.cjs'), build, kind, point], {
    cwd: base, env, encoding: 'utf8', timeout: 30000, windowsHide: true
  })
  assert.ifError(child.error)
  assert.equal(child.status, 73, child.stderr)
  assert.equal(child.signal, null)
  const lock = path.join(base, 'console-v1', 'running')
  assert.equal(fs.readFileSync(lock, 'utf8').split(' ')[0], String(child.pid))
  const check = path.join(base, 'reader')
  fs.mkdirSync(check)
  const storage = openStorage(base)
  try {
    const catalog = new ProfileCatalog(storage, [])
    const home = { game: { id: 'example.bench' }, media: new Map(), ...catalog.refresh() }
    const library = new GameLibrary(path.join(base, 'app'), host().id, storage, home)
    library.channels = channels(path.resolve(__dirname, '..'), build, check)
    const book = receipts(storage)
    assert.equal(book.size, 1)
    const [record] = book.values()
    const { id } = record
    const committed = point === 'committed'
    const expected = kind === 'game' ? committed ? '2.0' : '1.0' : committed ? '1.3' : '1.2'
    assert.equal(record.kind, kind)
    assert.equal(record.version, expected)
    if (committed || point === 'finished') {
      assert.equal(pendingExchange(storage), undefined)
      assert.throws(() => reviewExchange(library, catalog))
      assert.throws(() => reviewPublication(library, catalog))
    } else {
      assert.equal(pendingExchange(storage).id, id)
      assert.ok(![...home.games, ...home.profiles].some(row => row.id === id))
      if (['reserved', 'linked', 'published'].includes(point)) {
        const review = reviewPublication(library, catalog)
        assert.equal(review.id, id)
        assert.equal(review.version, expected)
        assert.throws(() => reviewExchange(library, catalog))
        assert.ok(finishPublication(review, library, catalog, row => row === review))
      } else {
        const review = reviewExchange(library, catalog)
        assert.equal(review.moved, point !== 'before')
        assert.throws(() => reviewPublication(library, catalog))
        assert.ok(restoreExchange(review, library, catalog, row => row === review))
      }
      Object.assign(home, catalog.refresh())
      library.refresh()
    }
    assert.equal(pendingExchange(storage), undefined)
    assert.deepEqual(receipts(storage).get(id), record)
    await verifiedCopy(library, record, new AbortController().signal)
    if (kind === 'game') assert.equal(library.open(id).metadata.version, expected)
    else assert.equal(home.profiles.find(item => item.id === id).version, expected)
    assert.equal(fs.readFileSync(path.join(storage.gameFolder(id), 'round'), 'utf8'), '12')
  } finally { storage.close() }
  assert.equal(fs.existsSync(lock), false)
}

function verifyRestarts(build) {
  for (const kind of ['game', 'controller']) {
    for (const point of ['reserved', 'linked', 'published', 'finished']) {
      test('UPD-01 reopen after abrupt ' + kind + ' install exit at ' + point, t => restart(t, build, kind, point))
    }
    for (const point of ['before', 'first', 'second', 'swapped', 'committed']) {
      test('UPD-01 reopen after abrupt ' + kind + ' update exit at ' + point, t => restart(t, build, kind, point))
    }
  }
}

module.exports = { verifyRestarts }
