'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { owned } = require('./owned-copy.cjs')
const { selection } = require('./shared-selection.cjs')
const { ownedCopy, claimTarget } = require('../src/runtime/verified-copy.cjs')
const { externalProject } = require('../src/runtime/shared-project.cjs')

for (const controller of [false, true]) {
  const kind = controller ? 'mapping' : 'game'
  test('UPD-04 a shared personal ' + kind + ' needs its own current library view and selection', async t => {
    const h = await owned(t, controller)
    const { library, software, settings, original, shared, verify } = h
    assert.equal(software.scan.owned(original), true)
    assert.equal(software.scan.project(original), false)
    await assert.rejects(externalProject(library, software.scan, original, shared, settings.signal))
    await assert.rejects(verify({ ...original }))
    await assert.rejects(verify(original, { ...shared, binding: '0'.repeat(64) }))
    const target = await verify()
    assert.equal(target.local.id, original.id)
    assert.equal(target.local.folder, path.basename(h.folder))
    assert.equal(target.local.digest, original.digest)
    assert.equal(target.local.source, shared.current.source)
    assert.ok(!JSON.stringify(target.local).includes(h.base))
    assert.throws(() => claimTarget(target, library, undefined))
    assert.throws(() => claimTarget(target, library, undefined, structuredClone(shared)))
    assert.throws(() => claimTarget({ ...target }, library, undefined, shared))
    claimTarget(target, library, undefined, shared)
    assert.throws(() => claimTarget(target, library, undefined, shared))
  })

  test('UPD-08 never replace an edited or ambiguous shared ' + kind, async t => {
    const h = await owned(t, controller)
    const { folder, file, verify, library } = h
    for (const extra of ['.draft', '.git', 'notes.txt']) {
      const target = await verify()
      const name = path.join(folder, extra)
      fs.writeFileSync(name, 'work in progress')
      assert.throws(target.current)
      await assert.rejects(verify())
      assert.equal(fs.readFileSync(name, 'utf8'), 'work in progress')
      fs.unlinkSync(name)
    }
    const alias = path.join(h.root, 'Another copy')
    const target = await verify()
    fs.mkdirSync(alias)
    fs.copyFileSync(file, path.join(alias, path.basename(file)))
    assert.throws(target.current)
    await assert.rejects(verify())
    fs.rmSync(alias, { recursive: true })
    const live = await verify()
    fs.appendFileSync(controller ? file : path.join(folder, 'index.html'), ' ')
    assert.throws(live.current)
    await assert.rejects(verify())
    assert.equal(library.channels.read(folder), 'direct')
  })

  test('UPD-08 a shop marker or a managed marker stops shared ' + kind + ' replacement', async t => {
    const h = await owned(t, controller)
    const target = await h.verify()
    for (const marker of ['pinned', 'repository']) {
      h.library.channels.read = () => marker
      assert.throws(target.current)
      await assert.rejects(h.verify())
    }
  })
}

test('UPD-04 an external game is never eligible for an in-place change', async t => {
  const h = await selection(t)
  assert.equal(h.software.scan.project(h.original), true)
  assert.equal(h.software.scan.owned(h.original), false)
  await assert.rejects(ownedCopy(h.library, h.software.scan, h.original, h.shared, h.settings.signal))
})
