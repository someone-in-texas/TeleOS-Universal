'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { app } = require('electron')
const assert = require('node:assert/strict')
const { until } = require('./renderer.cjs')

async function verifyProfiles(desktop, paint) {
  const { storage, menu, profiles, contents } = desktop
  const home = app.getPath('temp')
  const root = storage.controllerFolder()
  assert.ok(desktop.smoke && path.dirname(path.dirname(root)) === home && !profiles.choose && !profiles.reveal)
  const count = menu.home.profiles.length
  assert.deepEqual(menu.home.profileIssues, [])
  const source = fs.mkdtempSync(path.join(home, 'selection-'))
  const xml = '<controller schema="1" id="demo.arcade" name="Arcade Pad" version="1.0" ' +
    'driver="gamecontroller" layout="standard"><match vendor="Arcade Guest"/><axes leftX="-leftX"/></controller>'
  fs.writeFileSync(path.join(source, 'Controller.xml'), xml)
  fs.writeFileSync(path.join(source, 'companion.txt'), 'Not part of the profile')
  // A valid mapping in a hidden folder or one level too deep must not
  // claim the vendor before the player imports the selected file.
  for (const ignored of [path.join(root, '.Hidden'), path.join(root, 'Broken', 'Nested')]) {
    fs.mkdirSync(ignored, { recursive: true })
    fs.writeFileSync(path.join(ignored, 'Controller.xml'), xml)
  }
  const broken = path.join(root, 'Broken')
  fs.writeFileSync(path.join(broken, 'Controller.xml'), '<unknown/>')
  const choice = { filePaths: [path.join(source, 'Controller.xml')], canceled: false }
  profiles.choose = () => desktop.withSheet(async () => {
    assert.ok(!desktop.captureTarget())
    await desktop.display(true)
    await desktop.display(false)
    return choice
  })
  const dispatch = (key, pad = false) => desktop.dispatch(key, pad)
  async function chooseLocal() {
    await dispatch('click-importProfile')
    assert.equal(menu.layer.key, 'profileSource')
    await dispatch('click-chooseProfile')
  }
  await dispatch('settings')
  await dispatch('click-category-controllers')
  await dispatch('click-types')
  await desktop.dispatch('refresh', false, true)
  assert.equal(menu.home.profileIssues.length, 1)
  assert.equal(menu.home.profiles.length, count)
  assert.equal(menu.home.inputProfiles.standard('Arcade Guest', ''), undefined)
  await dispatch('click-profileIssues')
  assert.equal(menu.layer.key, 'profileIssues')
  await dispatch('back')
  await chooseLocal()
  assert.equal(menu.layer.key, 'types')
  profiles.choose = () => desktop.withSheet(async () => choice)
  await chooseLocal()
  assert.equal(menu.layer.key, 'importReview')
  assert.equal(menu.layer.focus, 'back')
  assert.ok(!desktop.captureTarget())
  assert.ok(!JSON.stringify(menu.view()).includes(source))
  await until(contents, function review() {
    return document.querySelector('#panelTitle')?.textContent === 'Import Arcade Pad?' &&
      document.activeElement.dataset.id === 'back'
  })
  await paint(contents, 'import')
  await dispatch('select', true)
  assert.equal(menu.layer.key, 'types')
  assert.equal(menu.home.profiles.length, count)
  await chooseLocal()
  await dispatch('down')
  await dispatch('select')
  assert.equal(menu.layer.key, 'types')
  assert.equal(menu.layer.focus, 'profile-' + count)
  assert.equal(menu.home.profiles.length, count + 1)
  const profile = menu.home.inputProfiles.standard('Arcade Guest', '')
  assert.equal(profile.id, 'demo.arcade')
  assert.equal(profile.bundled, false)
  const input = { axes: [0.75, -0.5, 0.25, 1], buttons: Array(16).fill(0), capture: true, home: true }
  const mapped = profile.map(input)
  assert.deepEqual(mapped, { ...input, axes: [-0.75, -0.5, 0.25, 1] })
  const dest = path.join(root, 'Arcade Pad')
  assert.deepEqual(fs.readdirSync(dest), ['Controller.xml'])
  assert.equal(fs.readFileSync(path.join(dest, 'Controller.xml'), 'utf8'), xml)
  desktop.toast('')
  desktop.present()
  await until(contents, function added() {
    return document.activeElement?.textContent.includes('Arcade Pad') &&
      document.activeElement.querySelector('use')?.getAttribute('href') === '#emptyPad' &&
      document.querySelectorAll('[data-panel="types"] .desktopHint').length === 2 &&
      document.querySelector('[data-id="importProfile"]').getAttribute('aria-description').includes('windowed') &&
      document.querySelector('[data-id="profileIssues"]')?.textContent.includes('1')
  })
  await paint(contents, 'types')
  await dispatch('select')
  assert.equal(menu.layer.key, 'profile')
  await dispatch('back')
  await chooseLocal()
  assert.equal(menu.layer.key, 'problem')
  assert.equal(menu.home.profiles.length, count + 1)
  await dispatch('back')
  fs.writeFileSync(choice.filePaths[0], usbXml)
  await dispatch('back')
  assert.equal(menu.settingsPane, 'controllers')
  assert.equal(menu.layer.focus, 'types')
  await chooseLocal()
  assert.equal(menu.layer.key, 'importReview')
  assert.match(menu.view().panel.text, /Direct input stays off/)
  await dispatch('down')
  await dispatch('select')
  assert.equal(menu.layer.key, 'types')
  assert.equal(menu.home.profiles.length, count + 2)
  await dispatch('select')
  assert.equal(menu.layer.key, 'profile')
  assert.match(menu.view().panel.controls, /USB input is off/)
  assert.equal(fs.readFileSync(path.join(root, 'Survey Pad', 'Controller.xml'), 'utf8'), usbXml)
  await dispatch('back')
  await dispatch('back')
  assert.equal(menu.settingsPane, 'controllers')
  assert.equal(menu.layer.focus, 'importProfile')
  profiles.choose = null
  await dispatch('home')
  await until(contents, function atHome() { return document.activeElement.dataset.id === 'game' })
  return mapped.axes[0]
}

const usbXml = '<controller schema="1" id="demo.survey-pad" name="Survey Pad" version="1.0" driver="hid" layout="standard">' +
  '<device vendorID="0xf00d" productID="7" product="Survey" transport="USB" usage="gamepad"/>' +
  '<report id="7" bytes="11"><button name="south" byte="1" bit="0"/><button name="home" byte="1" bit="1"/>' +
  '<button name="capture" byte="1" bit="2"/><button name="east" byte="1" bit="3"/><hat byte="2"/>' +
  '<axis name="leftX" byte="3" format="s16le"/><axis name="leftY" byte="5" format="u16be" invert="true"/>' +
  '<axis name="rightX" byte="7" format="s8"/><axis name="rightY" byte="8" format="u8"/>' +
  '<trigger name="leftTrigger" byte="9" min="50" max="150"/><trigger name="rightTrigger" byte="10" min="32" max="224"/>' +
  '</report></controller>'

module.exports = { verifyProfiles }
