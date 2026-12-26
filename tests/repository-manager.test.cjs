'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const { repository, source, next } = require('./repository.cjs')
const { exported } = require('./activate.cjs')
const { receipts } = require('../src/updates/receipts.cjs')
const { releaseInfo } = require('../src/updates/manifest.cjs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { enabled } = require('../src/console/commands.cjs')
const { RepositoryManager } = require('../src/console/repository-manager.cjs')
const { UpdateManager } = require('../src/console/update-manager.cjs')
const { ProfileManager } = require('../src/console/profile-manager.cjs')
const { GitHubAccess, signedReader } = require('../src/host/github-cli.cjs')

async function fixture(t, controller = false, options = {}, login) {
  const h = await exported(t, controller)
  const { home, library, storage } = h
  home.shops = []
  const menu = new ConsoleMenu(home, storage, 'linux-arm64')
  const host = { menu, storage, library, active: true, ready: true, photos: { writes: new Set() },
    capture: { pending: new Set() }, gallery: {}, gamesManager: {},
    window: { isDestroyed: () => false, isFullScreen: () => false, isMinimized: () => false },
    present() {
      host.updates.sync()
      menu.repositories.sync()
    },
    toast(message) { menu.toast = message }
  }
  host.profiles = new ProfileManager(host)
  host.updates = new UpdateManager(host, undefined, undefined, undefined, login && { access: login, confirm: assert.fail })
  const api = repository({ controller, ...options })
  const readers = []
  const reader = (spec, signal, send) => {
    readers.push({ send, signed: signedReader(send, spec.source) })
    return api.settings.reader(spec, signal)
  }
  const manager = menu.repositories = new RepositoryManager(host, reader, undefined, login)
  t.after(() => manager.close())
  function send(key, pad = false) {
    const action = menu.action(key, pad)
    if (action?.type === 'repository') manager.action(action.key)
    if (action?.type === 'update') host.updates.action(action.key)
    host.present()
  }
  function open() {
    if (controller) {
      send('settings')
      send('click-category-controllers')
      send('click-importProfile')
      send('click-githubProfile')
    } else {
      send('add')
      send('click-manual')
      send('click-githubGame')
    }
  }
  const submit = () => manager.submit(menu.layer.editor, source)
  const accept = async () => {
    send('click-' + menu.layer.action)
    await manager.finished
  }
  const trust = () => send('click-' + menu.layer.toggle)
  open()
  return { h, host, menu, api, manager, send, submit, accept, trust, open, readers }
}

for (const controller of [false, true]) {
  const kind = controller ? 'controller' : 'game'
  test('UPD-04 review a new ' + kind + ' address offline, bind the selection and require fresh consent', async t => {
    const { h, menu, host, api, manager, send, submit, accept, trust } = await fixture(t, controller)
    assert.equal(menu.layer.key, 'repository')
    assert.ok(enabled(host, 'edit') && !enabled(host, 'capture') && !enabled(host, 'add'))
    const id = menu.layer.editor
    manager.submit(id, 'invalid')
    assert.ok(menu.layer.invalid)
    assert.notEqual(menu.layer.editor, id)
    manager.submit(id, source)
    assert.equal(menu.layer.key, 'repository')
    submit()
    const key = menu.layer.action
    assert.equal(menu.layer.key, 'repositoryReview')
    assert.equal(menu.layer.focus, 'back')
    assert.ok(!enabled(host, 'edit'))
    manager.submit(id, source + 'x')
    assert.equal(api.requests.length, 0)
    await accept()
    assert.equal(api.requests.length, 1)
    assert.equal(api.transfers.length, 0)
    assert.equal(menu.layer.focus, 'back')
    assert.ok(menu.layer.model.fields.some(row => row.source === source))
    assert.ok(menu.layer.model.fields.some(row => row.source === api.revision.commit))
    assert.ok(!JSON.stringify(menu.view()).includes(h.base))
    const stale = menu.layer.action
    send('click-' + key)
    send('click-' + stale)
    assert.ok(!manager.busy)
    trust()
    assert.ok(menu.layer.checked)
    send('click-' + stale)
    assert.equal(api.requests.length, 1)
    const action = menu.layer.action
    send('click-' + action)
    send('click-' + action)
    await manager.finished
    assert.equal(api.requests.length, 2)
    assert.equal(receipts(h.storage).size, 1)
    assert.equal(h.channels.read(h.target), 'repository')
    if (controller) {
      assert.equal(menu.layer.key, 'types')
      assert.equal(menu.home.profiles[0].name, 'Field Pad')
      assert.deepEqual(fs.readdirSync(h.target), ['Controller.xml'])
      send('back')
      assert.equal(menu.settingsPane, 'controllers')
      assert.equal(menu.layer.focus, 'importProfile')
    } else {
      assert.equal(menu.layer, undefined)
      assert.equal(menu.home.game.id, 'example.one')
      assert.equal(h.library.open('example.one').metadata.id, 'example.one')
    }
  })

  test('UPD-03 open the checked ' + kind + ' update from Settings and reveal its previous copy', async t => {
    const { h, menu, manager, host, api, send, submit, accept, trust } = await fixture(t, controller)
    submit()
    await accept()
    trust()
    await accept()
    send('home')
    const [item] = menu.software.items
    const installed = receipts(h.storage).get(item.id)
    const manifest = Buffer.from(api.bytes.toString().replace(controller ? '1.2' : '1.0', '2.0'))
    const update = repository({ installed, manifest })
    manager.reader = update.settings.reader
    menu.software.repository = () => ({
      select: () => update.revision,
      inspect: () => ({ ...update.revision, ...releaseInfo(kind, manifest) })
    })
    await menu.software.approve(menu.software.review())
    assert.equal(menu.software.detail(item).pending.commit, next)
    send('settings')
    send('click-category-updates')
    send('click-updates')
    send('click-updItem-0')
    assert.ok(menu.items.some(row => row.key === 'updInstall'))
    send('click-updInstall')
    assert.equal(menu.layer.key, 'repositoryReview')
    assert.equal(menu.layer.focus, 'back')
    await accept()
    assert.equal(menu.layer.checked, false)
    trust()
    await accept()
    assert.equal(menu.layer.key, 'updateItem')
    assert.equal(menu.layer.item.version, '2.0')
    assert.equal(menu.layer.item.previous, installed.version)
    let shown
    host.updates.reveal = path => { shown = path }
    send('click-updPrevious')
    assert.match(shown, /[.]teleos-recovery-/)
    assert.equal(menu.software.count, 0)
  })
}

test('UPD-04 discard the address, confirmation and selection on an interruption', async t => {
  for (const interrupt of [
    h => { h.menu.pad = true }, h => { h.active = false }, h => { h.menu.full = true },
    h => { h.sheetOpen = true }, h => { h.window.isFullScreen = () => true }, h => { h.transitioning = true },
    h => { h.live = {} }, h => { h.photos.writes.add(1) }, h => { h.capture.pending.add(1) },
    h => { h.menu.repositories.reader = () => {} }, h => { h.library.channels = {} }
  ]) {
    const { host, menu, api, submit, accept, trust, send, manager } = await fixture(t)
    submit()
    await accept()
    trust()
    const action = menu.layer.action
    interrupt(host)
    manager.sync()
    assert.equal(menu.layer.key, 'manual')
    send('click-' + action)
    assert.equal(api.requests.length, 1)
    assert.deepEqual(api.transfers, [])
  }
})

test('UPD-04 cancel pending metadata on controller takeover and discard the late reply', async t => {
  const { menu, h, api, manager, send, submit, open } = await fixture(t)
  send('home')
  let finish, signal
  manager.reader = async (spec, stop) => {
    signal = stop
    const result = await api.settings.reader(spec, stop)
    return new Promise(resolve => { finish = () => resolve(result) })
  }
  open()
  submit()
  send('click-' + menu.layer.action)
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(manager.busy)
  send('select', true)
  assert.equal(menu.layer.key, 'manual')
  assert.ok(signal.aborted)
  finish()
  await manager.finished
  assert.ok(!manager.busy)
  assert.equal(receipts(h.storage).size, 0)
  assert.equal(menu.layer.key, 'manual')
})

test('UPD-04 a displaced editor never resurfaces and accepts no subsequent submission', async t => {
  const { menu, manager, api, send } = await fixture(t)
  const id = menu.layer.editor
  menu.problem('Interrupted', 'Try again.')
  manager.sync()
  send('back')
  assert.equal(menu.layer.key, 'manual')
  manager.submit(id, source)
  assert.equal(menu.layer.key, 'manual')
  assert.deepEqual(api.requests, [])
})

test('UPD-04 confirm a personal copy from Settings and find the untouched author folder', async t => {
  const path = require('node:path')
  const { game } = require('./public-gallery.cjs')
  const { h, menu, host, api, send, accept, trust } = await fixture(t)
  send('home')
  const dir = path.join(h.base, 'Author')
  const xml = game('0.8', 'example.one', '<repository>' + source + '</repository>')
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'cartridge.xml'), xml)
  fs.writeFileSync(path.join(dir, 'index.html'), '<p>Local build</p>')
  h.library.local.approve(h.library.local.preview(dir), () => true)
  h.library.refresh()
  menu.shelf('example.one')
  host.present()
  const [item] = menu.software.items
  assert.ok(menu.software.scan.project(item))
  menu.software.repository = () => ({
    select: () => api.revision,
    inspect: () => ({ ...api.revision, ...releaseInfo('game', api.bytes) })
  })
  assert.ok(await menu.software.approve(menu.software.review(false, item)))
  send('settings')
  send('click-category-updates')
  send('click-updates')
  send('click-updItem-0')
  assert.ok(menu.items.some(row => row.key === 'updInstall' && !row.disabled))
  send('click-updInstall')
  assert.deepEqual(api.requests, [])
  assert.equal(menu.layer.focus, 'back')
  assert.equal(menu.layer.model.fields[0].source, source)
  await accept()
  assert.equal(menu.layer.key, 'repositoryReview', menu.toast)
  assert.equal(menu.layer.checked, false)
  assert.match(menu.layer.model.text, /original folder stays in place/)
  assert.ok(!JSON.stringify(menu.view()).includes(dir))
  await accept()
  assert.deepEqual(api.transfers, [])
  send('back')
  assert.equal(h.library.local.records()[0].folder, dir)
  send('click-updInstall')
  await accept()
  trust()
  await accept()
  assert.equal(menu.layer.key, 'updateItem', menu.toast)
  assert.equal(menu.layer.item.version, '1.0')
  assert.equal(menu.layer.item.source, source)
  assert.equal(menu.layer.focus, 'back')
  assert.ok(menu.layer.item.direct)
  assert.ok(menu.items.some(row => row.key === 'updOriginal'))
  assert.deepEqual(h.library.local.records(), [])
  assert.ok(!menu.software.count)
  const shown = []
  host.updates.reveal = value => shown.push(value)
  send('click-updOriginal', true)
  assert.deepEqual(shown, [])
  send('click-updOriginal')
  assert.deepEqual(shown, [dir])
  assert.deepEqual(fs.readFileSync(path.join(dir, 'cartridge.xml')), xml)
  fs.writeFileSync(path.join(dir, 'cartridge.xml'), 'changed')
  send('click-updOriginal')
  assert.deepEqual(shown, [dir])
})

test('UPD-03 update a shared mapping only with a fresh desktop review of the original folder', async t => {
  const path = require('node:path')
  const { h, menu, host, api, send, accept, trust } = await fixture(t, true)
  send('home')
  const folder = path.join(h.storage.controllerFolder(), 'Earlier name')
  const file = path.join(folder, 'Controller.xml')
  const bytes = Buffer.from(api.bytes.toString().replace('1.2', '1.0').replace('example/elsewhere', 'example/one'))
  fs.mkdirSync(folder)
  fs.writeFileSync(file, bytes)
  host.profiles.refresh()
  host.present()
  const [item] = menu.software.items
  assert.ok(menu.software.scan.owned(item))
  menu.software.repository = () => ({
    select: () => api.revision,
    inspect: () => ({ ...api.revision, ...releaseInfo('controller', api.bytes) })
  })
  assert.ok(await menu.software.approve(menu.software.review(false, item)))
  send('settings')
  send('click-category-updates')
  send('click-updates')
  send('click-updItem-0')
  send('click-updInstall')
  assert.equal(menu.layer.focus, 'back')
  await accept()
  assert.equal(menu.layer.checked, false)
  assert.match(menu.layer.model.text, /MyControllers/)
  assert.match(menu.layer.model.text, /original folder for recovery/)
  trust()
  const extra = path.join(folder, '.work')
  fs.writeFileSync(extra, 'draft')
  await accept()
  assert.equal(menu.layer.key, 'problem')
  assert.deepEqual(fs.readFileSync(file), bytes)
  assert.equal(fs.readFileSync(extra, 'utf8'), 'draft')
  assert.equal(h.channels.read(folder), 'direct')
  assert.equal(receipts(h.storage).size, 0)
  fs.unlinkSync(extra)
  send('back')
  send('click-updInstall')
  await accept()
  assert.equal(menu.layer.checked, false)
  trust()
  await accept()
  assert.equal(menu.layer.key, 'updateItem')
  assert.equal(menu.layer.focus, 'back')
  assert.equal(menu.layer.item.id, item.id)
  assert.equal(menu.layer.item.version, '1.2')
  assert.equal(menu.layer.item.previous, '1.0')
  assert.equal(menu.layer.item.source, source)
  assert.equal(menu.software.detail(menu.layer.item).pending, null)
  assert.ok(menu.profilesChanged)
  assert.deepEqual(fs.readFileSync(file), api.bytes)
  const record = receipts(h.storage).get(item.id)
  assert.equal(record.folder, 'Earlier name')
  assert.equal(h.channels.read(folder), 'repository')
  let shown
  host.updates.reveal = value => { shown = value }
  send('click-updPrevious')
  assert.deepEqual(fs.readFileSync(path.join(shown, 'Controller.xml')), bytes)
  assert.equal(h.channels.read(shown), 'direct')
})

test('UPD-10 direct imports check the signed source and authorize a separate transfer with no credential in state', async t => {
  for (const controller of [false, true]) {
    const calls = []
    const login = new GitHubAccess(() => {
      calls.push(Buffer.from('mock-access\n'))
      return calls.at(-1)
    }, assert.fail)
    await login.enable(new AbortController().signal)
    const { h, menu, api, submit, accept, trust, readers } = await fixture(t, controller, {}, login)
    submit()
    assert.match(menu.layer.model.text, /GitHub CLI login/)
    assert.equal(menu.layer.focus, 'back')
    assert.equal(calls.length, 1)
    await accept()
    assert.equal(calls.length, 2)
    assert.equal(api.transfers.length, 0)
    assert.ok(menu.layer.model.fields.some(row => row.title === 'GitHub CLI'))
    assert.equal(menu.layer.checked, false)
    assert.equal(menu.layer.focus, 'back')
    await accept()
    assert.equal(calls.length, 2)
    trust()
    await accept()
    assert.equal(calls.length, 3)
    assert.ok(calls.every(bytes => bytes.every(c => !c)))
    assert.equal(receipts(h.storage).size, 1)
    assert.doesNotMatch(JSON.stringify([h.storage.values, menu.view()]), /mock-access|Authorization/)
    assert.equal(readers.length, 2)
    assert.notEqual(readers[0].send, readers[1].send)
    for (const record of readers) {
      assert.ok(record.signed)
      assert.throws(() => signedReader(record.send, source))
    }
    login.disable()
  }
})

test('UPD-10 changing login or losing it before download invalidates the entire direct review', async t => {
  for (const change of ['revoke', 'switch', 'failed lookup', 'added access']) {
    let available = true
    const login = new GitHubAccess(() => Buffer.from(available ? 'mock-access' : ''), assert.fail)
    const signal = new AbortController().signal
    if (change !== 'added access') await login.enable(signal)
    const { h, manager, menu, api, submit, accept, trust, send } = await fixture(t, false, {}, login)
    submit()
    await accept()
    trust()
    const key = 'click-' + menu.layer.action
    if (change === 'revoke') login.disable()
    else if (change === 'failed lookup') available = false
    else await login.enable(signal)
    manager.sync()
    send(key)
    await manager.finished
    assert.equal(api.requests.length, 1, change)
    assert.equal(api.transfers.length, 0)
    assert.equal(receipts(h.storage).size, 0)
    assert.equal(menu.layer.key, change === 'failed lookup' ? 'problem' : 'manual')
    assert.doesNotMatch(JSON.stringify(menu.view()), /mock-access|Authorization/)
    login.disable()
  }
})

test('UPD-10 withdrawing a signed review while the credential store responds prevents the first read', async t => {
  const pending = Promise.withResolvers()
  let waiting = false
  const login = new GitHubAccess(() => waiting ? pending.promise : Buffer.from('mock'), assert.fail)
  await login.enable(new AbortController().signal)
  waiting = true
  const { manager, menu, api, submit, send } = await fixture(t, false, {}, login)
  submit()
  send('click-' + menu.layer.action)
  assert.ok(manager.busy)
  send('back')
  const bytes = Buffer.from('late-login')
  pending.resolve(bytes)
  await manager.finished
  assert.ok(bytes.every(c => !c))
  assert.equal(api.requests.length, 0)
  assert.equal(menu.layer.key, 'manual')
})

test('UPD-03 private direct imports show visibility before install and require a fresh login for updates', async t => {
  for (const controller of [false, true]) {
    const login = new GitHubAccess(() => Buffer.from('example-account'), assert.fail)
    await login.enable(new AbortController().signal)
    const revision = { privateSource: true }
    const { h, menu, manager, host, send, api, submit, accept, trust } =
      await fixture(t, controller, { revision }, login)
    assert.match(menu.view().panel.text, /public or private/)
    assert.equal(menu.view().panel.addressLabel, 'GitHub repository')
    submit()
    await accept()
    assert.equal(api.requests[0].authenticated, true)
    assert.equal(menu.layer.checked, false)
    assert.ok(menu.layer.model.fields.some(f => f.title === 'Private GitHub repository' && f.source === source))
    assert.match(menu.layer.model.text, /Keep the downloaded files/)
    trust()
    await accept()
    send('home')
    const [item] = menu.software.items
    assert.equal(item.privateSource, true)
    const installed = receipts(h.storage).get(item.id)
    const kind = controller ? 'controller' : 'game'
    const manifest = Buffer.from(api.bytes.toString().replace(controller ? '1.2' : '1.0', '2.0'))
    const update = repository({ installed, manifest, revision })
    manager.reader = update.settings.reader
    menu.software.repository = () => ({
      select: () => update.revision,
      inspect: () => ({ ...update.revision, ...releaseInfo(kind, manifest) })
    })
    assert.ok(await menu.software.approve(menu.software.review()))
    assert.equal(menu.software.detail(item).pending.commit, next)
    login.disable()
    send('settings')
    send('click-category-updates')
    send('click-updates')
    assert.equal(menu.view().panel.rows.find(r => r.key === 'updItem-0').value, 'Login required')
    send('click-updItem-0')
    assert.match(menu.view().panel.detail, /Private GitHub/)
    assert.match(menu.view().panel.text, /GitHub CLI access/)
    assert.ok(!menu.items.some(r => r.key === 'updInstall' || r.key === 'updCheck'))
    manager.update(item)
    assert.equal(menu.layer.key, 'problem')
    send('back')
    assert.equal(update.requests.length, 0)
    await login.enable(new AbortController().signal)
    host.present()
    send('click-updInstall')
    assert.ok(menu.layer.model.fields.some(f => f.title === 'Private GitHub repository'))
    await accept()
    trust()
    await accept()
    assert.equal(menu.layer.key, 'updateItem')
    assert.equal(menu.layer.item.version, '2.0')
    assert.equal(menu.layer.item.privateSource, true)
    assert.equal(update.requests.length, 2)
    assert.ok(update.requests.every(call => call.authenticated && call.current.privateSource))
    assert.equal(receipts(h.storage).get(item.id).privateSource, true)
    assert.doesNotMatch(JSON.stringify(h.storage.values), /example-account|Authorization/)
    login.disable()
  }
})
