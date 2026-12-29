'use strict'
const assert = require('node:assert/strict')
const { read, until } = require('./renderer.cjs')
const { snapshot } = require('./snapshot.cjs')

async function verifyImportNotice(desktop) {
  const { notice, menu, live, window } = desktop
  assert.ok(desktop.smoke && menu.full && !window.isVisible() && !desktop.sheetOpen)
  assert.notEqual(notice.contents.session, live.game.contents.session)
  await until(notice.contents, function imported() {
    const card = document.querySelector('.receipt[data-kind=save]:not([hidden])')
    const label = card?.querySelector('[role=status][aria-live=polite][aria-atomic=true]')
    return label?.clientWidth && label.scrollWidth <= label.clientWidth && label.scrollHeight <= card.clientHeight &&
      label.querySelector('strong')?.textContent === '3 saves imported' &&
      label.querySelector('span')?.textContent === 'Originals kept' &&
      card.textContent === '3 saves imported Originals kept' &&
      card.querySelector('svg[aria-hidden=true]')?.clientWidth > 0 &&
      !document.querySelector('button, a, input, [tabindex], canvas:not([hidden])')
  })
  assert.ok(await read(live.game.contents, function uninterrupted() {
    return TeleOS.fullscreen && !TeleOS.suspended && !document.querySelector('.receipt') && !window.showNotice
  }))
  const delivery = notice.generation
  desktop.present()
  assert.equal(notice.generation, delivery, 'An ordinary repaint repeated the import receipt')
  await snapshot(notice.contents, 'saveImport')
}

async function verifySaves(desktop, paint, comet, session) {
  const { menu, window, contents, saves } = desktop
  assert.ok(desktop.smoke && contents.isOffscreen() && !window.isVisible() && !desktop.live)
  const before = window.getContentSize()
  const minimum = window.getMinimumSize()
  const initial = menu.settingsNav.category
  const game = menu.home.game
  const pad = key => desktop.dispatch(key,true)
  const choose = async (label,controller = true) => {
    const i = menu.rows.findIndex(row => row.label.startsWith(label))
    assert.ok(i >= 0, 'Missing ' + label + ' on ' + menu.view().panel?.title)
    const at = menu.rows.findIndex(row => row.key === menu.layer.focus)
    for (let j=0; j<Math.abs(i-at); j++) await pad(i > at ? 'down' : 'up')
    assert.equal(menu.layer.focus, menu.rows[i].key)
    return desktop.dispatch('select',controller)
  }
  const capture = async name => {
    await until(contents, function highlight() { return document.activeElement?.dataset.id?.startsWith('progress-') })
    await paint(contents,name)
    assert.equal(await read(contents,function focused(){return document.activeElement.dataset.id}),menu.layer.focus)
    assert.ok(await read(contents, function fits() {
      const sheet = document.querySelector('#layer .sheet')
      const rows = sheet.querySelector('.choices')
      const active = document.activeElement.getBoundingClientRect()
      const header = sheet.querySelector('.description')
      return header.scrollHeight <= header.clientHeight + 1 &&
        [sheet,rows,...rows.querySelectorAll('button')].every(node => node.scrollWidth <= node.clientWidth + 1) &&
        active.top >= -1 && active.bottom <= innerHeight + 1
    }), 'Storage layout overflow on ' + name)
  }
  let prompts = 0
  saves.confirm = async options => {
    prompts++
    assert.equal(options.defaultId,0)
    assert.equal(options.cancelId,0)
    assert.equal(options.buttons[0],'Cancel')
    return { response:0 }
  }
  saves.choose = assert.fail
  try {
    window.setMinimumSize(850,480)
    window.setContentSize(850,480)
    desktop.resize()
    await desktop.dispatch('settings')
    await desktop.dispatch('click-category-saveData')
    await choose('Storage Management')
    assert.equal(saves.page?.title,'Storage Management')
    assert.ok(saves.page.rows.some(row => row.game === game.id && /[BMKG]/.test(row.value)))
    await capture('saveStorage')
    await choose('Gallery')
    assert.match(saves.page.detail,/screenshots · [\d.]+ [KM]?B/)
    assert.equal(saves.page.rows.filter(row=>row.game===game.id).length,1)
    assert.equal(saves.page.rows.filter(row=>row.label==='TeleOS').length,1)
    await capture('saveGallery')
    await choose(game.title)
    await saves.loadingPreviews
    await until(contents,function storageThumbnails() {
      const images=[...document.querySelectorAll('#layer .saveThumbnail')]
      return images.length>=2 && images.every(image=>image.complete && image.naturalWidth>0 && image.naturalWidth<=224)
    })
    await capture('saveAlbum')
    await choose('Delete all')
    assert.equal(saves.page.title,'Mouse or keyboard required')
    await pad('back')
    await pad('back')
    assert.equal(saves.previews.size,0)
    await choose('Import gallery')
    assert.equal(saves.page.title,'Mouse or keyboard required')
    await pad('back')
    await pad('back')
    await pad('back')
    assert.equal(menu.layer.focus,'saves-storage')
    await choose('Back Up All')
    await capture('saveBackup')
    await pad('back')
    await choose('All Saves')
    await choose(game.title)
    await capture('saveFiles')
    if (comet) {
      assert.equal(session.lastFailure,undefined)
      assert.match(saves.page.detail,/^Managed/)
      const before = desktop.progress.open().run({op:'snapshot',id:game.id})
      await choose('File 01')
      assert.match(saves.page.detail,/bytes/)
      await capture('saveDetail')
      await choose('Delete save')
      assert.equal(saves.page.title,'Mouse or keyboard required')
      await pad('back')
      assert.equal(prompts,0)
      await choose('Delete save',false)
      assert.equal(prompts,1)
      assert.equal(desktop.progress.open().run({op:'snapshot',id:game.id}).generation,before.generation)
      await pad('back')
    }
    await pad('back')
    await pad('back')
    assert.equal(menu.layer.focus,'saves-all')
    await pad('back')
    await desktop.dispatch('click-' + initial.key)
    await pad('back')
    await pad('back')
    assert.equal(menu.layer,undefined)
    await pad('details')
    await choose('Save Data')
    assert.equal(saves.page?.title,game.title)
    await pad('back')
    assert.equal(menu.layer.focus,'saves-game')
    await pad('back')
    await desktop.dispatch('library')
    await choose(game.title)
    await choose('Save Data')
    assert.equal(saves.page?.title,game.title)
    await pad('back')
    assert.equal(menu.layer.focus,'saves-game')
    await pad('back')
    await pad('back')
    assert.equal(menu.layer,undefined)
  } finally {
    saves.confirm = saves.choose = null
    window.setMinimumSize(...minimum)
    window.setContentSize(...before)
    desktop.resize()
    await desktop.dispatch('motion')
  }
}

module.exports = { verifySaves, verifyImportNotice }
