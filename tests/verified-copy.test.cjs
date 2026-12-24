'use strict'
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { exported } = require('./activate.cjs')
const { verifiedCopy } = require('../src/runtime/verified-copy.cjs')

for (const controller of [true, false]) {
  const kind = controller ? 'controller' : 'game'
  test('UPD-08 bind the ' + kind + ' receipt to the host view, marker and entire installed tree', async t => {
    const h = await exported(t, controller)
    const installed = await h.install()
    h.reopen()
    const check = () => verifiedCopy(h.library, installed, h.stop.signal)
    const first = await check()
    assert.equal(first.folder, h.target)
    first.current()
    const loose = path.join(h.target, '.private')
    fs.writeFileSync(loose, 'keep')
    assert.throws(first.current)
    await assert.rejects(check())
    assert.equal(fs.readFileSync(loose, 'utf8'), 'keep')
    fs.unlinkSync(loose)
    const second = await check()
    const other = path.join(h.root, 'Another')
    fs.mkdirSync(other)
    fs.copyFileSync(h.file, path.join(other, path.basename(h.file)))
    assert.throws(second.current)
    await assert.rejects(check())
    fs.renameSync(other, path.join(h.root, '.other'))
    const view = controller ? h.home.profiles : h.home.games
    const original = view[0]
    view[0] = { ...original }
    assert.throws(second.current)
    await assert.rejects(check())
    view[0] = original
    const fresh = await check()
    fs.appendFileSync(controller ? h.file : path.join(h.target, 'NOTICE'), 'altered')
    assert.throws(fresh.current)
    await assert.rejects(check())
  })

  test('UPD-08 refuse a changed receipt, a missing channel or a checkout over a ' + kind, async t => {
    const h = await exported(t, controller)
    const installed = await h.install()
    h.reopen()
    const check = (record = installed) => verifiedCopy(h.library, record, h.stop.signal)
    const current = await check()
    await assert.rejects(check({ ...installed, commit: '9'.repeat(40) }))
    const marker = h.channels.read
    h.channels.read = () => 'direct'
    assert.throws(current.current)
    await assert.rejects(check())
    h.channels.read = marker
    fs.mkdirSync(path.join(h.target, '.git'))
    await assert.rejects(check())
    fs.rmdirSync(path.join(h.target, '.git'))
    const final = await check()
    h.stop.abort()
    assert.throws(final.current)
    await assert.rejects(check())
  })
}

test('UPD-08 an updated mapping keeps the original directory and must pass a fresh conflict scan', async t => {
  const h = await exported(t, true)
  const installed = await h.install()
  h.reopen()
  const newer = Buffer.from(fs.readFileSync(h.file, 'utf8').replace('Field Pad', 'Next Pad'))
  const replace = () => h.profiles.checkReplacement(newer, h.target, installed)
  assert.equal(replace().name, 'Next Pad')
  const unrelated = path.join(h.root, 'Other Pad')
  fs.mkdirSync(unrelated)
  fs.writeFileSync(path.join(unrelated, 'Controller.xml'), 'incomplete')
  assert.equal(replace().name, 'Next Pad')
  assert.equal(h.profiles.refresh().profileIssues.length, 1)
  assert.throws(() => h.profiles.checkReplacement(newer, h.target, { ...installed, id: 'other.device' }))
  fs.mkdirSync(path.join(h.root, 'Next Pad'))
  assert.throws(replace)
  assert.ok(fs.existsSync(h.file))
})
