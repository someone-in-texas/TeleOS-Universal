'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { read, until } = require('./renderer.cjs')
const { publicTree } = require('./public-source.cjs')
const { receipts } = require('../updates/receipts.cjs')
const { releaseInfo } = require('../updates/manifest.cjs')

const sources = { game: 'https://github.com/example/pocket', controller: 'https://github.com/example/delta' }
const game = 'example.pocket'
const pad = 'example.delta'

function sample(kind, update) {
  const gameXML = '<cartridge schema="1" id="' + game + '"><title>Pocket Map</title><version>1.0</version>' +
    '<updatePolicy>commit</updatePolicy><repository>https://github.com/example/alternate</repository>' +
    '<runtime type="web"/></cartridge>'
  const profile = '<controller schema="1" id="' + pad + '" name="Delta Pad" version="1.0" ' +
    'driver="gamecontroller" layout="standard"><match vendor="Delta Example"/><buttons south="east" east="south"/></controller>'
  const mapping = kind === 'controller'
  const bytes = Buffer.from(mapping ? profile : gameXML)
  const files = new Map(mapping ? [['Controller.xml', bytes], ['companion.txt', Buffer.from('skip')]] :
    [['cartridge.xml', bytes], ['index.html', Buffer.from('<!doctype html><title>Map</title><p>Route ' +
      (update ? 'two' : 'one') + '</p>')], ['NOTICE', Buffer.from('Synthetic game')]])
  const index = publicTree(files)
  const revision = { source: sources[kind], owner: '11', repository: mapping ? '23' : '22',
    branch: 'main', commit: (mapping ? '7' : update ? '6' : '5').repeat(40) }
  const info = releaseInfo(kind, bytes)
  return { revision, info, files, index }
}

// Exercise the Home editor through its isolated preload. Never attach a
// network implementation or operate on an interactive library here.
async function verifyRepository(desktop, { paint, changed, pointer, keys }) {
  const { menu, contents, storage, library, updates } = desktop
  const { repositories: manager, software } = menu
  assert.ok(desktop.smoke && !desktop.live && !manager.reader && !software.repository)
  const send = key => desktop.dispatch(key)
  const click = key => send('click-' + key)
  const installed = () => receipts(storage)
  const requests = [], transfers = []
  let update = false, photographed = false
  menu.shelf()
  await send('add')
  await click('manual')
  if (!library.channels?.mark) {
    assert.equal(menu.view().panel.rows.find(row => row.key === 'githubGame').value, 'Needs channel helper')
    await click('githubGame')
    assert.equal(menu.layer.key, 'manual')
    await send('home')
    return { repositoryGame: false, repositoryController: false, repositoryUpdate: false,
      externalUpdate: false, ownedUpdates: false }
  }
  manager.reader = async ({ source, kind, current }, signal) => {
    requests.push({ source, kind, current })
    assert.equal(source, sources[kind])
    assert.equal(!!current, update)
    if (current) assert.equal(current.commit, sample(kind, false).revision.commit)
    const { revision, info, files, index } = sample(kind, update)
    return {
      revision, head: revision, discovered: current ? undefined : info,
      index: () => index,
      file(name, limit) { return index.verify(name, files.get(name), limit) },
      gameFile(name) { transfers.push(name); return files.get(name) },
      recheck() { signal.throwIfAborted(); return revision }
    }
  }

  async function field() {
    await until(contents, function editing() {
      const input = document.getElementById('repositoryURL')
      return input && input === document.activeElement && input.value === '' && !input.spellcheck
    })
    assert.equal(menu.layer.key, 'repository')
    assert.ok(!desktop.capture.permitted())
  }
  async function address(kind) {
    await field()
    await contents.insertText(sources[kind] + '.git')
    if (kind === 'game') {
      if (!photographed) await paint(contents, 'repositoryEntry')
      photographed = true
      keys(contents, 'Enter')
    } else {
      await pointer(contents, function reviewButton() {
        const b = document.querySelector('.reviewAddress').getBoundingClientRect()
        return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }
      })
    }
    await changed(function checkedAddress() { return menu.layer?.key === 'repositoryReview' })
    assert.equal(menu.layer.focus, 'back')
    assert.equal(menu.layer.model.fields[0].source, sources[kind])
    assert.ok(!desktop.capture.permitted())
    assert.ok(!JSON.stringify(menu.view()).includes(sources[kind] + '.git'))
  }
  async function review(kind) {
    const before = transfers.length
    const stale = menu.layer.action
    await click(stale)
    await manager.finished
    assert.equal(menu.layer.key, 'repositoryReview')
    assert.equal(menu.layer.focus, 'back')
    assert.equal(menu.layer.checked, false)
    await click(stale)
    await click(menu.layer.action)
    assert.ok(!manager.busy)
    assert.equal(transfers.length, before)
    await until(contents, function consent() {
      return document.activeElement?.dataset.id === 'back' &&
        document.querySelector('[role=checkbox]')?.getAttribute('aria-checked') === 'false' &&
        document.querySelector('[data-id^=repoAccept]')?.disabled
    })
    if (kind === 'game') await paint(contents, update ? 'repositoryUpdate' : 'repositoryReview')
    await pointer(contents, function checkBox() {
      const b = document.querySelector('[role=checkbox]').getBoundingClientRect()
      return { x: Math.floor(b.left + b.width / 2), y: Math.floor(b.top + b.height / 2) }
    })
    await changed(function accepted() { return menu.layer?.checked })
    const action = menu.layer.action
    await click(action)
    await click(action)
    await manager.finished
    assert.notEqual(menu.layer?.key, 'problem')
    assert.ok(!manager.busy)
  }

  await click('githubGame')
  await field()
  const stale = menu.layer.editor
  await contents.insertText(sources.game + '/tree/main')
  keys(contents, 'Enter')
  await until(contents, function refused() { return !!document.querySelector('[aria-invalid=true]') })
  manager.submit(stale, sources.game)
  assert.equal(menu.layer.key, 'repository')
  await desktop.dispatch('select', true)
  assert.equal(menu.layer.key, 'manual')
  await click('githubGame')
  await address('game')
  await desktop.display(true)
  await desktop.display(false)
  assert.equal(menu.layer.key, 'manual')
  await click('githubGame')
  await address('game')
  assert.equal(requests.length, 0)
  await review('game')
  assert.equal(requests.length, 2)
  assert.deepEqual(transfers, ['NOTICE', 'index.html'])
  assert.equal(menu.home.game.id, game)
  const initial = installed().get(game)
  assert.equal(initial.source, sources.game)
  await send('select')
  await until(desktop.live.game.contents, function playing() {
    return TeleOS.id === 'example.pocket' && document.body.textContent.includes('Route one')
  })
  await read(desktop.live.game.contents, function save() { localStorage.setItem('map', 'b7') })
  await send('home')
  await send('add')
  await click('manual')
  assert.equal(menu.view().panel.rows.find(row => row.key === 'githubGame').value, 'Close the game first')
  await desktop.stop()
  menu.shelf()
  await send('settings')
  await click('category-controllers')
  await click('importProfile')
  await click('githubProfile')
  await address('controller')
  await review('controller')
  assert.equal(menu.layer.key, 'types')
  assert.equal(requests.length, 4)
  assert.equal(installed().get(pad).source, sources.controller)
  assert.deepEqual(fs.readdirSync(path.join(storage.controllerFolder(), 'Delta Pad')), ['Controller.xml'])
  assert.equal(menu.home.inputProfiles.standard('Delta Example', '').id, pad)
  await send('home')

  update = true
  const { revision, info } = sample('game', true)
  software.repository = ({ source, kind }) => {
    assert.deepEqual([source, kind], [sources.game, 'game'])
    return { select: () => revision, inspect: () => ({ ...revision, ...info }) }
  }
  await send('settings')
  await click('category-updates')
  await click('updates')
  const index = software.items.findIndex(item => item.id === game)
  assert.ok(index >= 0)
  await click('updItem-' + index)
  await click('updCheck')
  await click(menu.layer.action)
  await changed(function observed() { return !software.busy })
  assert.equal(software.detail(menu.layer.item).pending?.commit, revision.commit)
  await click('updInstall')
  await review('game')
  assert.equal(menu.layer.key, 'updateItem')
  assert.equal(menu.layer.item.commit, revision.commit)
  assert.equal(software.detail(menu.layer.item).pending, null)
  assert.equal(installed().get(game).version, initial.version)
  let shown
  updates.reveal = value => { shown = value }
  await click('updPrevious')
  updates.reveal = null
  assert.match(fs.readFileSync(path.join(shown, 'index.html'), 'utf8'), /Route one/)
  assert.equal(requests.length, 6)
  assert.deepEqual(transfers, ['NOTICE', 'index.html', 'NOTICE', 'index.html'])
  software.repository = manager.reader = null
  menu.shelf(game)
  await send('select')
  await until(desktop.live.game.contents, function updated() {
    return TeleOS.id === 'example.pocket' && document.body.textContent.includes('Route two') &&
      localStorage.getItem('map') === 'b7' && !('consoleMenu' in window)
  })
  await desktop.stop()
  menu.shelf()
  await require('./shared-project.cjs').verifySharedProject(desktop, { paint, changed })
  await require('./owned-updates.cjs').verifyOwnedUpdates(desktop, { paint, changed })
  return { repositoryGame: true, repositoryController: true, repositoryUpdate: true,
    externalUpdate: true, ownedUpdates: true }
}

module.exports = { verifyRepository }
