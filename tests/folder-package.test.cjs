'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { inspectFolder, receiveFolder, claimFolder, claimExport, receivePackage, receiveRepository } =
  require('../src/updates/public-package.cjs')
const { shopEntry, folderEntry } = require('../src/runtime/shops.cjs')
const { first } = require('./storefront.cjs')
const { folders, upstream } = require('./folder-source.cjs')
const { game } = require('./public-gallery.cjs')

for (const profile of [false, true]) {
  const title = profile ? 'mapping' : 'game'
  test('SHOP-15 read only the selected ' + title + ' inside the accepted public shop commit', async () => {
    const api = await folders({ profile })
    const { shop, item, spec } = api
    assert.equal(folderEntry({ ...shop }, item), undefined)
    assert.equal(folderEntry(shop, { ...item }), undefined)
    assert.equal(shopEntry(shop, item), undefined)
    const plan = await inspectFolder(spec, api)
    assert.deepEqual(api.requests, [{ source: first.source, owner: first.owner, repository: first.repository,
      kind: item.kind, branch: first.branch, pin: first.commit }])
    assert.deepEqual(api.reads, ['TeleOS-Shop.xml', profile ? 'Input/Controller.xml' : 'Day Trip/cartridge.xml'])
    assert.deepEqual(api.transfers, [])
    assert.equal(plan.release.source, first.source)
    assert.equal(plan.release.digest, item.details.manifest)
    assert.equal(plan.count, profile ? 1 : 4)
    if (!profile) assert.equal(plan.release.upstream, upstream)
    await assert.rejects(receiveFolder({ ...spec }, plan, api))
    await assert.rejects(receivePackage(spec, plan, api))
    await assert.rejects(receiveRepository(spec, plan, api))
    const copy = await receiveFolder(spec, plan, api)
    assert.deepEqual([...copy.files.keys()], profile ? ['Controller.xml'] :
      ['cartridge.xml', 'NOTICE', 'View/style.css', 'index.html'])
    assert.deepEqual(api.transfers, profile ? [] : ['Day Trip/NOTICE', 'Day Trip/View/style.css', 'Day Trip/index.html'])
    assert.ok(api.requests.every(row => row.source === first.source))
    assert.throws(() => claimExport(copy))
    assert.throws(() => claimFolder(copy, { ...spec }))
    assert.equal(claimFolder(copy, spec), copy)
    assert.throws(() => claimFolder(copy, spec))
  })
}

test('SHOP-15 reject changed identities, catalog, folder, declaration and exact game tree', async () => {
  for (const origin of [{ source: upstream }, { owner: '111' }, { repository: '123' },
    { branch: 'other' }, { commit: 'b'.repeat(40) }]) {
    const api = await folders({ origin })
    await assert.rejects(inspectFolder(api.spec, api))
    assert.equal(api.reads.length, 0)
  }
  for (const [file, data] of [['TeleOS-Shop.xml', Buffer.from('new')],
    ['Day Trip/cartridge.xml', game('1.3', 'example.trip')], ['Day Trip/script.sh', Buffer.from('invalid')],
    ['Day Trip/NOTICE', Buffer.from('different')]]) {
    const api = await folders()
    const plan = await inspectFolder(api.spec, api)
    api.files.set(file, data)
    await assert.rejects(receiveFolder(api.spec, plan, api))
    assert.deepEqual(api.transfers, [])
  }
})

test('SHOP-15 end the transfer on cancellation, switched files or loss of focus', async () => {
  for (const transfer of [
    ({ controller }) => controller.abort(),
    ({ files, name }) => files.set(name, Buffer.from('switched'))
  ]) {
    const api = await folders({ transfer })
    const plan = await inspectFolder(api.spec, api)
    await assert.rejects(receiveFolder(api.spec, plan, api))
    assert.equal(api.transfers.length, 1)
  }
  const api = await folders()
  await assert.rejects(inspectFolder(api.spec, { ...api, active: () => false }))
  await assert.rejects(inspectFolder(api.spec, { ...api, upgrade: { installed: {} } }))
  assert.equal(api.requests.length, 0)
})
