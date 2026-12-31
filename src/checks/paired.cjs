'use strict'
const assert = require('node:assert/strict')
const { Wireless, waiting } = require('../console/wireless.cjs')
const { read, until } = require('./renderer.cjs')

async function verifyPaired(desktop, { paint, changed }) {
  const { menu, contents } = desktop
  const original = menu.wireless, mode = menu.controllerMode
  assert.ok(desktop.smoke && !desktop.live && !menu.layer && !original.available && !original.settings)
  const send = (key, pad) => desktop.dispatch(key, pad)
  const devices = [
    { key: 'private-a', paired: true, connected: true, name: 'Arcade Stick', classOfDevice: 0x2504 },
    { key: 'private-b', paired: true, connected: false, name: 'Cloud Pad', classOfDevice: 0x0508 },
    { key: 'private-c', paired: true, connected: false, name: 'Keyboard', classOfDevice: 0x0544 }
  ]
  let pending, searches = 0, changes = 0, settings = 0, lists = 0
  const adapter = {
    list() { lists++; return devices },
    search(signal) { searches++; pending = signal; return waiting(signal) },
    seat: key => key === devices[0].key ? 1 : undefined,
    settings() { settings++; return true },
    change({ key, connected }) {
      const pad = devices.find(item => item.key === key)
      assert.equal(pad.connected, connected)
      pad.connected = !connected
      changes++
      return true
    }
  }
  const wireless = new Wireless(desktop, adapter)
  menu.wireless = wireless
  menu.controllerMode = 'virtual'
  try {
    await send('controllers')
    assert.deepEqual(menu.rows.map(item => item.key),
      ['order', 'player-0', 'player-1', 'player-2', 'player-3', 'search', 'paired'])
    await send('click-bluetooth')
    assert.equal(settings, 0)
    await send('click-player-0')
    assert.equal(wireless.scanning, true)
    await until(contents, function finding() {
      return document.activeElement.dataset.id === 'search' &&
        document.activeElement.textContent.includes('Stop searching')
    })
    await paint(contents, 'search')
    await send('click-search')
    assert.ok(pending.aborted)
    await send('click-search')
    await desktop.display(false, true)
    assert.ok(pending.aborted)
    await desktop.display(true)
    for (const action of ['search', 'paired', 'bluetooth']) await send('click-' + action)
    assert.equal(searches, 2)
    assert.equal(menu.layer.key, 'controllers')
    assert.equal(settings, 0)
    await desktop.display(false)
    await send('click-search')
    await desktop.background()
    assert.ok(pending.aborted)
    desktop.active = true
    desktop.present()
    await send('click-paired')
    await changed(function loaded() { return !wireless.busy && wireless.rows().length === 2 })
    await until(contents, function paired() {
      const labels = [...document.querySelectorAll('[data-id^="pair-"] .name')].map(el => el.textContent)
      return labels.join(',') === 'Player 2 · Arcade Stick,Cloud Pad'
    })
    assert.equal(lists, 1)
    assert.equal(desktop.captureTarget(), undefined)
    assert.equal(desktop.capture.blocked, true)
    assert.equal(await send('capture'), undefined)
    assert.doesNotMatch(JSON.stringify(menu.view().panel), /private-|Keyboard/)
    const stale = wireless.rows()[0].key
    await send('hover-' + stale)
    await paint(contents, 'paired')
    assert.ok(desktop.menus.main.getMenuItemById('refresh').label.startsWith('Refresh Paired Controllers'))
    await desktop.dispatch('refresh', false, true)
    await changed(function refreshed() { return !wireless.busy && lists === 2 })
    await send('click-' + stale)
    assert.equal(changes, 0)
    assert.equal(lists, 2)
    await until(contents, function changedRow() {
      return document.querySelectorAll('[data-id^="pair-"]:enabled').length === 2
    })
    const current = wireless.rows()[1].key
    await read(contents, function connect(key) {
      const button = document.querySelector('[data-id="' + key + '"]')
      button.click()
      button.click()
    }, current)
    await changed(function connected() { return changes === 1 && !wireless.busy })
    assert.equal(wireless.rows()[1].value, 'Disconnect')
    assert.match(wireless.message, /link connected/)
    await send('click-' + wireless.rows()[0].key)
    await changed(function disconnected() { return changes === 2 && !wireless.busy })
    assert.equal(wireless.rows()[0].value, 'Connect')
    assert.match(wireless.message, /Disconnected/)
    await send('click-bluetooth')
    await changed(function opened() { return settings === 1 && !wireless.busy })
    const old = wireless.rows()[0].key
    await send('click-bluetooth', true)
    assert.equal(settings, 1)
    assert.deepEqual(wireless.rows(), [])
    await send('click-' + old)
    assert.equal(changes, 2)
    devices[0].name = 'Gamepad with a very long name '.repeat(5)
    await send('click-refreshPairs')
    await changed(function populated() { return !wireless.busy && wireless.rows().length === 2 })
    await until(contents, function longName() {
      const row = document.querySelector('[data-id^="pair-"]')
      const name = row?.querySelector('.name')
      const action = row?.querySelector('.value')
      return name?.textContent.includes('very long') && name.scrollWidth > name.clientWidth &&
        row.scrollWidth <= row.clientWidth && action.scrollWidth <= action.clientWidth
    })
    await desktop.withSheet(async () => {
      assert.deepEqual(wireless.rows(), [])
      await send('click-bluetooth')
    })
    assert.equal(settings, 1)
    // On an emulated CPU the first clean frame can take more than the
    // entire capture grace period. Check both edges of that interval
    // independently of rendering time, using the capture test clock.
    const { capture } = desktop
    const clock = capture.clock
    const start = clock()
    assert.equal(capture.blocked, true)
    try {
      capture.clock = () => start
      await send('back')
      assert.equal(menu.layer.focus, 'order')
      assert.equal(capture.blocked, false)
      assert.equal(capture.after, start + 300)
      assert.equal(capture.permitted(), undefined)
      await until(contents, function firstRow() { return document.activeElement.dataset.id === 'order' })
      capture.clock = () => start + 299
      assert.equal(capture.permitted(), undefined)
      capture.clock = () => start + 300
      assert.equal(capture.permitted()?.origin.screen, 'Controllers')
    } finally {
      capture.clock = clock
    }
    await send('back')
    assert.equal(menu.layer, undefined)
    await send('settings')
    await send('click-category-controllers')
    await send('click-bluetooth')
    await changed(function settingsOpened() { return settings === 2 && !wireless.busy })
    await send('click-bluetooth', true)
    assert.equal(menu.layer.focus, 'types')
    await desktop.display(true)
    await send('click-bluetooth')
    await desktop.display(false)
    await send('click-category-sound')
    await wireless.action('bluetooth')
    assert.equal(settings, 2)
    await send('home')
    return true
  } finally {
    wireless.close()
    menu.wireless = original
    menu.controllerMode = mode
    desktop.present()
  }
}

module.exports = { verifyPaired }
