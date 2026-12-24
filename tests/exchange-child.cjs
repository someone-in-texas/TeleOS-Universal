'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { exported } = require('./activate.cjs')
const { updateSource } = require('./upgrade.cjs')
const { channels } = require('../src/host/channels.cjs')
const { verifiedCopy } = require('../src/runtime/verified-copy.cjs')
const { replaceExport } = require('../src/runtime/replace-export.cjs')

// No cleanup or exception unwinding. Leave the fixture and stale process
// lock to the parent at the exact boundary being tested.
async function stop() {
  const [build, kind, point, extra] = process.argv.slice(2)
  assert.match(build, /^[a-f0-9]{64}$/)
  assert.ok(['game', 'controller'].includes(kind) && extra === undefined)
  assert.ok(['before', 'first', 'second', 'swapped', 'committed',
    'reserved', 'linked', 'published', 'finished'].includes(point))
  const h = await exported({ after() {} }, kind === 'controller', {}, process.cwd())
  const scratch = path.join(h.base, 'writer')
  fs.mkdirSync(scratch)
  Object.assign(h.channels, channels(path.resolve(__dirname, '..'), build, scratch))
  if (['reserved', 'linked', 'published', 'finished'].includes(point)) {
    const { linkSync, unlinkSync } = fs
    const { id } = h.event.release
    fs.writeFileSync(path.join(h.storage.gameFolder(id), 'round'), '12', { flag: 'wx' })
    fs.linkSync = (from, to) => {
      if (to !== h.file) return linkSync(from, to)
      assert.equal(h.storage.values.pendingExchange?.format, 2)
      if (point === 'reserved') process.exit(73)
      linkSync(from, to)
      if (point === 'linked') process.exit(73)
    }
    fs.unlinkSync = file => {
      unlinkSync(file)
      if (point === 'published' && file === path.join(h.root, h.storage.values.pendingExchange?.name ?? '')) {
        process.exit(73)
      }
    }
    const record = await h.install()
    assert.equal(point, 'finished')
    assert.equal(record.id, id)
    assert.equal(h.storage.values.pendingExchange, undefined)
    process.exit(73)
  }
  const installed = await h.install()
  h.reopen()
  fs.writeFileSync(path.join(h.storage.gameFolder(installed.id), 'round'), '12', { flag: 'wx' })
  const { event, download } = await updateSource(h, installed).request()
  const signal = h.stop.signal
  const target = await verifiedCopy(h.library, installed, signal)
  const { exchange } = h.channels
  h.channels.exchange = (live, backup, ...stats) => {
    assert.equal(live, h.target)
    const held = path.join(path.dirname(backup), '.previous')
    assert.equal(fs.existsSync(held), false)
    if (point === 'before') process.exit(73)
    if (point === 'first' || point === 'second') {
      // Reproduce both intermediate Windows layouts on every target.
      fs.renameSync(live, held)
      if (point === 'second') fs.renameSync(backup, live)
      process.exit(73)
    }
    exchange(live, backup, ...stats)
    if (point === 'swapped') process.exit(73)
  }
  const record = await replaceExport(download, event, installed, target, {
    library: h.library, catalog: h.profiles, signal,
    active: () => true, confirm: () => true, verify: async () => true
  })
  assert.equal(point, 'committed')
  assert.equal(record.commit, event.release.commit)
  process.exit(73)
}

stop().catch(error => {
  console.error(error)
  process.exitCode = 1
})
