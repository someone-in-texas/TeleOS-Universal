'use strict'
const { app } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { encode } = require('../photos/pixels.cjs')
const { read, until } = require('./renderer.cjs')
const { LocalShops } = require('../runtime/local-shops.cjs')

function project(folder) {
  const manifest = path.join(folder, 'TeleOS-Shop.xml')
  const game = path.join(folder, 'Planets')
  fs.mkdirSync(game)
  fs.writeFileSync(path.join(game, 'cartridge.xml'),
    '<cartridge schema="1" id="sample.planets"><title>Planet Chart</title>' +
    '<developer>Lantern Press</developer><version>1</version><runtime type="web"/></cartridge>')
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
    '<version>' + version + '</version><theme><logo>Cover.png</logo><music>Theme.wav</music></theme>' +
    '<collection name="Field guides"><cartridge><folder>Planets</folder></cartridge></collection></shop>')
  write(1)
  return { manifest, write }
}

async function verifyManagement(desktop, paint) {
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
  assert.equal(await read(contents, async function audio(url) {
    const track = new Audio(url)
    try {
      track.muted = true
      await track.play()
      return track.duration
    } finally { track.pause() }
  }, menu.shop.art.music), 1)
  desktop.toast('')
  desktop.present()
  await paint(contents, 'localShop')
  await press('select')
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
  await press('home')
  return { localShop: true, shopReopen: true, shopRemoval: true }
}

module.exports = { verifyManagement }
