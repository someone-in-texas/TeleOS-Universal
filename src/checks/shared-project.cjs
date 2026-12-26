'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { app } = require('electron')
const { read, until } = require('./renderer.cjs')
const { publicTree } = require('./public-source.cjs')
const { releaseInfo } = require('../updates/manifest.cjs')
const { receipts } = require('../updates/receipts.cjs')

const source = 'https://github.com/example/river'
const id = 'example.river'
const revision = { source, owner: '812', repository: '756', branch: 'main', commit: '7'.repeat(40) }
function manifest(version, address) {
  return Buffer.from('<cartridge schema="1" id="' + id + '"><title>River Trail</title><version>' + version +
    '</version><repository>' + address + '</repository><updatePolicy>version</updatePolicy>' +
    '<runtime type="web" network="' + (version === '1.0' ? 'offline' : 'https') + '"/></cartridge>')
}

async function verifySharedProject(desktop, { paint, changed }) {
  const { menu, storage, library, contents, updates, gamesManager } = desktop
  const { repositories, software } = menu
  assert.ok(desktop.smoke && !desktop.live && !menu.layer && !gamesManager.choose && !updates.reveal &&
    !repositories.reader && !software.repository && library.channels.mark)
  const temp = app.getPath('temp')
  assert.equal(path.dirname(path.dirname(storage.cartridgeFolder())), temp)
  const folder = fs.mkdtempSync(path.join(temp, 'author-'))
  const local = manifest('1.0', source)
  const page = '<!doctype html><title>River Trail</title><p>First view</p>'
  const file = path.join(folder, 'cartridge.xml')
  fs.writeFileSync(file, local)
  fs.writeFileSync(path.join(folder, 'index.html'), page)
  fs.writeFileSync(path.join(folder, 'draft.notes'), 'Leave here')
  const send = key => desktop.dispatch(key)
  const click = key => send('click-' + key)
  gamesManager.choose = () => desktop.withSheet(async () => ({ canceled: false, filePaths: [file] }))
  await send('add')
  await click('manual')
  await click('chooseGame')
  assert.equal(menu.layer.key, 'localReview')
  await click(menu.layer.action)
  gamesManager.choose = null
  assert.equal(menu.home.game.id, id)
  await send('select')
  await until(desktop.live.game.contents, function earlier() {
    return TeleOS.id === 'example.river' && document.body.textContent.includes('First view')
  })
  await read(desktop.live.game.contents, function progress() { localStorage.setItem('turn', '12') })
  await desktop.stop()
  menu.shelf(id)

  const newer = manifest('1.1', source + '-other')
  const files = new Map([['cartridge.xml', newer], ['index.html',
    Buffer.from('<!doctype html><title>River Trail</title><p>Second view</p>')]])
  const tree = publicTree(files)
  const transfers = [], requests = []
  software.repository = ({ source: url, kind }) => {
    assert.ok(url === source && kind === 'game')
    return { select: () => revision, inspect: () => ({ ...revision, ...releaseInfo(kind, newer) }) }
  }
  repositories.reader = (spec, signal) => {
    assert.deepEqual(spec, { source, kind: 'game', current: { source, kind: 'game', policy: 'version' } })
    requests.push(spec.source)
    return { revision, head: revision, index: () => tree,
      file(name, limit) { return tree.verify(name, files.get(name), limit) },
      gameFile(name) { transfers.push(name); return files.get(name) },
      recheck() { signal.throwIfAborted(); return revision } }
  }
  const accept = async () => {
    assert.equal(menu.layer.key, 'repositoryReview', menu.toast)
    await click(menu.layer.action)
    await repositories.finished
  }
  await send('settings')
  await click('category-updates')
  await click('updates')
  const index = software.items.findIndex(item => item.id === id)
  assert.ok(index >= 0 && software.scan.project(software.items[index]))
  await click('updItem-' + index)
  await click('updCheck')
  await click(menu.layer.action)
  await changed(function pending() { return !software.busy })
  assert.equal(software.detail(menu.layer.item).pending?.version, '1.1')
  assert.match(menu.view().panel.text, /asks for Internet access/)
  await click('updInstall')
  assert.equal(menu.layer.focus, 'back')
  assert.deepEqual(requests, [])
  await accept()
  assert.equal(menu.layer.checked, false)
  assert.ok(menu.layer.model.fields.some(row => row.title === 'Access' && row.source === 'Offline → Asks at launch (HTTPS)'))
  assert.ok(!JSON.stringify(menu.view()).includes(folder))
  await until(contents, function personalCopy() {
    return document.body.textContent.includes('original folder stays in place') &&
      document.activeElement?.dataset.id === 'back'
  })
  await paint(contents, 'externalUpdate')
  assert.deepEqual(transfers, [])
  await click(menu.layer.toggle)
  await accept()
  assert.equal(menu.layer.key, 'updateItem', menu.toast)
  assert.equal(menu.layer.item.version, '1.1')
  assert.equal(menu.layer.item.source, source)
  assert.equal(software.detail(menu.layer.item).pending, null)
  assert.deepEqual(transfers, ['index.html'])
  assert.deepEqual(requests, [source, source])
  let shown
  updates.reveal = value => { shown = value }
  await click('updOriginal')
  assert.equal(shown, folder)
  updates.reveal = software.repository = repositories.reader = null
  const target = path.join(storage.cartridgeFolder(), id)
  assert.equal(library.channels.read(target), 'repository')
  assert.equal(library.channels.read(folder), 'direct')
  assert.equal(receipts(storage).get(id).source, source)
  assert.equal(receipts(storage).get(id).network, 'https')
  assert.deepEqual(fs.readFileSync(file), local)
  assert.equal(fs.readFileSync(path.join(folder, 'index.html'), 'utf8'), page)
  assert.equal(fs.readFileSync(path.join(folder, 'draft.notes'), 'utf8'), 'Leave here')
  assert.ok(!fs.existsSync(path.join(target, 'draft.notes')))
  await send('home')
  menu.shelf(id)
  await send('select')
  assert.equal(menu.layer.key, 'gameAccess')
  assert.ok(!desktop.live)
  await click(menu.layer.offline)
  await until(desktop.live.game.contents, function updated() {
    return TeleOS.id === 'example.river' && localStorage.getItem('turn') === '12' &&
      document.body.textContent.includes('Second view')
  })
  await desktop.stop()
  menu.shelf()
}

module.exports = { verifySharedProject }
