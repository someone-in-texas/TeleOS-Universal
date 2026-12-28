'use strict'
const assert = require('node:assert/strict')
const { releaseInfo } = require('../updates/manifest.cjs')
const { read, until } = require('./renderer.cjs')

const comet = require('../packages/comet.cjs')
const source = 'https://github.com/example/planets'
const mapping = 'https://github.com/example/guide'
const changes = {
  game: '<cartridge schema="1" id="sample.planets"><title>Planet Chart</title><runtime type="web"/>' +
    '<version>2.4</version><minimumTeleOSVersion>3.2</minimumTeleOSVersion></cartridge>',
  controller: '<controller schema="1" id="sample.guide" name="Guide Pad" version="2.2" driver="gamecontroller" ' +
    'layout="standard"><match vendor="Guide Field Pad"/><axes leftY="-leftY"/></controller>'
}

async function verifyUpdates(desktop, { paint, changed, pointer }) {
  const { updates, menu, contents } = desktop
  const { software } = updates
  const press = key => desktop.dispatch(key)
  assert.ok(desktop.smoke && !desktop.live && !software.repository && !updates.copy)
  assert.ok(!software.automatic && !software.last && !software.count)
  const sources = [...(menu.home.starter ? [comet.origin.source] : []), source, mapping]
  assert.deepEqual(software.items.map(item => item.source), sources)
  const calls = []
  let copied, pause = true
  updates.copy = value => { copied = value }
  software.repository = ({ source, kind }, signal) => {
    calls.push({ source, signal })
    const game = source === comet.origin.source
    const origin = game ? { ...comet.origin, commit: comet.pin.release.commit } : { source, branch: 'main', commit: 'd'.repeat(40), repository: '17', owner: '8' }
    return {
      select() {
        if (!pause) return origin
        return new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      },
      inspect: () => ({ ...origin, ...releaseInfo(kind, game ?
        require('node:fs').readFileSync(desktop.library.manifest(comet.id)) : Buffer.from(changes[kind])) })
    }
  }

  menu.shelf('sample.planets')
  await press('select')
  assert.equal(menu.layer.key, 'gameAccess')
  await press('click-' + menu.layer.offline)
  const live = desktop.live
  await press('home')
  assert.ok(menu.suspended)
  await press('settings')
  await press('click-category-updates')
  await press('click-updates')
  assert.equal(menu.layer.key, 'updates')
  assert.equal(menu.layer.focus, 'updCheck')
  await press('select')
  const stale = menu.layer.action
  assert.equal(menu.layer.key, 'updateReview')
  assert.ok(!desktop.capture.permitted())
  assert.equal(menu.layer.focus, 'back')
  await desktop.dispatch('select', true)
  assert.equal(menu.layer.key, 'updates')
  await press('click-updCheck')
  await press('click-' + stale)
  assert.equal(calls.length, 0)
  await until(contents, function sourceReview() {
    const list = document.querySelectorAll('.updateSources li')
    return list.length === (Array.from(list).some(row => row.textContent.includes('Comet-Run-for-TeleOS')) ? 3 : 2) &&
      Array.from(list).some(row => row.textContent.includes('example/planets')) &&
      document.activeElement.dataset.id === 'back'
  })
  await paint(contents, 'updateReview')
  await press('down')
  await press('select')
  assert.ok(software.busy && !software.last)
  assert.equal(menu.layer.focus, 'updStop')
  await press('select')
  assert.equal(software.busy, false)
  assert.equal(calls.length, 1)
  assert.ok(calls[0].signal.aborted && !software.last)
  pause = false
  await press('click-updDaily')
  assert.equal(menu.layer.focus, 'back')
  await press('click-' + menu.layer.action)
  await changed(function finished() { return !software.busy })
  assert.deepEqual(calls.map(row => row.source), [sources[0], ...sources])
  assert.ok(software.automatic && software.last)
  assert.equal(software.count, 2)
  await until(contents, function updates() {
    const [game, pad] = document.querySelectorAll('.choice.hasUpdate')
    return game?.querySelector('.padDetail')?.textContent === 'Game  ·  1' &&
      game.querySelector('.value')?.textContent === '2.4 needs TeleOS 3.2' &&
      pad?.querySelector('.padDetail')?.textContent === 'Controller  ·  2.1' &&
      pad.querySelector('.value')?.textContent === 'Update to 2.2' &&
      document.querySelectorAll('.choice.hasUpdate use[href="#availableUpdate"]').length === 2 &&
      document.querySelector('[data-id="updDaily"]')?.getAttribute('aria-pressed') === 'true'
  })
  await paint(contents, 'updates')
  await pointer(contents, function pickGame() {
    const rect = Array.from(document.querySelectorAll('[data-id^="updItem-"]')).find(row => row.textContent.includes('Planet Chart')).getBoundingClientRect()
    return { x: Math.round(rect.x + 16), y: Math.round(rect.y + rect.height / 2) }
  })
  await until(contents, function required() {
    return document.querySelector('#panelTitle')?.textContent === 'Planet Chart' &&
      document.querySelector('[data-id="updInstall"]')?.disabled &&
      document.querySelector('.description')?.textContent.includes('needs TeleOS 3.2')
  })
  await paint(contents, 'updateItem')
  assert.ok(!desktop.capture.permitted())
  await press('click-updCopy')
  assert.equal(copied, source)
  await press('click-updHide')
  assert.equal(software.count, 1)
  await press('click-updMute')
  await press('click-updHide')
  assert.equal(software.count, 1)
  assert.ok(software.detail(software.items.find(item => item.source === source)).muted)
  await press('back')
  const summary = '1 update  ·  You can check now. Close the suspended game before installing.'
  assert.equal(menu.view().panel.detail, summary)
  await until(contents, function muted() {
    const item = Array.from(document.querySelectorAll('[data-id^="updItem-"]')).find(row => row.textContent.includes('Planet Chart'))
    return item?.querySelector('.padDetail')?.textContent === 'Game  ·  1  ·  Muted' &&
      item.querySelector('use')?.getAttribute('href') === '#availableUpdate' &&
      !item.classList.contains('hasUpdate') && document.querySelectorAll('.choice.hasUpdate').length === 1
  })
  await press('click-updDaily')
  assert.ok(!software.automatic)
  await press('back')
  assert.equal(menu.view().panel.rows.find(choice => choice.key === 'updates').value, '1 update')
  desktop.toast('')
  await press('home')
  await until(contents, function badge() {
    const gear = document.querySelector('[data-id="settings"]')
    const badge = document.getElementById('updateBadge')
    return !badge.hidden && badge.textContent.trim() === '1 update' &&
      badge.getAttribute('aria-label') === '1 update available. Open Updates.' &&
      gear.getAttribute('aria-label') === 'Settings, 1 update'
  })
  desktop.toast('Checking for updates')
  desktop.toast('Review available updates in Settings.')
  desktop.expireToast('Checking for updates')
  desktop.present()
  await until(contents, function positions() {
    const box = selector => document.querySelector(selector).getBoundingClientRect()
    const badge = box('#updateBadge'), message = box('.homeMessage span')
    return document.querySelector('.homeMessage span').textContent === 'Review available updates in Settings.' &&
      box('.brand').right < badge.left && badge.right < message.left && message.width > 0 &&
      message.right < box('.status').left && badge.bottom < box('.heading').top
  })
  await paint(contents, 'updateBadge')
  const before = calls.length
  await pointer(contents, function openUpdates() {
    const { x, y, width, height } = document.getElementById('updateBadge').getBoundingClientRect()
    return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) }
  })
  await changed(function list() { return menu.layer?.key === 'updates' })
  assert.equal(menu.view().panel.detail, summary)
  await press('back')
  assert.equal(menu.layer.key, 'settings')
  assert.equal(menu.layer.focus, 'updates')
  await press('back')
  assert.equal(menu.layer.focus, 'category-updates')
  await press('back')
  assert.equal(calls.length, before)
  assert.equal(desktop.live, live)
  await press('select')
  assert.equal(menu.phase, 'playing')
  assert.equal(live.cartridge.metadata.version, '1')
  assert.equal(desktop.library.open('sample.planets').metadata.version, '1')
  assert.equal(await read(live.game.contents, function resumedGame() {
    return TeleOS.id
  }), 'sample.planets')
  await desktop.stop()
  updates.copy = null
  software.repository = null
  return { updateCheck: true, updateStop: true, updateReminders: true, incompatibleUpdate: true,
    channelMarkers: typeof desktop.library.channels.mark === 'function' }
}

module.exports = { verifyUpdates }
