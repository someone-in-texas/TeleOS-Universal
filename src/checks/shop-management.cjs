'use strict'
const { app } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { encode } = require('../photos/pixels.cjs')
const { read, until } = require('./renderer.cjs')
const { LocalShops } = require('../runtime/local-shops.cjs')

const gates = ['purchase', 'age-check', 'account']
const address = gate => 'https://developer.example.org/' + gate
const gated = gates.map(gate => '<cartridge id="sample.' + gate + '">' +
  '<repository>https://github.com/example/' + gate + '</repository><label>Field Pass</label>' +
  '<description>Contact the developer for access.</description>' +
  '<access type="' + gate + '" url="' + address(gate) + '"/></cartridge>').join('')

function project(folder) {
  const manifest = path.join(folder, 'TeleOS-Shop.xml')
  const game = path.join(folder, 'Planets')
  const mapping = path.join(folder, 'Guide')
  fs.mkdirSync(mapping)
  fs.writeFileSync(path.join(mapping, 'Controller.xml'),
    '<controller schema="1" id="sample.guide" name="Guide Pad" version="2.1" driver="gamecontroller" ' +
    'layout="standard"><match vendor="Guide Field Pad"/><axes leftY="-leftY"/>' +
    '<repository>https://github.com/example/guide</repository></controller>')
  fs.writeFileSync(path.join(mapping, 'README'), 'Original companion')
  fs.mkdirSync(game)
  fs.writeFileSync(path.join(game, 'NOTICE'), 'Keep the credit line.')
  fs.writeFileSync(path.join(game, 'cartridge.xml'),
    '<cartridge schema="1" id="sample.planets"><title>Planet Chart</title>' +
    '<developer>Lantern Press</developer><version>1</version><runtime type="web" network="https"/>' +
    '<repository>https://github.com/example/planets</repository></cartridge>')
  fs.writeFileSync(path.join(game, 'index.html'),
    '<!doctype html><title>Chart</title><body><script>document.body.textContent=TeleOS.id</script>')
  const rgba = Buffer.alloc(32 * 32 * 4)
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const planet = Math.hypot(x - 16, y - 16) < 10
    rgba.writeUInt32BE(planet ? 0xffb456ff : 0x13425aff, 4 * (y * 32 + x))
  }
  fs.writeFileSync(path.join(folder, 'Cover.png'), encode({ width: 32, height: 32, rgba }))
  // One second of silent 8 kHz mono PCM.
  const wave = Buffer.alloc(16044)
  wave.write('52494646a43e000057415645666d74201000000001000100401f0000803e00000200100064617461803e0000', 'hex')
  fs.writeFileSync(path.join(folder, 'Theme.wav'), wave)
  const write = version => fs.writeFileSync(manifest, '<shop format="1"><id>sample.lantern</id>' +
    '<name>Lantern Press</name><publisher>Lantern Studio</publisher><description>Offline field guides</description>' +
    '<version>' + version + '</version><theme><logo>Cover.png</logo><music>Theme.wav</music>' +
    '<textColor>#000000</textColor><accentColor>#000000</accentColor></theme>' +
    '<collection name="Field guides"><cartridge><folder>Planets</folder></cartridge>' +
    '<controller><folder>Guide</folder></controller>' + gated + '</collection></shop>')
  write(1)
  return { manifest, write }
}

async function install(desktop, folder, paint) {
  const { menu, contents, storage } = desktop
  const press = key => desktop.dispatch(key)
  const game = path.join(storage.cartridgeFolder(), 'sample.planets')
  const mapping = path.join(storage.controllerFolder(), 'Guide Pad')
  await press('select')
  await press('click-item-0')
  const before = press('click-reviewShop')
  await desktop.display(false, true)
  await before
  await desktop.display(false)
  assert.equal(menu.layer.key, 'listing')
  await press('click-reviewShop')
  assert.equal(menu.layer.key, 'shopReview')
  assert.match(menu.view().panel.text, /ask for Internet access/)
  assert.ok(!JSON.stringify(menu.view()).includes(folder))
  await until(contents, function reviewCopy() {
    return document.querySelector('#panelTitle')?.textContent === 'Install Planet Chart?' &&
      document.activeElement.dataset.id === 'back'
  })
  await paint(contents, 'copy')
  const notice = path.join(folder, 'Planets/NOTICE')
  fs.appendFileSync(notice, ' Edited')
  await press('click-' + menu.layer.review.key)
  assert.equal(menu.layer.key, 'problem')
  assert.ok(!fs.existsSync(game))
  await press('back')
  await press('click-reviewShop')
  await press('down')
  await press('select')
  assert.equal(menu.layer.focus, 'play')
  assert.deepEqual(fs.readFileSync(path.join(game, 'NOTICE')), fs.readFileSync(notice))
  assert.equal(desktop.library.copies.records().get('sample.planets').shop, menu.shop.key)
  await press('back')
  await press('click-item-1')
  await press('click-reviewShop')
  assert.equal(menu.layer.review.id, 'sample.guide')
  await press('click-' + menu.layer.review.key)
  assert.equal(menu.layer.focus, 'shopAbout')
  assert.deepEqual(fs.readdirSync(mapping), ['Controller.xml'])
  assert.deepEqual(fs.readFileSync(path.join(folder, 'Guide/Controller.xml')),
    fs.readFileSync(path.join(mapping, 'Controller.xml')))
  assert.ok(menu.home.profiles.some(item => item.id === 'sample.guide'))
  await press('back')
  await press('back')
}

async function verifySites(desktop, paint) {
  const { menu, management, contents } = desktop
  const { confirm } = management
  const press = key => desktop.dispatch(key)
  const dialogs = [], calls = []
  assert.ok(desktop.smoke && !management.external)
  management.external = { open: async url => calls.push(['open', url]), copy: url => calls.push(['copy', url]) }
  let response = 0
  management.confirm = options => desktop.withSheet(async () => {
    dialogs.push(options)
    return { response }
  })
  try {
    for (const [index, gate] of gates.entries()) {
      await press('click-item-' + (index + 2))
      await until(contents, function visit() {
        return document.activeElement.dataset.id === 'site' && !document.querySelector('[data-id="reviewShop"]')
      })
      assert.deepEqual(await read(contents, function destination() {
        const page = document.querySelector('.developerAddress')
        return [page.textContent, page.dir, page.scrollWidth <= page.clientWidth, !!page.closest('a')]
      }), [address(gate), 'ltr', true, false])
      if (!index) await paint(contents, 'developer')
      await press('click-shopAbout')
      assert.ok(menu.layer.pages.flat().join(' ').includes(address(gate)))
      await press('back')
      await desktop.dispatch('click-site', true)
      assert.equal(dialogs.length, 0)
      response = index
      await press('click-site')
      const sheet = dialogs.pop()
      assert.equal(sheet.defaultId, 0)
      assert.equal(sheet.cancelId, 0)
      assert.ok(sheet.detail.includes(address(gate)) && !sheet.detail.includes('github.com'))
      assert.equal(menu.layer.key, 'listing')
      assert.equal(menu.shops.trust.trusted(menu.shop), false)
      await press('back')
    }
    assert.deepEqual(calls, [['copy', address('age-check')], ['open', address('account')]])
    await press('hover-item-0')
  } finally {
    management.confirm = confirm
    management.external = null
  }
}

async function shopFocus(contents, keys) {
  await until(contents, function firstCard() { return document.activeElement.dataset.id === 'item-0' })
  keys(contents, 'Right')
  await until(contents, function secondCard() { return document.activeElement.dataset.id === 'item-1' })
  assert.ok(await read(contents, function accessibleShop() {
    const card = document.activeElement
    const shop = card.closest('.browsePage.customArt')
    const cover = getComputedStyle(card.querySelector('.shopCover'))
    const label = card.querySelector('.shopCaption b')
    const bright = color => {
      const values = color.match(/\d+/g)?.map(Number)
      return values?.length === 3 && values.every(c => c >= 210)
    }
    return shop && card.getAttribute('aria-label')?.includes(label.textContent) &&
      document.body.classList.contains('reduced') && !shop.getAnimations({ subtree: true }).some(a => a.playState === 'running') &&
      parseFloat(cover.outlineWidth) >= 2 && bright(cover.outlineColor) && bright(getComputedStyle(label).color) &&
      bright(getComputedStyle(shop).color)
  }))
  keys(contents, 'Left')
  await until(contents, function backToFirst() { return document.activeElement.dataset.id === 'item-0' })
}

async function verifyManagement(desktop, paint, keys, stage) {
  const { management, menu, contents, storage } = desktop
  const temp = app.getPath('temp')
  assert.ok(desktop.smoke && !management.choose && !management.confirm && !desktop.live && !menu.layer)
  assert.equal(path.dirname(path.dirname(storage.cartridgeFolder())), temp)
  const before = [...menu.home.shops]
  const original = new Set(menu.home.media.keys())
  const folder = fs.mkdtempSync(path.join(temp, 'shop-author-'))
  const { manifest, write } = project(folder)
  const press = key => desktop.dispatch(key)
  let step = 'cancel'
  management.choose = () => desktop.withSheet(async () => ({ canceled: false, filePaths: [manifest] }))
  management.confirm = dialog => desktop.withSheet(async () => {
    assert.equal(dialog.defaultId, 0)
    assert.ok(dialog.detail.includes(folder))
    if (step === 'display') {
      await desktop.display(false, true)
      await desktop.display(false)
    }
    if (step === 'edited') write(2)
    return { response: step === 'cancel' ? 0 : 1 }
  })
  stage('shopImport')
  await press('shop')
  await press('click-shops')
  assert.equal(menu.layer.key, 'shops')
  for (step of ['cancel', 'display', 'edited']) {
    await press('click-addLocalShop')
    assert.deepEqual(menu.home.shops, before)
    assert.equal(storage.shops().current(), null)
  }
  assert.equal(menu.layer.key, 'problem')
  await press('back')
  step = 'approve'
  await press('click-addLocalShop')
  assert.equal(menu.layer.key, 'shop')
  assert.equal(menu.shop.name, 'Lantern Press')
  assert.equal(menu.shop.version, '2')
  assert.equal(menu.shops.trust.trusted(menu.shop), false)
  assert.equal(JSON.stringify(menu.view()).includes(folder), false)
  await desktop.dispatch('refresh', false, true)
  assert.equal(menu.toast, 'Local catalog checked')
  await until(contents, function localTile() {
    return document.querySelector('.storeCard.current')?.textContent.includes('Local project')
  })
  stage('shopAudio')
  assert.equal(await read(contents, async function audio(url) {
    const track = new Audio(url)
    try {
      track.muted = true
      await track.play()
      return track.duration
    } finally { track.pause() }
  }, menu.shop.art.music), 1)
  stage('shopNavigation')
  desktop.toast('')
  desktop.present()
  await paint(contents, 'localShop')
  await press('select')
  await press('close')
  assert.equal(menu.layer.focus, 'refreshLocalShop')
  assert.equal(menu.layer.source, menu.shop.key)
  assert.ok(!menu.items.some(row => row.key === 'removeLocalShop'))
  await press('back')
  assert.equal(menu.layer.key, 'browseShop')
  assert.equal(menu.shops.trust.trusted(menu.shop), false)
  await shopFocus(contents, keys)
  stage('shopLinks')
  await verifySites(desktop, paint)
  stage('shopRefresh')
  await press('details')
  const id = menu.shop.key
  assert.ok(menu.shops.matches.some(item => item.shop?.key === id))
  await press('back')
  await press('click-shops')
  await press('click-manageLocal-0')
  await until(contents, function localSettings() { return !!document.querySelector('[data-id="refreshLocalShop"]') })
  await paint(contents, 'manageShop')
  write(3)
  await desktop.dispatch('refresh', false, true)
  assert.equal(menu.toast, 'Check the project in Manage Shops.')
  assert.equal(menu.shop.version, '2')
  const restored = { media: new Map(), shops: [] }
  const worker = new LocalShops(restored, storage)
  await worker.open()
  assert.ok(restored.shops[0].saved && restored.shops[0].version === '2')
  worker.close()
  await press('click-refreshLocalShop')
  assert.equal(menu.shop.version, '3')
  stage('shopInstall')
  await install(desktop, folder, paint)
  await press('click-shops')
  await press('click-manageLocal-0')
  await press('click-removeLocalShop')
  assert.equal(menu.layer.key, 'shop')
  assert.deepEqual(menu.home.shops, before)
  assert.deepEqual(new Set(menu.home.media.keys()), original)
  assert.ok(menu.shops.matches.some(item => item.item.shopKey === id && !item.listing))
  assert.ok(fs.existsSync(manifest))
  management.choose = null
  management.confirm = null
  stage('shopOffline')
  await press('home')
  fs.renameSync(folder, folder + '-offline')
  desktop.library.refresh()
  menu.shelf('sample.planets')
  await press('select')
  assert.equal(menu.layer.key, 'gameAccess')
  await press('click-' + menu.layer.offline)
  assert.equal(menu.phase, 'playing')
  assert.equal(await read(desktop.live.game.contents, function independent() {
    return document.body.textContent
  }), 'sample.planets')
  stage('shopStop')
  await desktop.stop()
  return { localShop: true, shopReopen: true, shopRemoval: true, independentCopy: true, localMapping: true,
    shopFocus: true, developerLinks: gates.length }
}

module.exports = { verifyManagement }
