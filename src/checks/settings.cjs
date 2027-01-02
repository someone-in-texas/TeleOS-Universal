'use strict'
const assert = require('node:assert/strict')
const { read, until } = require('./renderer.cjs')

// Use only the offscreen smoke window. Restore its bounds and minimum size.
async function verifySettings(desktop, { paint, pointer, keys }) {
  const { contents, menu, screen, window } = desktop
  assert.ok(desktop.smoke && contents.isOffscreen() && !window.isVisible())
  const before = structuredClone(menu.storage.values)
  const original = window.getContentSize()
  const minimum = window.getMinimumSize()
  const full = window.isFullScreen()
  async function layout(width, height) {
    window.setContentSize(width, height)
    desktop.resize()
    assert.equal(screen.getBounds().width, width)
    assert.equal(screen.getBounds().height, height)
    const result = await read(contents, async function columns(w, h) {
      const start = performance.now()
      while ((innerWidth !== w || innerHeight !== h) && performance.now() - start < 2000) {
        await new Promise(requestAnimationFrame)
      }
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      const rail = document.querySelector('.settingsRail')
      const page = document.querySelector('.settingsPage')
      const footer = document.querySelector('.settingsHints').getBoundingClientRect()
      const active = document.activeElement.getBoundingClientRect()
      const left = rail.getBoundingClientRect(), right = page.getBoundingClientRect()
      return [innerWidth, innerHeight, rail.children.length,
        !!document.querySelector('[data-id="category-saveData"]'), left.right < right.left,
        Math.max(left.bottom, right.bottom) <= footer.top + 1 && footer.bottom <= innerHeight + 1,
        active.top >= left.top - 1 && active.bottom <= left.bottom + 1,
        [rail, page, ...page.querySelectorAll('button')].every(el => el.scrollWidth <= el.clientWidth + 1)]
    }, width, height)
    assert.deepEqual(result, [width, height, 10, true, true, true, true, true])
  }
  try {
    window.setMinimumSize(850, 480)
    await layout(850, 480)
    await pointer(contents, function display() {
      const rect = document.querySelector('[data-id="category-display"]').getBoundingClientRect()
      return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
    })
    await until(contents, function displayPage() { return document.activeElement.dataset.id === 'tvScale' })
    await desktop.dispatch('down', true)
    await until(contents, function windowRestriction() {
      return document.activeElement.dataset.id === 'fullAtLaunch' &&
        document.querySelector('.settingsPage [data-id="full"]:disabled')?.textContent.includes('keyboard') &&
        document.querySelector('.settingsHints.pad kbd')?.textContent === 'L'
    })
    await layout(850, 480)
    await paint(contents, 'settingsSmall')
    await desktop.dispatch('click-category-help')
    await until(contents, function helpRow() { return document.activeElement.dataset.id === 'help' })
    // Stress wrapping without changing a translation, preference or host command.
    const offsets = await read(contents, function longLabels() {
      const rail = document.querySelector('.settingsRail'), page = document.querySelector('.settingsPage')
      for (const label of rail.querySelectorAll('.category > span:first-of-type')) {
        label.dataset.normal = label.textContent
        label.textContent += ' with a longer translated category name'
      }
      const name = page.querySelector('.name')
      name.textContent += ' with extended instructions for a television display'.repeat(14)
      rail.scrollTop = rail.scrollHeight
      page.scrollTop = page.scrollHeight
      return [rail.scrollTop, page.scrollTop, page.scrollWidth <= page.clientWidth + 1]
    })
    assert.ok(offsets[0] > 0 && offsets[1] > 0 && offsets[2], 'Both panes need independent vertical scrolling')
    keys(contents, 'Down')
    await until(contents, function logRow() { return document.activeElement.dataset.id === 'consoleLog' })
    await paint(contents, 'settingsScroll')
    keys(contents, 'Return')
    await until(contents, function history() { return !!document.querySelector('.releases') })
    keys(contents, 'Escape')
    await until(contents, function restoredRow() { return document.activeElement.dataset.id === 'consoleLog' })
    assert.deepEqual(await read(contents, function restoredScroll() {
      const rail = document.querySelector('.settingsRail'), page = document.querySelector('.settingsPage')
      const top = [rail.scrollTop, page.scrollTop]
      for (const label of rail.querySelectorAll('[data-normal]')) {
        label.textContent = label.dataset.normal
        delete label.dataset.normal
      }
      return top
    }), offsets.slice(0, 2))
    await verifyControllerScroll(desktop, keys)
    for (const { id, key } of menu.view().panel.categories) {
      await desktop.dispatch('click-' + key)
      const first = menu.rows[0].key
      await desktop.dispatch('hover-' + first)
      await layout(850, 480)
      assert.equal(await read(contents, function focused() { return document.activeElement.dataset.id }), first)
      await paint(contents, 'settings' + id[0].toUpperCase() + id.slice(1))
      if (id === 'controllers') {
        assert.ok(await read(contents, function setupFits() {
          const page = document.querySelector('.settingsPage')
          return page.scrollHeight <= page.clientHeight + 1 &&
            page.querySelectorAll('.choice').length === 6 &&
            page.querySelector('[data-id="lights"]').hasAttribute('aria-pressed') &&
            page.querySelectorAll('.desktopHint').length === 2
        }))
      }
    }
    await desktop.dispatch('click-category-system')
    await until(contents, function system() { return document.activeElement.dataset.id === 'about' })
    await layout(1920, 1080)
    await paint(contents, 'settingsTV')
    if (menu.notices) await verifyConsoleHelp(desktop)
    await desktop.dispatch('hover-category-sound')
    await until(contents, function sound() { return document.activeElement.dataset.id === 'category-sound' })
    assert.equal(window.isFullScreen(), full)
    assert.deepEqual(menu.storage.values, before)
  } finally {
    window.setMinimumSize(...minimum)
    window.setContentSize(...original)
    desktop.resize()
  }
}

// A smoke run has no network authority. Exercise the manual path with
// disposable settings in the same offscreen renderer as the System page.
async function verifyConsoleHelp(desktop) {
  const { contents, menu, smoke } = desktop
  const dispatch = key => desktop.dispatch(key)
  assert.ok(smoke && !menu.notices.state.ready)
  await dispatch('click-teleosUpdates')
  await until(contents, function manualNotice() {
    return document.activeElement.dataset.id === 'noticeHelp' &&
      document.querySelector('[data-id=noticeCheck]')?.disabled &&
      document.querySelector('[data-id=noticeAutomatic]')?.disabled &&
      document.querySelector('#noticeInstructions .developerAddress')?.textContent === 'teleos.games/update-help'
  })
  await dispatch('select')
  await until(contents, function address() {
    return document.querySelector('#layer')?.dataset.panel === 'teleosHelp' &&
      document.querySelector('#noticeInstructions .developerAddress')?.textContent === 'teleos.games/update-help' &&
      document.activeElement.dataset.id === 'back'
  })
  await dispatch('back')
  await until(contents, function returnToHelp() { return document.activeElement.dataset.id === 'noticeHelp' })
  await dispatch('back')
  await until(contents, function returnToSystem() { return document.activeElement.dataset.id === 'teleosUpdates' })
}

// Supply enough rows to require a scroll even in the default bundle.
// Keep the catalog and input service intact and restore the view model.
async function verifyControllerScroll(desktop, keys) {
  const { menu, contents } = desktop
  const original = menu.home.profiles
  menu.home.profiles = Array.from({ length: 18 }, (_, index) => ({
    name: 'Test ' + index, version: '1', driver: 'gamecontroller', id: 'test.' + index
  }))
  try {
    for (const row of ['category-controllers', 'types']) await desktop.dispatch('click-' + row)
    await desktop.dispatch('hover-profile-10')
    await until(contents, function scrolled() { return document.activeElement.dataset.id === 'profile-10' })
    const offset = await read(contents, function setOffset() {
      const list = document.activeElement.closest('.choices')
      list.scrollTop += 14
      return list.scrollTop
    })
    assert.ok(offset > 14)
    keys(contents, 'Return')
    await until(contents, function opened() { return document.querySelector('#panelTitle')?.textContent === 'Test 10' })
    keys(contents, 'Escape')
    await until(contents, function restored() { return document.activeElement.dataset.id === 'profile-10' })
    assert.equal(await read(contents, function getOffset() {
      return document.activeElement.closest('.choices').scrollTop
    }), offset)
    await desktop.dispatch('back')
    assert.equal(menu.settingsPane, 'controllers')
    assert.equal(menu.layer.focus, 'types')
  } finally { menu.home.profiles = original }
}

module.exports = { verifySettings, verifyConsoleHelp }
