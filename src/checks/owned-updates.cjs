'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { until } = require('./renderer.cjs')
const { publicTree } = require('./public-source.cjs')
const { tree } = require('../packages/tree.cjs')
const { receipts } = require('../updates/receipts.cjs')
const { releaseInfo } = require('../updates/manifest.cjs')

// Use the two folder imports from the local shop check. The source
// inventory already saw a minimum lock on one and a reminder on the other.
async function verifyOwnedUpdates(desktop, { paint, changed }) {
  const { menu, storage, library, contents, updates } = desktop
  const { repositories, software } = menu
  assert.ok(desktop.smoke && !desktop.live && !menu.layer && !updates.reveal &&
    !repositories.reader && !software.repository && library.channels.adopt)
  const send = key => desktop.dispatch(key)
  const click = key => send('click-' + key)
  const accept = async () => {
    assert.equal(menu.layer.key, 'repositoryReview', menu.toast)
    await click(menu.layer.action)
    await repositories.finished
  }
  for (const game of [false, true]) {
    const id = game ? 'sample.planets' : 'sample.guide'
    const source = 'https://github.com/example/' + (game ? 'planets' : 'guide')
    const kind = game ? 'game' : 'controller'
    const name = game ? 'cartridge.xml' : 'Controller.xml'
    const folder = game ? path.join(storage.cartridgeFolder(), id) : path.join(storage.controllerFolder(), 'Guide Pad')
    const old = fs.readFileSync(path.join(folder, name))
    const approved = tree(folder, { strict: true }).digest
    const xml = Buffer.from(game ?
      '<cartridge schema="1" id="sample.planets"><title>Planet Chart</title><runtime type="web"/>' +
      '<version>2.5</version><updatePolicy>version</updatePolicy></cartridge>' :
      '<controller schema="1" id="sample.guide" name="Guide Pad Plus" version="2.3" driver="gamecontroller" ' +
      'layout="standard"><match vendor="Guide Field Pad"/><axes leftY="leftY"/></controller>')
    const info = releaseInfo(kind, xml)
    const revision = { source, branch: 'main', commit: (game ? 'e' : 'f').repeat(40), repository: '17', owner: '8' }
    const files = new Map([[name, xml], ['NOTICE', Buffer.from('Keep the credit line.')]])
    if (game) files.set('index.html', Buffer.from('<!doctype html><title>Chart</title><body>' +
      '<script>document.body.textContent=TeleOS.id</script>'))
    const index = publicTree(files)
    const requests = [], transfers = []
    software.repository = spec => {
      assert.deepEqual([spec.source, spec.kind], [source, kind])
      return { select: () => revision, inspect: () => ({ ...revision, ...info }) }
    }
    repositories.reader = (spec, signal) => {
      assert.deepEqual(spec, { source, kind, current: { source, kind, policy: undefined } })
      requests.push(spec.source)
      return { revision, head: revision, index: () => index,
        file(key, limit) { return index.verify(key, files.get(key), limit) },
        gameFile(key) { transfers.push(key); return files.get(key) },
        recheck() { signal.throwIfAborted(); return revision } }
    }

    await send('settings')
    await click('updates')
    const at = software.items.findIndex(item => item.id === id)
    const before = software.items[at]
    assert.ok(at >= 0 && software.scan.owned(before))
    assert.equal(software.detail(before).muted, game)
    await click('updItem-' + at)
    await click('updCheck')
    await click(menu.layer.action)
    await changed(function pending() { return !software.busy })
    assert.equal(software.detail(menu.layer.item).pending?.version, info.version)
    if (game) assert.match(menu.view().panel.text, /plays offline/)
    await click('updInstall')
    assert.deepEqual(requests, [])
    await accept()
    assert.equal(menu.layer.checked, false, menu.toast)
    assert.equal(menu.layer.focus, 'back')
    if (game) assert.ok(menu.layer.model.fields.some(row => row.title === 'Access' &&
      row.source === 'Asks at launch (HTTPS) → Offline'))
    assert.ok(!JSON.stringify(menu.view()).includes(folder))
    await until(contents, function retained() {
      return document.body.textContent.includes('keep the original folder for recovery') &&
        document.activeElement?.dataset.id === 'back'
    })
    assert.ok(menu.layer.model.text.includes(game ? 'MyCartridges' : 'MyControllers'))
    await paint(contents, game ? 'ownedGame' : 'ownedMapping')
    assert.deepEqual(transfers, [])
    await click(menu.layer.toggle)
    await accept()
    assert.equal(menu.layer.key, 'updateItem', menu.toast)
    const replacement = menu.layer.item
    assert.equal(replacement.version, info.version)
    assert.equal(replacement.source, source)
    assert.equal(replacement.previous, before.version)
    const detail = software.detail(replacement)
    assert.equal(detail.pending, null)
    assert.equal(detail.muted, game)
    assert.equal(detail.automatic, false)
    assert.equal(detail.origin, null)
    assert.deepEqual(requests, [source, source])
    assert.deepEqual(transfers, game ? ['NOTICE', 'index.html'] : [])
    assert.equal(receipts(storage).get(id).source, source)
    assert.equal(library.channels.read(folder), 'repository')
    assert.deepEqual(fs.readFileSync(path.join(folder, name)), xml)
    let shown
    updates.reveal = value => { shown = value }
    await click('updPrevious')
    assert.equal(library.channels.read(shown), 'direct')
    assert.equal(tree(shown, { strict: true }).digest, approved)
    assert.deepEqual(fs.readFileSync(path.join(shown, name)), old)
    if (game) {
      assert.equal(library.open(id).metadata.version, '2.5')
      assert.equal(fs.readFileSync(path.join(shown, 'NOTICE'), 'utf8'), 'Keep the credit line. Edited')
      assert.equal(fs.readFileSync(path.join(folder, 'NOTICE'), 'utf8'), 'Keep the credit line.')
    } else {
      assert.deepEqual(fs.readdirSync(folder), [name])
      assert.equal(menu.home.profiles.find(p => p.id === id).name, 'Guide Pad Plus')
    }
    updates.reveal = software.repository = repositories.reader = null
    await send('home')
    menu.shelf()
  }
}

module.exports = { verifyOwnedUpdates }
