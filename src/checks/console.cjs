'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { setTimeout: wait } = require('node:timers/promises')
const { app } = require('electron')
const { driverWait, read, until, wheel } = require('./renderer.cjs')
const { snapshot } = require('./snapshot.cjs')
const { filterReady } = require('./filters.cjs')
const { albumReady, waitForPhoto } = require('./album.cjs')
const { accessibleHome, panelControls, quietHeader, contrast, homeReceipts, focusControl, homeMotion } = require('./accessibility.cjs')
const { summary } = require('../console/history.cjs')
const { artInfo } = require('../packages/art.cjs')

async function verifyArtwork({ menu, contents }) {
  const images = [...menu.home.media].filter(([name]) => /\.(?:png|jpe?g|webp)$/i.test(name) &&
    !['Twilight.png', 'Mark.png'].includes(name))
  const dimensions = images.map(([name, data]) => {
    const { width, height } = artInfo(data, name, !name.startsWith('cover.'))
    return [width, height]
  })
  const decoded = await read(contents, async function decodeShopArt(names) {
    const sizes = []
    for (const name of names) {
      const image = new Image()
      image.src = name
      await image.decode()
      sizes.push([image.naturalWidth, image.naturalHeight])
    }
    return sizes
  }, images.map(([name]) => name))
  assert.deepEqual(decoded, dimensions)
  return decoded.length
}

function keys(contents, keyCode, modifiers = []) {
  for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode, modifiers })
}

async function pointer(contents, selector, ...args) {
  const point = await read(contents, selector, ...args)
  for (const type of ['mouseDown', 'mouseUp']) contents.sendInputEvent({ ...point, type, button: 'left', clickCount: 1 })
}

async function changed(check) {
  const end = Date.now() + driverWait(5000)
  let delay = 4
  do {
    if (check()) return
    await wait(delay)
    delay = Math.min(20, delay * 2)
  } while (Date.now() < end)
  assert.fail('Console did not reach ' + check.name)
}

async function paint(contents, name, bounds) {
  const capture = process.argv.includes('--snapshot')
  await read(contents, async function frame(capture) {
    await Promise.all(Array.from(document.images).filter(image => image.src).map(image => image.decode()))
    await new Promise(requestAnimationFrame)
    // Only a screenshot needs to wait for the frame to reach the compositor.
    if (capture) await new Promise(requestAnimationFrame)
  }, capture)
  await panelControls(contents, name)
  if (capture) {
    await wait(200)
    await snapshot(contents, name, bounds && { ...bounds, x: 0, y: 0 })
  }
}

// Home may still be displaying the previous panel when a host command
// resolves. Wait for the current navigation and hit test the target
// before sending exactly one mouse press and release.
async function homeClick({ contents, navigation }, selector, index, button) {
  const point = await read(contents, async function homePoint(selector, index, navigation, limit) {
    const start = performance.now()
    do {
      await new Promise(requestAnimationFrame)
      if (!state?.foreground || state.navigation !== navigation) continue
      const target = document.querySelectorAll(selector)[index]
      if (!target || target.disabled || target.closest('[inert]')) continue
      const { left, top, width, height } = target.getBoundingClientRect()
      const x = Math.round(left + width / 2), y = Math.round(top + height / 2)
      if (document.elementFromPoint(x, y)?.closest('button') === target) return { x, y }
    } while (performance.now() - start < limit)
  }, selector, index, navigation, driverWait(4000))
  assert.ok(point, 'Expected the Home control to accept a click on ' + selector)
  for (const type of ['mouseDown', 'mouseUp']) contents.sendInputEvent({ ...point, type, button, clickCount: 1 })
}

async function coverMenu(desktop, index = 0) {
  const { menus } = desktop
  await homeClick(desktop, '.game', index, 'right')
  await changed(function contextMenu() { return !!menus.context })
  return menus.context.popup
}

async function verifyCoverMenu(desktop) {
  const { menu, menus, contents } = desktop
  const popup = await coverMenu(desktop)
  assert.deepEqual(popup.items.map(item => item.id), ['details', 'log', 'mark'])
  await desktop.dispatch('right')
  assert.equal(menus.context, null)
  popup.getMenuItemById('mark').click()
  await desktop.dispatch('left')
  assert.equal(menu.view().status.unread, false)
  const mark = (await coverMenu(desktop)).getMenuItemById('mark')
  mark.click()
  mark.click()
  await until(contents, function marked() { return !document.querySelector('.unread').hidden })
  const marked = await coverMenu(desktop)
  assert.equal(marked.items.some(item => item.id === 'mark'), false)
  marked.getMenuItemById('details').click()
  await changed(function details() { return menu.layer?.key === 'details' })
  await desktop.dispatch('click-log')
  assert.ok(desktop.log?.reader)
  await desktop.dispatch('home')
  await until(contents, function coverAfterLog() {
    return !document.getElementById('home').inert && document.activeElement.dataset.id === 'game'
  })
  const log = (await coverMenu(desktop)).getMenuItemById('log')
  assert.ok(log.enabled)
  log.click()
  await changed(function logOpened() {
    const reader = desktop.log?.reader
    return reader && reader.contents.getURL() === reader.access.log && !reader.contents.isLoading()
  })
  await desktop.dispatch('home')
  await changed(function logClosed() { return !desktop.log })
  desktop.toast('')
  desktop.present()
}

async function verifyPower({ contents, power }) {
  const host = percent => power.receive({ kind: 'battery', percent })
  const ac = charging => power.receive({ kind: 'external', percent: 13, charging })
  const hidden = () => read(contents, function hidden() { return document.querySelector('.charge').hidden })
  assert.equal(await hidden(), true)
  host(15)
  await until(contents, function threshold() {
    const node = document.querySelector('.charge')
    return !node.hidden && node.dataset.level === 'amber' && node.getAttribute('aria-label') === 'On battery, 15%' &&
      node.querySelector('b').style.width === '25%' && node.querySelector('i').clientWidth > 0 &&
      node.querySelector('svg').clientWidth === 0
  })
  assert.ok(!power.notice.visible)
  host(14)
  await changed(function batteryNotice() { return power.notice.visible })
  assert.equal(power.notice.inline ? power.notice.parent.isVisible() : power.notice.surface.isVisible(), false)
  await until(power.notice.contents, function chargeNow() {
    const label = document.querySelector('p[role="status"]')
    return label?.clientWidth && label.scrollWidth <= label.clientWidth &&
      label.querySelector('strong')?.textContent.includes('14%')
  })
  const hint = await read(power.notice.contents, function chargeText() {
    return Array.from(document.querySelector('p[role="status"]').children, line => line.textContent)
  })
  assert.deepEqual(hint, process.platform === 'darwin'
    ? ['Mac battery low · 14%', 'Connect your Mac to power.']
    : ['Battery low · 14%', 'Connect your computer to power.'])
  await snapshot(power.notice.contents, 'hostAlert')
  await until(contents, function warning() {
    const cell = document.querySelector('.charge')
    return cell.dataset.level === 'red' && cell.getAttribute('aria-label') === 'Battery low, 14%'
  })
  await paint(contents, 'battery')
  ac(false)
  assert.ok(!power.notice.visible)
  await until(contents, function pluggedIn() {
    const cell = document.querySelector('.charge')
    return cell.title === 'Connected to power' && cell.querySelector('use').getAttribute('href') === '#plug' &&
      cell.querySelector('i').clientWidth === 0 && cell.querySelector('svg').clientWidth > 0
  })
  ac(true)
  await until(contents, function charging() {
    const cell = document.querySelector('.charge')
    return cell.title === 'Charging' && cell.querySelector('use').getAttribute('href') === '#bolt' &&
      cell.getAttribute('aria-label') === 'Charging, 13%' && cell.querySelector('span').textContent === '13%'
  })
  await paint(contents, 'charging')
  power.receive({ kind: 'desktop' })
  await until(contents, function desktop() {
    const cell = document.querySelector('.charge')
    return !cell.hidden && cell.getAttribute('aria-label') === 'Connected to power' &&
      cell.querySelector('span').textContent === '' && cell.querySelector('use').getAttribute('href') === '#plug'
  })
  power.receive({ kind: 'unknown' })
  await until(contents, function unknown() { return document.querySelector('.charge').hidden })
}

async function verifyShortcuts(desktop, command) {
  const { menu, contents, storage } = desktop
  await desktop.dispatch('click-category-keyboard')
  await desktop.dispatch('click-keys')
  await until(contents, function editing() { return document.activeElement.dataset.id === 'bind-home' })
  await paint(contents, 'keysDefault')
  assert.equal(await read(contents, function bindings() {
    const sheet = document.querySelector('.shortcuts')
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    const list = sheet.querySelector('.choices')
    const rows = Array.from(list.querySelectorAll('.binding'))
    const width = sheet.getBoundingClientRect().width
    const help = sheet.querySelector('.keyHelp')
    return Math.abs(width / rem - 71) < .1 && help.textContent.includes('Right-click') &&
      list.scrollWidth <= list.clientWidth + 1 && list.scrollHeight <= list.clientHeight + 1 &&
      rows.length === 7 && rows[6].querySelector('[data-id="restoreShortcuts"]').disabled &&
      rows.slice(0, 6).every(row => {
        const [edit, clear, restore] = row.querySelectorAll('button')
        const value = edit.querySelector('kbd')
        const name = edit.querySelector('.name')
        return Math.abs(edit.getBoundingClientRect().height / rem - 5.8) < .1 &&
          name.scrollWidth <= name.clientWidth + 1 && value.scrollWidth <= value.clientWidth + 1 &&
          name.getBoundingClientRect().right < clear.getBoundingClientRect().left &&
          clear.getBoundingClientRect().right <= restore.getBoundingClientRect().left &&
          restore.getBoundingClientRect().right < value.getBoundingClientRect().left &&
          edit.querySelector('svg').getBBox().width > 0 && !clear.disabled && restore.disabled &&
          clear.title.includes(name.textContent) && restore.title.includes(value.textContent)
      })
  }), true, 'Expected seven unobstructed keyboard rows')
  await homeClick(desktop, '[data-id="bind-controllers"]', 0, 'left')
  await until(contents, function listening() {
    return document.querySelector('.listening')?.textContent.endsWith('for Controllers.') &&
      document.querySelector('.recording')?.dataset.id === 'bind-controllers'
  })
  await homeClick(desktop, '[data-id="clear-home"]', 0, 'left')
  await changed(function clearedFromPointer() { return !menu.recording && storage.values.keyboardShortcuts?.home === null })
  await homeClick(desktop, '[data-id="bind-home"]', 0, 'left')
  await changed(function recordingAgain() { return menu.recording === 'home' })
  await homeClick(desktop, '[data-id="reset-home"]', 0, 'left')
  await until(contents, function restored() {
    return document.activeElement.dataset.id === 'bind-home' &&
      document.querySelector('[data-id="restoreShortcuts"]').disabled && !document.querySelector('.recording')
  })
  assert.equal(storage.values.keyboardShortcuts, undefined)
  keys(contents, 'Return')
  await changed(function recording() { return menu.recording === 'home' })
  assert.equal(desktop.menus.main.getMenuItemById('quit').enabled, false)
  keys(contents, 'H')
  await until(contents, function modifierRequired() {
    return document.querySelector('.conflict')?.textContent.includes('Hold ')
  })
  keys(contents, 'K', command)
  await until(contents, function duplicate() {
    return document.querySelector('.conflict')?.textContent.includes('already used for Controllers')
  })
  keys(contents, 'Q', command)
  await until(contents, function reserved() {
    return document.querySelector('.conflict')?.textContent.includes('reserved for Quit')
  })
  keys(contents, 'Escape')
  await changed(function cancel() { return !menu.recording && menu.layer.key === 'keys' })
  assert.equal(storage.values.keyboardShortcuts, undefined)
  keys(contents, 'Return')
  await changed(function recording() { return menu.recording === 'home' })
  keys(contents, 'Backspace')
  await changed(function cleared() { return storage.values.keyboardShortcuts?.home === null })
  await desktop.dispatch('click-bind-controllers')
  keys(contents, 'H', command)
  await until(contents, function reassigned() {
    return document.querySelector('[data-id="controllers"]').title.endsWith('H')
  })
  await paint(contents, 'keys')
  assert.ok(desktop.menus.main.getMenuItemById('controllers').label.endsWith('H'))
  assert.equal(await read(contents, function keyContrast() {
    const key = document.querySelector('[data-id="bind-settings"] kbd')
    return getComputedStyle(key).color === getComputedStyle(key.parentElement).color &&
      getComputedStyle(document.querySelector('.auxiliary')).color === getComputedStyle(document.querySelector('.keyHelp')).color
  }), true)
  keys(contents, 'H', command)
  await changed(function newCommand() { return menu.layer.key === 'controllers' })
  await desktop.dispatch('back')
  keys(contents, ',', command)
  await changed(function defaultSettings() { return menu.layer?.key === 'settings' })
  await desktop.dispatch('click-category-keyboard')
  await desktop.dispatch('click-keys')
  await desktop.dispatch('click-reset-controllers')
  assert.deepEqual(storage.values.keyboardShortcuts, { home: null })
  await until(contents, function oneDefault() {
    return document.querySelector('[data-id="controllers"]').title.endsWith('K') &&
      document.querySelector('[data-id="bind-home"] kbd').textContent === 'None'
  })
  await desktop.dispatch('click-restoreShortcuts')
  assert.equal(storage.values.keyboardShortcuts, undefined)
  await until(contents, function defaultHints() {
    return document.querySelector('[data-id="bind-home"] kbd').textContent.endsWith('H')
  })
  await desktop.dispatch('back')
}

async function guide(desktop) {
  const { contents, menu, live } = desktop
  const before = structuredClone(menu.history.records)
  assert.ok(live.game.suspended && !desktop.log)
  await desktop.display(true)
  await desktop.dispatch('settings')
  await desktop.dispatch('click-category-help')
  const rows = menu.view().panel.rows
  const row = rows.find(item => item.key === 'consoleLog')
  assert.ok(row)
  assert.equal(rows.find(item => item.key === 'website').disabled, true)
  const manifest = readFileSync(path.join(desktop.root, '..', 'build.json'))
  assert.equal(row.detail, 'Version ' + require('../../package.json').version + '  ·  Build ' +
    createHash('sha256').update(manifest).digest('hex').slice(0, 16))
  await desktop.dispatch('click-consoleLog')
  await until(contents, function history() {
    return document.querySelectorAll('.releaseItem').length === 24 && document.activeElement.dataset.id === 'release-0'
  })
  assert.deepEqual(await read(contents, function logPage() {
    const page = document.querySelector('.releasePage')
    const done = document.querySelector('.releaseDone').getBoundingClientRect()
    const box = page.getBoundingClientRect()
    const top = page.querySelector('header').getBoundingClientRect()
    const bottom = page.querySelector('footer').getBoundingClientRect()
    return [page.scrollHeight <= page.clientHeight + 1, box.bottom <= done.top,
      top.top > box.top && bottom.bottom < box.bottom && top.left >= box.left && bottom.right <= box.right,
      done.bottom < innerHeight, page.scrollWidth <= page.clientWidth, page.querySelectorAll('li').length,
      !!page.querySelector('p'), page.querySelector('h3').textContent]
  }), [true, true, true, true, true, 3, true, 'Version ' + require('../../package.json').version])
  await paint(contents, 'consoleLog')
  await desktop.dispatch('down', true)
  await until(contents, function historicalLog() {
    return document.querySelector('.releasePage footer').textContent.includes('Dec 29, 2026')
  })
  await desktop.dispatch('next', true)
  assert.equal(menu.layer.focus, 'release-6')
  await desktop.dispatch('previous', true)
  await desktop.dispatch('click-release-23')
  await until(contents, function earliestLog() {
    const page = document.querySelector('.releasePage')
    const selected = document.activeElement
    return selected.dataset.id === 'release-23' && page.textContent.includes('TeleOS for Mac') &&
      !page.querySelector('p') && selected.getBoundingClientRect().bottom <=
        document.querySelector('.releases').getBoundingClientRect().bottom + 1
  })
  await desktop.dispatch('back', true)
  assert.equal(menu.layer.focus, 'consoleLog')
  await until(contents, function lastSettingVisible() {
    const button = document.activeElement
    if (button.dataset.id !== 'consoleLog') return false
    const list = button.closest('.choices').getBoundingClientRect()
    const row = button.getBoundingClientRect()
    return row.top >= list.top - 1 && row.bottom <= list.bottom + 1 && row.bottom < innerHeight
  })
  await paint(contents, 'settingsEnd')
  await pointer(contents, function openLog() {
    const { x, y, width, height } = document.activeElement.getBoundingClientRect()
    return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) }
  })
  await changed(function reopenedLog() { return menu.layer.key === 'consoleLog' })
  await desktop.dispatch('select')
  assert.equal(menu.layer.key, 'settings')
  assert.equal(menu.layer.focus, 'consoleLog')
  await desktop.dispatch('back')
  await desktop.dispatch('help', false, true)
  await until(contents, function instructions() {
    return document.querySelectorAll('.guide dt').length === 6 && document.activeElement.dataset.id === 'back' &&
      document.querySelector('.guide dl').textContent.includes('F6') &&
      document.querySelector('.guide dl').textContent.includes('Up on the first shelf')
  })
  await paint(contents, 'help')
  await desktop.dispatch('select')
  assert.equal(menu.layer.key, 'settings')
  assert.equal(menu.layer.focus, 'help')
  await until(contents, function settingsHelp() { return document.activeElement.dataset.id === 'help' })
  await desktop.dispatch('back')
  await desktop.dispatch('back')
  await desktop.display(false)
  assert.ok(!desktop.log && desktop.live === live && live.game.suspended)
  assert.deepEqual(menu.history.records, before)
}

async function homeAtSizes(desktop) {
  const { window, contents } = desktop
  for (const [width, height] of [[850, 510], [860, 708], [910, 940], [1530, 590], [1152, 648]]) {
    window.setContentSize(width, height)
    desktop.resize()
    await read(contents, async function settledCover() {
      await new Promise(requestAnimationFrame)
      const cover = document.querySelector('.game.current')
      await Promise.allSettled(cover.getAnimations().filter(a => a.transitionProperty).map(a => a.finished))
      await new Promise(requestAnimationFrame)
    })
    const layout = await read(contents, function layout() {
      const bounds = selector => document.querySelector(selector).getBoundingClientRect()
      const card = bounds('.game')
      const next = bounds('.cover.add')
      const tools = bounds('.tools')
      const title = bounds('.heading')
      const footer = bounds('footer')
      const buttons = Array.from(document.querySelectorAll('main button:enabled')).map(node => node.getBoundingClientRect())
      const scale = Math.min(innerWidth / 1440, innerHeight / 810)
      const ring = getComputedStyle(document.querySelector('.game.current'), '::before')
      const outset = -parseFloat(ring.left)
      const step = (next.left + next.right - card.left - card.right) / 2
      return [innerWidth, innerHeight, Math.round(card.width / scale), card.top > title.bottom,
        card.bottom < tools.top, tools.bottom < footer.top, footer.bottom < innerHeight,
        outset > 9 * scale && parseFloat(ring.paddingLeft) > 4 * scale && card.left > outset &&
          card.top - outset > title.bottom && card.bottom + outset < tools.top,
        buttons.every(rect => rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight),
        Math.round(next.width / scale), Math.round(step / scale), Math.abs(card.width - card.height) < 1]
    })
    assert.deepEqual(window.getSize(), window.getContentSize(), 'Native frame included in offscreen view')
    const size = window.getContentSize()
    assert.ok(layout.slice(0, 2).every((n, i) => Math.abs(n - size[i]) <= 1),
      'Home viewport ' + layout.slice(0, 2) + ' differs from window contents ' + size)
    assert.ok(layout[0] >= 800 && layout[1] >= 440, JSON.stringify(layout))
    assert.deepEqual(layout.slice(2), [275, true, true, true, true, true, true, 264, 301, true], JSON.stringify(layout))
    const header = await read(contents, function crowdedHeader() {
      const power = { source: 'charging', percent: 100 }
      const toast = 'W'.repeat(128)
      const bounds = selector => document.querySelector(selector).getBoundingClientRect()
      try {
        const crowded = { ...state, toast, power, players: [{}, null, null, {}],
          updateNotice: '128 updates', shopNotice: 'New arrivals' }
        renderShelf(crowded)
        const observer = new MutationObserver(() => {})
        observer.observe(document.getElementById('home'), {
          childList: true, characterData: true, attributes: true, subtree: true
        })
        renderShelf(crowded)
        const quiet = observer.takeRecords().length === 0
        observer.disconnect()
        const badge = bounds('#updateBadge')
        const message = bounds('.homeMessage span')
        const status = bounds('.status')
        const line = document.querySelector('.homeMessage span')
        const lamps = [...document.querySelectorAll('.players b')]
        const clock = document.getElementById('clock')
        const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
        const now = Date.now()
        return [quiet, bounds('.brand').right < badge.left, badge.right < message.left, message.width > 0,
          message.right < status.left, status.right <= innerWidth, message.bottom < bounds('.heading').top,
          lamps.map(lamp => Number(lamp.classList.contains('connected'))).join('') === '1001',
          document.querySelector('.players').getAttribute('aria-label') === 'Controllers. Player 1, Player 4 connected',
          clock.clientWidth > 0 && [time.format(now), time.format(now - 60000)].includes(clock.textContent),
          line.textContent === toast, line.style.getPropertyValue('--fit') === '0.7',
          getComputedStyle(line).textOverflow === 'ellipsis']
      } finally { renderShelf(state) }
    })
    assert.ok(header.every(Boolean), 'Header bounds at ' + layout.slice(0, 2) + ': ' + header)
    const heading = await read(contents, function titleWidths() {
      const label = document.getElementById('title')
      const genre = document.getElementById('genre')
      const count = document.getElementById('count')
      const sample = (title, category = 'Arcade') => {
        renderShelf({ ...state, game: { ...state.game, title, genre: category, minPlayers: 1, maxPlayers: 4 } })
        return { size: parseFloat(getComputedStyle(label).fontSize), width: label.clientWidth,
          overflow: label.scrollWidth > label.clientWidth, fullText: label.textContent === title,
          separate: label.getBoundingClientRect().right < genre.getBoundingClientRect().left &&
            genre.getBoundingClientRect().right < count.getBoundingClientRect().left &&
            genre.textContent === category && genre.title === category &&
            count.getBoundingClientRect().right < innerWidth && count.textContent === '1–4 players' }
      }
      try {
        const regular = sample('Peak')
        const longest = sample('W'.repeat(80))
        // Choose a slightly overwide name for the actual local typeface.
        const letters = Math.min(80, Math.ceil(longest.width * 1.25 * 4 / sample('WWWW').width))
        const fit = sample('W'.repeat(letters))
        const mixed = sample('A Very Long Title Only a Few Characters Too Wide for the Home Screen')
        const accented = sample('Résumé '.repeat(7))
        const wide = sample('W'.repeat(Math.min(80, letters + 3)))
        const crowded = sample('Peak', '🍊'.repeat(40))
        return { regular, longest, fit, mixed, accented, wide, crowded, restored: sample('Peak') }
      } finally { renderShelf(state) }
    })
    const { regular, fit, restored, ...other } = heading
    assert.ok(Object.values(heading).every(row => row.separate && row.fullText && row.width > 0), JSON.stringify(heading))
    assert.deepEqual(regular, restored)
    assert.ok(!heading.crowded.overflow, JSON.stringify(heading))
    assert.ok(!regular.overflow && !fit.overflow && fit.size < regular.size, JSON.stringify(heading))
    for (const row of Object.values(other)) {
      if (row.overflow) assert.ok(Math.abs(row.size / regular.size - .59) < .002, JSON.stringify(heading))
    }
    if (width === 850) await paint(contents, 'smallHome')
  }
  // A subpixel difference in each track can move the last cover several
  // pixels. Compare the first visible slot at both ends of a long row.
  const { drift, reachedEnd } = await read(contents, function shelfEnds() {
    const body = document.body.classList
    const reduced = body.contains('reduced')
    const center = () => {
      const box = document.querySelector('.shelf .visible').getBoundingClientRect()
      return (box.left + box.right) / 2
    }
    try {
      body.add('reduced')
      const first = center()
      const cards = Array.from({ length: 128 }, (_, i) =>
        ({ ...state.cards[0], key: 'item' + i, title: 'Item ' + i, cover: null }))
      const add = renderShelf({ ...state, cards, focus: 'add', card: 'add', game: null })
      return { drift: Math.abs(first - center()), reachedEnd: add.classList.contains('visible') }
    } finally {
      renderShelf(state)
      body.toggle('reduced', reduced)
    }
  })
  assert.ok(reachedEnd, 'Add Game was missing at the end of the shelf')
  assert.ok(drift < .5, 'Shelf drift ' + drift + 'px')
}

async function shortcutFocus(desktop, command) {
  const { contents, menu } = desktop
  const tool = () => until(contents, function controllersButton() {
    return document.activeElement.dataset.id === 'controllers' && !document.getElementById('home').inert
  })
  keys(contents, 'C')
  await changed(function controllersKey() { return menu.layer?.key === 'controllers' })
  keys(contents, 'Escape')
  await tool()
  keys(contents, 'G')
  await changed(function libraryKey() { return menu.layer?.key === 'library' })
  keys(contents, 'Escape')
  await tool()
  keys(contents, 'Y', command)
  await changed(function statsMenu() { return menu.layer?.key === 'stats' })
  keys(contents, ',', command)
  await changed(function settingsMenu() { return menu.layer?.key === 'settings' })
  keys(contents, 'Escape')
  await changed(function restoreStats() { return menu.layer?.key === 'stats' })
  keys(contents, 'Escape')
  await tool()
  keys(contents, 'Tab')
  await until(contents, function backToGame() { return document.activeElement.dataset.id === 'game' })
}

async function homeLegends(desktop) {
  const { contents } = desktop
  await desktop.dispatch('motion')
  await desktop.dispatch('hover-full')
  await until(contents, function pointedAtDisplay() { return document.activeElement.dataset.id === 'full' })
  await desktop.dispatch('details', true)
  assert.equal(desktop.menu.layer?.key, 'details')
  await desktop.dispatch('back', true)
  await until(contents, function restoredPadShortcut() {
    return document.activeElement.dataset.id === 'settings' && document.querySelector('.tools [data-id="full"]').disabled
  })
  await desktop.dispatch('up', true)
  await desktop.dispatch('down', true)
  for (let i = 0; i < 5; i++) await desktop.dispatch('right', true)
  assert.equal(desktop.menu.focus, 'settings')
  for (let i = 0; i < 4; i++) await desktop.dispatch('left', true)
  assert.equal(desktop.menu.focus, 'controllers')
  await desktop.dispatch('down', true)
  await until(contents, function padLibrary() {
    const key = document.querySelector('[data-action="select"] kbd')
    return document.activeElement.dataset.id === 'library' && document.querySelector('.tools [data-id="full"]').disabled &&
      document.querySelector('#primary').textContent === 'Select' && key.textContent === 'A' &&
      Math.abs(key.clientWidth - key.clientHeight) < 2
  })
  await paint(contents, 'allGames')
  keys(contents, 'Tab')
  await until(contents, function restoreTool() { return document.activeElement.dataset.id === 'controllers' })
  await desktop.dispatch('up', true)
  for (let i = 0; i < desktop.menu.games.length; i++) await desktop.dispatch('right', true)
  await until(contents, function padDiscover() {
    return document.activeElement.dataset.id === 'add' && document.querySelector('#primary').textContent === 'Discover' &&
      document.activeElement.getAttribute('aria-label').includes('Discover') && document.querySelector('[data-action=details]').hidden
  })
  await desktop.dispatch('motion')
  await until(contents, function desktopAdd() {
    const key = document.querySelector('[data-action="select"] kbd')
    return document.activeElement.dataset.id === 'add' && document.querySelector('#primary').textContent === 'Add' &&
      document.activeElement.getAttribute('aria-label') === 'Add Game' &&
      key.textContent === '↵' && key.clientWidth > key.clientHeight
  })
  await desktop.dispatch('back')
  await until(contents, function gameAgain() { return document.activeElement.dataset.id === 'game' })
}

async function galleryLayout(desktop, mode) {
  const { contents, window } = desktop
  for (const [width, height] of [[850, 510], [910, 940], [1530, 590], [1152, 648]]) {
    window.setContentSize(width, height)
    desktop.resize()
    const layout = await read(contents, async function checkGallery(mode) {
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      const page = document.querySelector('.albumPage.' + mode)
      const rect = selector => page.querySelector(selector).getBoundingClientRect()
      const area = rect(mode === 'grid' ? '.photoGrid' : '.photoFrame')
      const end = rect('.albumActions').top
      const controls = [...page.querySelectorAll('button')].map(b => b.getBoundingClientRect())
      const visible = controls.every(r => r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight)
      const distinct = mode === 'grid'
        ? getComputedStyle(page.querySelector('.photoCaption')).textAlign === 'left' &&
          parseFloat(getComputedStyle(page.querySelector('.photoTile.current'), '::after').borderTopWidth) >= 2
        : rect('.mainPhoto').left > rect('[data-action="left"]').right &&
          rect('.mainPhoto').right < rect('[data-action="right"]').left &&
          rect('.filterStrip').top > area.bottom && rect('.filterStrip').bottom < end
      return [visible, area.top > rect('.titleBar').bottom, area.bottom < end, distinct]
    }, mode)
    assert.deepEqual(layout, [true, true, true, true], mode + ' ' + width + ' × ' + height + ' ' + layout)
  }
}

// Interrupt a filter preview with a failed refresh. Use the real photo
// worker again for the replacement preview and the saved copy.
async function interruptedPreview(desktop) {
  const { contents, gallery } = desktop
  const source = gallery.photos
  const delayed = Promise.withResolvers()
  const previous = gallery.large
  const id = gallery.selected.id
  let pending = false
  gallery.photos = {
    request(kind, data) {
      if (kind === 'index') throw new Error('Test scan unavailable')
      if (kind === 'preview' && !pending && data.effect === 'Twilight') {
        pending = true
        return delayed.promise
      }
      return source.request(kind, data)
    }
  }
  try {
    await desktop.dispatch('details')
    assert.ok(pending && gallery.rendering)
    await desktop.dispatch('refresh')
    await until(contents, function interrupted() {
      return document.querySelector('.photoMessage')?.textContent.includes('Refresh') &&
        !!document.querySelector('.mainPhoto[aria-busy="true"] img') &&
        !!document.querySelector('.albumActions [data-action="select"]:disabled')
    })
    assert.equal(gallery.large, previous)
  } finally {
    gallery.photos = source
    if (pending) delayed.reject(new Error('Superseded preview'))
  }
  const recovered = await waitForPhoto(gallery, id)
  await until(contents, function recovered(name) {
    return document.querySelector('.effectName')?.textContent === 'Twilight' &&
      document.querySelector('.mainPhoto[aria-busy="false"] img')?.getAttribute('src') === name &&
      !!document.querySelector('.albumActions [data-action="select"]:enabled')
  }, 4500, recovered)
  assert.ok(gallery.canSave && gallery.large !== previous)
}

async function verifyGallery(desktop, gameShot) {
  const { gallery, contents, menu } = desktop
  assert.equal(desktop.openPhotoFolder, null)
  const folders = []
  desktop.openPhotoFolder = async folder => {
    folders.push(folder)
    return ''
  }
  await desktop.dispatch('openPhotos')
  assert.equal(folders.length, 0)
  await desktop.dispatch('gallery')
  await albumReady(desktop, false)
  assert.equal(gallery.items.length, 6)
  await desktop.dispatch('openPhotos', true)
  assert.equal(folders.length, 0)
  assert.ok(await read(contents, function openFolder() {
    const folder = document.querySelector('.album [data-action="openPhotos"]')
    folder?.click()
    return folder?.getAttribute('aria-label').includes('MyPhotos')
  }))
  await changed(function folderRequested() { return folders.length === 1 })
  assert.deepEqual(folders, [desktop.storage.photoFolder()])
  await desktop.dispatch('hover-photo-0')
  await wheel(contents, 3, 50)
  await changed(function onePhoto() { return gallery.cursor === 1 })
  await wheel(contents, -50, 4)
  await changed(function firstPhoto() { return gallery.cursor === 0 })
  const index = gallery.items.findIndex(item => item.id === gameShot.id)
  assert.ok(index >= 0)
  await galleryLayout(desktop, 'grid')
  await desktop.dispatch('hover-photo-' + index)
  await paint(contents, 'album')
  const blocked = await read(desktop.live.game.contents, async function privatePhotos() {
    try { return !(await fetch('teleos-lab://home/preview-1.png')).ok } catch { return true }
  })
  assert.ok(blocked)
  await desktop.dispatch('select')
  const original = await waitForPhoto(gallery, gameShot.id)
  await until(contents, function viewer(name) {
    return document.querySelector('.mainPhoto[aria-busy="false"] img')?.getAttribute('src') === name &&
      !!document.querySelector('.photoFrame [aria-label="Previous photo"]')
  }, 4500, original)
  const details = await read(contents, function photoDetails() {
    return document.querySelector('.viewerDetail').textContent
  })
  assert.ok(details.includes(gameShot.width + ' × ' + gameShot.height))
  if (gameShot.origin.version) assert.ok(details.startsWith('v' + gameShot.origin.version))
  await paint(contents, 'photo')
  await desktop.dispatch('settings', false, true)
  await until(contents, function overGallery() { return !!document.querySelector('.settingsScreen') })
  assert.ok(desktop.live.game.suspended)
  await desktop.dispatch('back')
  await until(contents, function sameViewer() { return !!document.querySelector('.mainPhoto img') })
  assert.equal(gallery.mode, 'viewer')
  assert.equal(gallery.selected.id, gameShot.id)
  await desktop.dispatch('openPhotos')
  assert.equal(folders.length, 1)
  desktop.openPhotoFolder = null
  keys(contents, 'H')
  await until(contents, function hidden() { return !!document.querySelector('.albumPage.clean') })
  keys(contents, 'Escape')
  await changed(function labels() { return !gallery.clean && gallery.mode === 'viewer' })
  await desktop.dispatch('select')
  for (let i = 0; i < 3; i++) await desktop.dispatch('right', true)
  await filterReady(desktop, gameShot.id, 'Neon Glow', true)
  await paint(contents, 'filterPad')
  await galleryLayout(desktop, 'filters')
  await desktop.dispatch('click-filter-5')
  await filterReady(desktop, gameShot.id, 'Twilight', false)
  await paint(contents, 'filter')
  await desktop.dispatch('details')
  const before = await waitForPhoto(gallery, gameShot.id)
  await until(contents, function compare(name) {
    return document.querySelector('.effectName')?.textContent === 'Before' &&
      document.querySelector('.mainPhoto[aria-busy="false"] img')?.getAttribute('src') === name &&
      !!document.querySelector('.photoFrame [aria-label="Next filter"]') &&
      !!document.querySelector('.albumActions [data-action="select"]:disabled')
  }, 4500, before)
  await interruptedPreview(desktop)
  await desktop.dispatch('select')
  assert.equal(gallery.items.length, 7)
  assert.equal(gallery.selected.originalID, gameShot.id)
  assert.equal(gallery.selected.effect, 'Twilight')
  await changed(function copyReceipt() { return desktop.notice.visible })
  await until(desktop.notice.contents, function copySaved() {
    return document.querySelector('p')?.textContent === 'Copy saved'
  })
  const saved = await waitForPhoto(gallery, gallery.selected.id)
  await until(contents, function saved(name) {
    return document.querySelector('.viewerTitle b')?.textContent === 'Twilight copy' &&
      document.querySelector('.photoFrame [aria-busy="false"] img')?.getAttribute('src') === name
  }, 4500, saved)
  await desktop.dispatch('back', true)
  await albumReady(desktop, true)
  await paint(contents, 'albumPad')
  const source = gallery.photos
  gallery.photos = {
    request(kind, data) {
      if (kind === 'index') throw new Error('Test scan unavailable')
      return source.request(kind, data)
    }
  }
  try {
    await desktop.dispatch('refresh')
  } finally {
    gallery.photos = source
  }
  await desktop.dispatch('next', true)
  assert.equal(gallery.page, 1)
  await desktop.dispatch('previous', true)
  assert.equal(gallery.page, 0)
  await desktop.dispatch('hover-photo-1')
  assert.equal(gallery.cursor, 0)
  await desktop.dispatch('motion')
  await desktop.dispatch('hover-photo-1')
  await until(contents, function scanWarning() {
    return document.querySelectorAll('.photoTile')[1]?.classList.contains('current') &&
      document.querySelector('.albumActions .photoMessage')?.textContent.includes('Refresh')
  })
  await desktop.dispatch('back')
  assert.equal(menu.layer, undefined)
  assert.equal(gallery.media.size, 0)
}

async function verifyHomeButton(desktop) {
  const { toolbar, menu, live, window } = desktop
  const { game, view } = live
  assert.equal(window.getTitle(), menu.home.game.title)
  assert.deepEqual(view.getBounds(), desktop.bounds().game)
  assert.deepEqual(toolbar.view.getBounds(), desktop.bounds().edge)
  // Display recovery waits for multiple real frames. In an emulated guest
  // the toolbar may already have reached its ordinary auto-hide deadline.
  assert.equal(toolbar.guest, game)
  if (!toolbar.visible) {
    game.contents.sendInputEvent({ type: 'mouseMove', x: 210, y: 6 })
    await changed(function restoredEdge() { return toolbar.visible })
  }
  const bar = toolbar.contents
  await until(bar, function edge() {
    return !!document.querySelector('nav.game:not([hidden])') && !document.querySelector('#home').hidden &&
      document.querySelector('kbd').textContent.endsWith('H') && document.querySelector('#play').hidden
  })
  assert.equal(await read(bar, function isolated() {
    document.querySelector('#home').click()
    return !['consoleMenu', 'TeleOS', 'ipcRenderer', 'process', 'require'].some(key => key in window)
  }), true)
  assert.deepEqual(await read(bar, function edgeSize() { return [innerWidth, innerHeight] }),
    [desktop.bounds().edge.width, desktop.bounds().edge.height])
  await paint(bar, 'edge', toolbar.view.getBounds())
  assert.equal(menu.phase, 'playing')
  toolbar.hide()
  game.contents.sendInputEvent({ type: 'mouseMove', x: 230, y: 140 })
  await wait(45)
  assert.ok(!toolbar.visible)
  game.contents.sendInputEvent({ type: 'mouseMove', x: 230, y: 6 })
  await changed(function edgeRevealed() { return toolbar.visible })
  await pointer(bar, function home() { return { x: Math.floor(innerWidth / 2), y: 20 } })
  await changed(function suspended() { return menu.phase === 'home' && game.suspended && !toolbar.visible })
  assert.equal(window.getTitle(), 'TeleOS Universal')
  await desktop.dispatch('home')
  await until(game.contents, function resumed() { return !TeleOS.suspended })
}

async function verifyLogRetry(desktop) {
  const { contents, live, log, menu, toolbar } = desktop
  const old = log.reader
  const session = old.contents.session
  old.failed()
  assert.ok(old.closed && !desktop.log && !toolbar.visible)
  assert.equal(menu.layer.key, 'logError')
  await until(contents, function tryAgain() {
    return document.activeElement.dataset.id === 'log' && document.activeElement.textContent.includes('Try Again') &&
      document.querySelector('#layer [data-id="play"]')?.textContent.includes('Resume')
  })
  keys(contents, 'Tab')
  await until(contents, function skipLog() { return document.activeElement.dataset.id === 'play' })
  keys(contents, 'Tab', ['shift'])
  await until(contents, function retryLog() { return document.activeElement.dataset.id === 'log' })
  assert.ok(desktop.menus.main.getMenuItemById('refresh').enabled)
  await desktop.dispatch('refresh', false, true)
  const reader = desktop.log.reader
  assert.notEqual(reader.contents.session, session)
  assert.equal(reader.contents.session.isPersistent(), false)
  assert.equal(desktop.live, live)
  assert.ok(live.game.suspended)
  log.handlers.failure()
  assert.equal(desktop.log?.reader, reader)
  assert.equal(menu.layer.focus, 'log')
}

async function verifyLogBar(desktop) {
  const { toolbar, log } = desktop
  const reader = log.reader
  assert.equal(log.view.getBounds().y, toolbar.view.getBounds().height)
  const bar = toolbar.contents
  await until(bar, function logControls() {
    return !!document.querySelector('nav.reader:not([hidden])') && document.querySelector('span').hidden &&
      document.querySelector('#play').textContent.includes('Resume') && document.querySelector('#back').hidden
  })
  assert.deepEqual(await read(bar, function barSize() { return [innerWidth, innerHeight] }),
    [desktop.bounds().reader.width, desktop.bounds().reader.height])
  await paint(bar, 'reader', toolbar.view.getBounds())
  keys(reader.contents, 'F6')
  await until(bar, function logHome() {
    return document.querySelector('nav').getAttribute('aria-label') === 'Developer Log controls' &&
      document.activeElement.id === 'home' && document.getElementById('play').getAttribute('aria-label') === 'Resume'
  })
  keys(bar, 'Tab')
  await until(bar, function logReload() { return document.activeElement.id === 'reload' })
  keys(bar, 'Tab')
  await until(bar, function logResume() { return document.activeElement.id === 'play' })
  keys(bar, 'F6', ['shift'])
  await until(bar, function leftToolbar() { return document.activeElement === document.body })
  await pointer(reader.contents, function historyEntry() {
    window.beforeReload = true
    const link = document.createElement('a')
    link.href = '#local-check'
    link.textContent = 'Local history check'
    document.body.prepend(link)
    link.scrollIntoView({ block: 'center', behavior: 'instant' })
    const rect = link.getBoundingClientRect()
    return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
  })
  await until(reader.contents, function followed() { return location.hash === '#local-check' })
  assert.equal(reader.contents.navigationHistory.canGoBack(), true)
  await until(bar, function hasHistory() { return !document.querySelector('#back').hidden })
  await pointer(bar, function back() {
    const rect = document.getElementById('back').getBoundingClientRect()
    return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
  })
  await until(reader.contents, function previous() { return window.beforeReload && !location.hash })
  await until(bar, function top() { return document.getElementById('back').hidden &&
    document.activeElement === document.body })
  await pointer(bar, function reload() {
    const rect = document.getElementById('reload').getBoundingClientRect()
    return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
  })
  await until(reader.contents, function reloaded() { return !window.beforeReload && document.readyState === 'complete' })
  await until(bar, function afterReload() { return document.activeElement === document.body })
  await pointer(bar, function home() {
    const rect = document.getElementById('home').getBoundingClientRect()
    return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
  })
  await changed(function dismissed() { return !desktop.log })
}

// Send the same display callbacks as a window manager, including an
// aborted transition. The system window itself stays offscreen.
async function displaySequence(desktop, game, suspended) {
  for (const [full, changing] of [[false, true], [false, false], // cancelled
    [false, true], [true, false], [true, true], [false, false]]) {
    await desktop.display(full, changing)
    assert.equal(desktop.live.game, game)
    assert.equal(desktop.transitioning, changing)
    if (changing) assert.equal(desktop.captureTarget(), undefined)
    assert.deepEqual(await read(game.contents, function state() {
      return [TeleOS.suspended, TeleOS.fullscreen]
    }), [suspended, full || changing])
  }
}

async function verifyShelf(desktop) {
  const { menu, contents, storage } = desktop
  const home = process.env.TELEOS_PROBE_HOME
  assert.equal(app.getPath('temp'), home)
  assert.equal(app.getPath('sessionData'), path.join(home, 'console-v1', 'games'))
  assert.equal(contents.session.isPersistent(), false)
  assert.equal(contents.isOffscreen(), true)
  const themed = menu.view().theme
  await until(contents, function rendered() { return !document.getElementById('home').hidden })
  assert.deepEqual(await read(contents, function isolated() {
    const globals = ['process', 'Buffer', 'module', 'hostProbe', 'TeleOS', '__teleos', 'ipcRenderer', 'require']
    return [globals.every(key => !(key in window)), Object.keys(consoleMenu).sort().join(' '),
      window.open('about:blank') === null, document.querySelectorAll('.tools button').length,
      document.body.classList.contains('themed')]
  }), [true, 'press reviewAddress start', true, 6, themed])
  if (menu.mac) {
    await until(contents, function welcome() {
      return document.querySelector('#home').inert && document.activeElement.dataset.id === 'continue'
    })
    keys(contents, 'Return')
    await changed(function edition() { return storage.values.edition === 'universal' })
  }
  await until(contents, function shelf() {
    return !document.querySelector('#home').inert && document.activeElement.dataset.id === 'game'
  })
  return themed
}

// The independent library session starts at a real first launch. Recreate
// the accessible shop and four-player setup via Settings and the SDL helper.
async function libraryStart(desktop) {
  const { menu, controllers, contents } = desktop
  assert.equal(await verifyShelf(desktop), true)
  assert.equal(menu.home.game.id, 'teleos.comet-run')
  assert.equal(controllers.mode, 'virtual')
  for (const key of ['settings', 'click-category-accessibility', 'click-reduced', 'home']) {
    await desktop.dispatch(key)
  }
  assert.ok(menu.settings.reduced)
  for (const key of [2, 1, 5, 4]) controllers.service.simulate('attach', key, { switchLayout: key === 2 })
  await until(contents, function seated() {
    return document.body.classList.contains('reduced') && document.querySelectorAll('.players b.connected').length === 4
  })
  assert.equal(controllers.hub.devices.size, 4)
  assert.ok(controllers.hub.players[0].switchLayout)
}

async function verifyConsole(desktop, stage) {
  const { menu, contents, storage } = desktop
  const themed = await verifyShelf(desktop)
  const mac = menu.mac
  const command = [mac ? 'meta' : 'control']
  stage('layout')
  await require('./accessibility.cjs').homeFocus(contents, keys)
  await homeAtSizes(desktop)
  const images = await verifyArtwork(desktop)
  const { menus } = desktop
  assert.equal(menus.main.getMenuItemById('close').enabled, false)
  assert.equal(menus.launcher.getMenuItemById('play-' + menu.home.game.id).enabled, true)
  menus.main.getMenuItemById('refresh').click()
  await changed(function libraryMenu() { return menu.layer?.key === 'library' })
  desktop.toast('')
  await desktop.dispatch('back')
  await paint(contents, 'home')
  await accessibleHome(contents, 'home', menu.home.game.title)
  await quietHeader(desktop)
  await homeMotion(contents, themed)
  stage('receipts')
  await homeReceipts(desktop)
  await contrast(contents, 'Home')
  await homeLegends(desktop)
  await shortcutFocus(desktop, command)
  await verifyCoverMenu(desktop)
  await verifyPower(desktop)
  await desktop.dispatch('gallery')
  await until(contents, function noScreenshots() {
    return document.querySelector('.noPhotos h3')?.textContent === 'Your screenshots will appear here' &&
      !document.querySelector('.photoTile') && !document.querySelector('.photoCount')
  })
  await paint(contents, 'emptyGallery')
  const interrupted = desktop.dispatch('capture')
  assert.equal(desktop.capture.pending.size, 1)
  await desktop.dispatch('back')
  assert.equal(await interrupted, undefined)
  assert.equal((await desktop.photos.request('index')).photos.length, 0)
  assert.equal(contents.ipc.listenerCount('console:painted'), 0)
  // The interrupted capture returns before Home has necessarily rendered.
  // Wait for that navigation before testing a fresh keyboard capture.
  await until(contents, function homeAfterCancel(navigation) {
    return state?.foreground && state.navigation === navigation &&
      document.activeElement.dataset.id === 'gallery' && !document.querySelector('#home').inert
  }, 4500, desktop.navigation)
  const powerAPI = await read(contents, function powerSupport() {
    return typeof navigator.getBattery === 'function'
  })
  keys(contents, 'S', [...command, 'shift'])
  await changed(function receipt() { return desktop.notice.visible })
  const { photos: [homeShot] } = await desktop.photos.request('index')
  assert.equal(homeShot?.origin.screen, 'Home', 'No Home capture')
  assert.equal(contents.ipc.listenerCount('console:painted'), 0)
  const { notice } = desktop
  assert.equal(notice.inline ? notice.parent.isVisible() : notice.surface.isVisible(), false)
  await until(desktop.notice.contents, function receiptText() {
    const canvas = document.querySelector('canvas:not([hidden])')
    if (!canvas || !canvas.width || !canvas.height || canvas.width > 174 || canvas.height > 104) return false
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    return document.querySelector('p').textContent === 'Screenshot saved' && data.some(n => n !== 0) &&
      !('consoleMenu' in window) && !('showNotice' in window)
  })
  const card = desktop.notice.surface.getBounds()
  const frame = desktop.window.getContentBounds()
  if (notice.inline) frame.x = frame.y = 0
  const scale = Math.min(frame.width / 1440, frame.height / 810)
  assert.equal(card.width, Math.round(350 * scale))
  assert.equal(card.height, Math.round(78 * scale))
  assert.ok(Math.abs(card.x - frame.x - 28 * scale) <= 1 && Math.abs(card.y - frame.y - 26 * scale) <= 1)
  await snapshot(desktop.notice.contents, 'captureNotice')
  if (notice.inline) {
    assert.equal(notice.surface.getVisible(), true)
    assert.ok(desktop.window.contentView.children.includes(notice.surface))
    notice.avoid({ type: 'mouseMove' })
    notice.avoid({ type: 'mouseMove' })
    assert.equal(notice.surface.getBounds().y, frame.height - card.y - card.height)
  }
  await changed(function receiptCleared() { return !desktop.notice.visible })
  if (notice.inline) assert.equal(notice.surface.getVisible(), false)
  await until(desktop.notice.contents, function emptyReceipt() {
    const canvas = document.querySelector('canvas')
    return canvas.hidden && !canvas.width && !canvas.height && !document.querySelector('p').textContent
  })
  keys(contents, 'Down')
  keys(contents, 'Right')
  keys(contents, 'Down')
  await until(contents, function library() { return document.activeElement.dataset.id === 'library' })
  keys(contents, 'Escape')
  await until(contents, function lastShortcut() { return document.activeElement.dataset.id === 'gallery' })
  keys(contents, 'Up')
  keys(contents, 'I')
  await until(contents, function details() {
    return document.activeElement.dataset.id === 'play' && document.querySelector('#home').inert &&
      document.activeElement.querySelector('.name')?.textContent === 'Play Game' &&
      document.querySelector('.gameHeading .gameUpdate')?.textContent === 'Unread update' &&
      document.querySelector('.gameHeading .gameNew')?.textContent.includes('Never played') &&
      document.querySelector('.gameHeading .gameRelease')?.textContent.startsWith('v')
  })
  await paint(contents, 'details')
  await accessibleHome(contents, 'details', menu.home.game.title)
  assert.equal((await desktop.dispatch('capture'))?.origin.screen, 'Game Details')
  keys(contents, 'Escape')
  await until(contents, function dismissed() { return document.querySelector('#layer').hidden })
  stage('settings')
  await desktop.dispatch('settings')
  await until(contents, function settingsRail() { return document.activeElement.dataset.id === 'category-sound' })
  await paint(contents, 'settings')
  await require('./settings.cjs').verifySettings(desktop, { paint, pointer, keys })
  await require('./compatibility.cjs').verifyCompatibility(desktop, { changed, keys, paint })
  keys(contents, 'Right')
  await until(contents, function settings() { return document.activeElement.dataset.id === 'music' })
  assert.deepEqual(menu.settings, { music: 2, previousVolume: 2, chimes: true, haptics: true, lights: true,
    tvScale: true, fullAtLaunch: false, reduced: false })
  assert.equal(await read(contents, function settingsRows() {
    return Array.from(document.querySelectorAll('.choice')).every(node =>
      node.querySelector('svg') && node.querySelector('.name').scrollWidth <= node.querySelector('.name').clientWidth &&
      node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight + 1)
  }), true)
  await accessibleHome(contents, 'settings', 'Settings')
  await contrast(contents, 'Settings')
  for (const [name, expected] of [['Louder', 3], ['Quieter', 2]]) {
    await pointer(contents, function adjust(name) {
      const step = document.querySelector('.volumeStep[aria-label="' + name + '"]')
      const { x, y, width, height } = step.getBoundingClientRect()
      return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) }
    }, name)
    await changed(function adjusted() { return storage.values.settings?.music === expected })
    assert.deepEqual(await read(contents, async function level() {
      await new Promise(requestAnimationFrame)
      const button = document.activeElement
      return [button.dataset.id, button.getAttribute('aria-label'), document.querySelector('.volumeRow .value').textContent]
    }), ['music', 'Home music, ' + expected + ' / 5', expected + ' / 5'])
  }
  await desktop.dispatch('down')
  await desktop.dispatch('right')
  assert.equal(menu.layer.focus, 'chimes')
  await desktop.dispatch('up')
  keys(contents, 'Left')
  await changed(function volume() { return storage.values.settings?.music === 1 })
  stage('keys')
  await verifyShortcuts(desktop, command)
  await desktop.dispatch('click-category-accessibility')
  await desktop.dispatch('click-reduced')
  await until(contents, function still() {
    return document.body.classList.contains('reduced') &&
      document.getAnimations().every(animation => animation.playState !== 'running')
  })
  await desktop.dispatch('back')
  await desktop.dispatch('back')
  await until(contents, function reducedHome() {
    const cover = document.querySelector('.cover.new.current')
    return !document.body.classList.contains('paused') && document.body.classList.contains('reduced') &&
      !document.querySelector('#stars').clientHeight && !document.querySelector('.halo').clientHeight &&
      getComputedStyle(cover, '::after').opacity === '0.76' && !document.getAnimations().length
  })
  stage('music')
  const { verifyMusic } = require('./menu-music.cjs')
  const { shops, music } = await verifyMusic(contents, themed, async (checkTrack, homeTrack) => {
    for (const [level, label] of [[0, 'Play Home music'], [1, 'Mute Home music']]) {
      await pointer(contents, function speaker() {
        const { x, y, width, height } = document.getElementById('volumeButton').getBoundingClientRect()
        return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) }
      })
      await changed(function volumeRestored() { return storage.values.settings.music === level })
      await until(contents, level ? function audible() {
        return document.querySelector('#volumeButton use').getAttribute('href') === '#volume'
      } : function muted() {
        return document.querySelector('#volumeButton use').getAttribute('href') === '#muted'
      })
      assert.equal(await read(contents, function speakerLabel() {
        return document.getElementById('volumeButton').getAttribute('aria-label')
      }), label)
      await checkTrack(level ? homeTrack : null)
    }
    const result = await require('./shops.cjs').verifyShops(desktop, { keys, paint, changed, pointer, checkTrack })
    assert.equal(await desktop.dispatch('capture'), undefined)
    return result
  })
  await until(contents, function returned() { return document.activeElement.dataset.id === 'game' })

  stage('launch')
  // No first play for an interrupted launch, even if loading completes.
  for (const command of ['back', 'home']) {
    const cancelled = desktop.dispatch('select')
    assert.equal(menu.phase, 'loading')
    const interrupted = desktop.live.game
    await desktop.dispatch(command)
    await cancelled
    assert.ok(interrupted.contents.isDestroyed())
    assert.equal(desktop.live, null)
    assert.equal(menu.phase, 'home')
    assert.equal(menu.history.playing, null)
    assert.ok(menu.view().status.unplayed)
  }
  const loading = desktop.dispatch('select')
  // Inject only the trusted count into this hidden launch. Native save tests
  // exercise the commit separately, keeping this game's six files empty.
  const migration = !!desktop.live.game.saves
  if (migration) {
    desktop.live.game.callbacks.saveImported(3)
    assert.notEqual(desktop.notice.currentKind, 'save')
  }
  await desktop.background()
  await loading
  assert.equal(contents.isAudioMuted(), true)
  assert.ok(desktop.toolbar.contents.isAudioMuted())
  assert.equal(menu.phase, 'home')
  assert.equal(menu.suspended, true, 'Launch did not suspend on lost focus')
  assert.equal(menu.view().status.unplayed, true, 'Background load counted as play')
  assert.equal(menu.history.playing, null)
  desktop.active = true
  desktop.present()
  const { game } = desktop.live
  assert.equal(contents.isAudioMuted(), false)
  assert.equal(game.contents.isAudioMuted(), true)
  assert.equal(menu.history.playing, null)
  assert.ok(game.suspended && game.contents.session.isPersistent())
  assert.notEqual(game.contents.session, contents.session)
  await desktop.dispatch('power')
  assert.equal(menu.layer.key, 'power')
  await desktop.display(false, true)
  assert.equal(menu.layer, undefined)
  await until(contents, function disabledPower() { return document.querySelector('.power').disabled })
  assert.equal(desktop.captureTarget(), undefined)
  assert.equal(desktop.menus.main.getMenuItemById('home').enabled, false)
  await desktop.dispatch('select')
  assert.equal(menu.phase, 'home')
  assert.equal(await read(game.contents, function changing() { return TeleOS.suspended && TeleOS.fullscreen }), true)
  await desktop.display(true)
  await until(contents, function visiblePower() {
    const button = document.querySelector('.power')
    return !button.disabled && button.clientWidth > 0 && button.title.includes('Power Off')
  })
  assert.deepEqual(await read(game.contents, function mode() {
    return [typeof consoleMenu, TeleOS.suspended, TeleOS.fullscreen]
  }), ['undefined', true, true])
  await desktop.display(true, true)
  assert.equal(await read(game.contents, function leaving() { return TeleOS.suspended && TeleOS.fullscreen }), true)
  await desktop.display(false)
  assert.equal(await read(game.contents, function normal() { return TeleOS.suspended && !TeleOS.fullscreen }), true)
  await displaySequence(desktop, game, true)
  await until(contents, function resumedLabel() {
    return document.getElementById('primary').textContent === 'Resume' && !document.querySelector('.power').disabled
  })
  if (migration) {
    // The game requested its list during page parsing. A background launch
    // must keep that request pending, without adopting or returning BUSY.
    assert.equal(desktop.progress.open().run({op:'snapshot', id:game.metadata.id}), null)
    assert.equal(await read(game.contents, function opening() {
      return document.body.hasAttribute('aria-busy')
    }), true)
    assert.notEqual(desktop.notice.currentKind, 'save')
    await desktop.display(true)
  }
  await homeClick(desktop, '.game', 0, 'left')
  await changed(function playing() { return menu.phase === 'playing' && !game.suspended })
  if (migration) {
    await changed(function imported() { return notice.visible && notice.currentKind === 'save' })
    await require('./saves.cjs').verifyImportNotice(desktop)
    await desktop.display(false)
  }
  assert.equal(menu.view().status.unplayed, false)
  assert.equal(contents.isAudioMuted(), true)
  assert.equal(game.contents.isAudioMuted(), false)
  assert.equal(desktop.toolbar.contents.isAudioMuted(), false)
  await until(game.contents, function awake() { return !TeleOS.suspended && !TeleOS.fullscreen })
  await displaySequence(desktop, game, false)
  await desktop.withSheet(async () => {
    const before = summary(menu.history.entry(menu.home.game)).total
    assert.equal(desktop.menus.main.getMenuItemById('home').enabled, false)
    assert.equal(desktop.menus.main.getMenuItemById('capture').enabled, false)
    assert.equal(desktop.controllers.hub.active, false)
    assert.equal(desktop.captureTarget(), undefined)
    assert.equal(await desktop.withSheet(async () => true), undefined)
    await desktop.dispatch('home')
    await desktop.dispatch('capture', true)
    assert.equal(menu.phase, 'playing')
    await wait(60)
    menu.history.checkpoint()
    assert.equal(summary(menu.history.entry(menu.home.game)).total, before)
  })
  assert.ok(!desktop.sheetOpen && !menu.history.playing.interrupted)
  assert.equal(desktop.menus.main.getMenuItemById('home').enabled, true)
  // Verify the automatic reveal synchronously when the sheet closes.
  assert.ok(desktop.toolbar.visible && desktop.toolbar.guest === game)
  stage('displays')
  const displayRecovery = await require('./displays.cjs').verifyDisplays(desktop)
  await verifyHomeButton(desktop)
  const comet = game.metadata.id === 'teleos.comet-run'
  if (comet) await require('./comet.cjs').startFlight(game)
  else await wait(320)
  stage('capture')
  const gameShot = await desktop.dispatch('capture')
  assert.equal(gameShot?.origin.gameID, menu.home.game.id, 'Missing live capture')
  assert.equal(gameShot.origin.version ?? null, menu.home.game.version ?? null)
  assert.equal(await read(game.contents, function controllers() {
    window.consoleCheck = performance.timeOrigin
    TeleOS.showControllers()
    return true
  }), true)
  await changed(function controllers() { return menu.layer?.key === 'controllers' })
  assert.ok(game.suspended)
  assert.equal(game.contents.isAudioMuted(), true)
  assert.equal(menus.main.getMenuItemById('close').enabled, true)
  assert.equal(menus.launcher.getMenuItemById('resume').enabled, true)
  if (comet) {
    // Home can show Controllers while the final save is still in flight.
    // Observe that same drain, with its original deadline, before checking
    // the live document and the committed slot independently.
    assert.ok(game.saves.frozen && game.saves.draining)
    await game.saves.draining
    assert.equal(game.saves.lastFailure, undefined)
    await until(game.contents, function checkpointed() {
      if (TeleOS.saves?.version !== 1 || !TeleOS.suspended ||
          localStorage.getItem(Circuit.slotKey(0)) !== null) return false
      const { live } = JSON.parse(window.__teleos.saveCheckpoint()).request.payload
      return live.t >= 1 && live.trace.lanes.length >= 6 && live.trace.lanes.length === live.trace.scores.length
    })
    const snapshot = desktop.progress.open().run({op:'snapshot', id:game.metadata.id})
    assert.ok(!snapshot.warning)
    assert.ok(snapshot.slots[0].record)
    assert.ok(snapshot.activeBytes > 0)
  }
  const time = () => summary(menu.history.entry(menu.home.game)).total
  const elapsed = time()
  assert.ok(elapsed > 0)
  await desktop.dispatch('back')
  await until(contents, function suspended() {
    return !document.querySelector('.suspended').hidden && !document.querySelector('.game').classList.contains('new')
  })
  await paint(contents, 'paused')
  await accessibleHome(contents, 'paused', menu.home.game.title)
  const pausedShot = await desktop.dispatch('capture')
  assert.equal(pausedShot.origin.source, 'TeleOS')
  assert.equal(pausedShot.origin.gameID, undefined)
  await desktop.dispatch('stats')
  await until(contents, function month() {
    return document.querySelectorAll('.date').length === 42 && document.activeElement.matches('.date.current')
  })
  assert.equal(menu.view().panel.calendar.activeDays, 1)
  await paint(contents, 'stats')
  await contrast(contents, 'Stats')
  assert.equal((await desktop.dispatch('capture'))?.origin.screen, 'Play Stats')
  await desktop.dispatch('back')
  await desktop.dispatch('library')
  await desktop.dispatch('select')
  await until(contents, function actionHeading() {
    return document.activeElement.dataset.id === 'play' &&
      document.querySelector('.gameLast')?.textContent.startsWith('Last played ') &&
      document.querySelector('[data-id="go"] .padDetail')?.textContent === 'Select the cover on Home' &&
      !document.querySelector('.gameUpdate, .gameNew')
  })
  await paint(contents, 'libraryActions')
  stage('log')
  await desktop.dispatch('log', false, true)
  assert.ok(desktop.log.reader)
  await verifyLogRetry(desktop)
  assert.ok(menus.main.getMenuItemById('refresh').label.startsWith('Reload Developer Log'))
  await until(desktop.log.reader.contents, async function documentReady() {
    await new Promise(requestAnimationFrame)
    return document.readyState === 'complete'
  })
  await changed(function readerAvailable() { return !!desktop.captureTarget() })
  const logShot = await desktop.dispatch('capture')
  assert.equal(logShot?.origin.screen, 'Developer Log')
  assert.deepEqual([logShot.width, logShot.height], [homeShot.width, homeShot.height])
  assert.equal(desktop.log.reader.contents.session.isPersistent(), false)
  assert.equal(await read(desktop.log.reader.contents, function noMenu() {
    return !('consoleMenu' in window) && !('TeleOS' in window)
  }), true)
  await verifyLogBar(desktop)
  assert.equal(menu.layer.key, 'libraryGame')
  assert.equal(menu.layer.focus, 'log')
  assert.equal(time(), elapsed)
  await desktop.dispatch('home')
  stage('gallery')
  await verifyGallery(desktop, gameShot)
  await guide(desktop)
  assert.equal(time(), elapsed)
  await desktop.dispatch('log')
  await until(desktop.toolbar.contents, function canPlay() {
    return !document.querySelector('#play').hidden && document.querySelector('span').hidden
  })
  stage('resume')
  await pointer(desktop.toolbar.contents, function playFromLog() {
    const rect = document.getElementById('play').getBoundingClientRect()
    return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
  })
  await changed(function playingAgain() { return !desktop.log && !game.suspended })
  assert.equal(desktop.live.game, game)
  assert.equal(await read(game.contents, function sameDocument() {
    return window.consoleCheck === performance.timeOrigin && !TeleOS.suspended
  }), true)
  if (comet) {
    assert.equal(await read(game.contents, function inRace() { return document.body.dataset.page }), 'flight')
    await wait(200)
  }
  keys(game.contents, 'Return', command)
  await changed(function homeShortcut() { return menu.phase === 'home' && game.suspended })
  await desktop.dispatch('home')
  assert.equal(menu.phase, 'playing')
  if (game.metadata.id === 'example.bench') {
    const pulse = () => read(game.contents, function signal() {
      document.getElementById('pulse').click()
      return document.getElementById('event').value
    })
    assert.equal(await pulse(), 'Pulse 1')
    assert.equal(await pulse(), 'Pulse 2')
    await desktop.dispatch('home')
    assert.ok(menu.phase === 'home' && game.suspended && desktop.live.game === game)
    await desktop.dispatch('select')
    assert.ok(menu.phase === 'playing' && !game.suspended && desktop.live.game === game)
    assert.equal(await pulse(), 'Pulse 3')
  }
  await desktop.requestQuit()
  assert.ok(game.suspended)
  assert.equal(menu.layer.key, 'quit')
  assert.equal(menu.layer.focus, 'back')
  await desktop.dispatch('right', true)
  assert.equal(menu.layer.focus, 'back')
  await desktop.dispatch('select')
  assert.equal(game.closing, false)
  await desktop.dispatch('details', true)
  assert.equal(menu.layer?.key, 'details')
  await desktop.dispatch('down', true)
  assert.equal(menu.layer.focus, 'close')
  await desktop.dispatch('select', true)
  assert.equal(menu.layer.key, 'confirmClose')
  assert.equal(menu.layer.focus, 'back')
  await desktop.dispatch('select', true)
  await until(contents, function stillOnHome() {
    return document.activeElement.dataset.id === 'game' && document.getElementById('layer').hidden
  })
  assert.ok(desktop.live.game === game && game.suspended && !game.closing)
  await desktop.dispatch('motion')
  const close = (await coverMenu(desktop)).getMenuItemById('close')
  assert.ok(close.enabled)
  close.click()
  await changed(function cancelFirst() { return menu.layer?.key === 'confirmClose' && menu.layer.focus === 'back' })
  await desktop.dispatch('right')
  assert.equal(menu.layer.focus, 'back')
  await desktop.dispatch('select')
  assert.ok(game.suspended && !game.closing)
  await desktop.dispatch('close')
  assert.equal(menu.layer.key, 'confirmClose')
  assert.equal(menu.layer.focus, 'back')
  // An assistive tool can move DOM focus independently of arrow navigation.
  // First move back to Cancel with the host poised on Close, then reverse it.
  await desktop.dispatch('down')
  await until(contents, function closeSelected() {
    return document.activeElement.matches('#layer [data-id=confirmClose].current')
  })
  await focusControl(contents, '#layer .choice[data-id=back]')
  await changed(function backHighlighted() { return menu.layer.focus === 'back' })
  await until(contents, function backInSync() {
    return document.activeElement.matches('.choice.current[data-id=back][aria-current=true]')
  })
  keys(contents, 'Return')
  await changed(function dismissedClose() { return !menu.layer })
  assert.ok(game.suspended && !game.closing && desktop.live?.game === game)
  await desktop.dispatch('close')
  await until(contents, function selectedCancel() {
    return document.activeElement.matches('#layer .choice[data-id=back].current') &&
      !!document.querySelector('#layer [data-id=confirmClose]')
  })
  await focusControl(contents, '#layer [data-id=confirmClose]')
  await changed(function closeHighlighted() { return menu.layer.focus === 'confirmClose' })
  await until(contents, function closeInSync() {
    return document.activeElement.matches('.choice.current[data-id=confirmClose][aria-current=true]')
  })
  // The title bar's Close is a direct Cancel action outside the row list.
  assert.equal(await read(contents, function titleClose() {
    const dismiss = document.querySelector('#layer .dismiss')
    dismiss.focus()
    return document.activeElement === dismiss
  }), true)
  assert.equal(menu.layer.focus, 'confirmClose')
  keys(contents, 'Return')
  await changed(function safeTitleClose() { return !menu.layer })
  assert.ok(game.suspended && !game.closing && desktop.live?.game === game)
  await desktop.dispatch('close')
  await desktop.dispatch('down')
  await until(contents, function finalClose() {
    return document.activeElement.matches('#layer [data-id=confirmClose].current')
  })
  keys(contents, 'Space')
  await changed(function userClosedGame() { return !desktop.live && menu.phase === 'home' })
  assert.ok(game.contents.isDestroyed())
  assert.equal(menu.phase, 'home')
  assert.equal(desktop.live, null)
  await require('./saves.cjs').verifySaves(desktop,paint,comet,game.saves)
  const personalAxis = await require('./profiles.cjs').verifyProfiles(desktop, paint)
  const simulatedPairing = await require('./paired.cjs').verifyPaired(desktop, { paint, changed })
  return { temporaryRoot: true, simulatedPairing, isolated: true, home: true, layout: true, guide: true, navigation: true,
    signalBench: game.metadata.id === 'example.bench', saveData: true, compatibility: true,
    runtime: { arch: process.arch, electron: process.versions.electron },
    accessibilityTree: true, homeFocus: true, simulatedContrast: true, coverMenu: true, homeMotion: true, homeHeader: true,
    menuFocus: true, volumeControls: true, shortcutEditing: true,
    resume: true, displaySequence: true, profiles: true, personalAxis, interruptedLaunch: true, audioFocus: true,
    desktopMenus: true, keyboardNavigation: true,
    confirm: true, reader: true, toolbar: true, stats: true, theme: themed, ...shops, edition: storage.values.edition || 'native',
    id: menu.home.game.id, images, music, liveFlight: comet, photos: true, syntheticPower: true, powerAPI,
    nativePower: desktop.power.nativeStatus, displayRecovery }
}
function verifyInstall(desktop) {
  return require('./install.cjs').verifyInstall(desktop, { keys, paint, changed, coverMenu })
}

async function verifyLocalGames(desktop) {
  const starter = await require('./starter.cjs').verifyStarter(desktop, { keys, paint })
  const local = await require('./local-games.cjs').verifyLocalGames(desktop, { keys, paint })
  return { ...starter, ...local }
}

function verifyStatistics(desktop) {
  return require('./statistics.cjs').verifyStatistics(desktop, { keys, paint, pointer, changed })
}

function verifyManagement(desktop, stage) {
  return require('./shop-management.cjs').verifyManagement(desktop, paint, keys, stage)
}

function verifyUpdates(desktop) {
  return require('./updates.cjs').verifyUpdates(desktop, { paint, changed, pointer })
}

function verifyRepository(desktop) {
  return require('./repository.cjs').verifyRepository(desktop, { paint, changed, pointer, keys })
}

function verifyPublicShop(desktop) {
  return require('./public-shop.cjs').verifyPublicShop(desktop, { paint, changed, keys })
}

function verifyCatalog(desktop) {
  return require('./catalog.cjs').verifyCatalog(desktop, paint, keys, changed)
}

// Last check. Confirm against the disposable game installed from the test
// shop. Exercise real game close, renderer retirement and window teardown.
async function verifyShutdown(desktop, stage, windowExit) {
  const { menu, controllers, contents, window } = desktop
  const send = key => desktop.dispatch(key)
  assert.ok(desktop.smoke && !desktop.live && !menu.layer && !menu.full)
  stage('shutdownGame')
  menu.shelf('sample.planets')
  assert.equal(menu.home.game.id, 'sample.planets')
  await send('select')
  if (!desktop.library.channels.mark) {
    assert.equal(menu.layer.key, 'gameAccess')
    await send('click-' + menu.layer.offline)
  }
  const { game } = desktop.live
  const trace = []
  game.contents.on('console-message', event => {
    if (event.message === 'shutdown-close' || event.message === 'shutdown-hidden') trace.push(event.message)
  })
  await read(game.contents, function watchEnd() {
    addEventListener('teleos:close', () => console.log('shutdown-close'), { once: true })
    addEventListener('pagehide', () => console.log('shutdown-hidden'), { once: true })
  })
  await send('power')
  assert.equal(menu.phase, 'playing')
  await send('home')
  await desktop.display(true)
  await desktop.dispatch('up', true)
  assert.equal(menu.focus, 'power')
  await desktop.dispatch('select', true)
  assert.match(menu.view().panel.text, /try to disconnect supported controllers/)
  await desktop.dispatch('select', true)
  assert.equal(menu.layer.focus, 'back')
  await wait(330)
  await desktop.dispatch('select', true)
  assert.ok(!menu.layer && !game.closing)
  await desktop.dispatch('down', true)
  await desktop.display(false)
  await send('settings')
  await send('power')
  assert.equal(menu.layer.key, 'settings')
  await send('back')
  await desktop.withSheet(async () => { await send('power') })
  assert.ok(!menu.layer)
  stage('shutdownPrompt')
  await homeClick(desktop, '.power', 0, 'left')
  await changed(function powerConfirmation() { return menu.layer?.key === 'power' })
  assert.equal(menu.layer.focus, 'back')
  if (controllers.mode === 'virtual') {
    // The seat check disconnected pad 3 to admit a waiting controller.
    // Reattach it now so both seated and waiting inputs are represented.
    assert.equal(controllers.hub.devices.size, 4)
    controllers.service.simulate('attach', 3)
    await changed(function waitingAgain() { return controllers.hub.seats.waiting.length === 1 })
    assert.equal(controllers.hub.devices.size, 5)
    desktop.toast('')
  }
  assert.doesNotMatch(menu.view().panel.text, /disconnect/)
  if (windowExit) await paint(contents, 'power')
  await desktop.dispatch('down', true)
  assert.equal(menu.layer.focus, menu.layer.action)
  await send('back')
  assert.ok(!menu.layer && game.suspended)
  keys(contents, 'P')
  await changed(function keyboardPower() { return menu.layer?.key === 'power' })
  await send('down')
  const previous = menu.layer
  await desktop.display(false, true)
  await desktop.display(false)
  await desktop.powerOff(previous)
  assert.ok(!menu.layer && !game.closing)
  window.close()
  await changed(function closeRequest() { return menu.layer?.key === 'quit' })
  assert.equal(menu.layer.focus, 'back')
  assert.doesNotMatch(menu.view().panel.text, /disconnect/)
  if (windowExit) {
    await send('down')
    assert.equal(menu.layer.focus, 'confirmQuit')
  } else {
    await send('back')
    await desktop.dispatch('up', true)
    await desktop.dispatch('select', true)
    await paint(contents, 'power')
    await wait(330)
    await desktop.dispatch('down', true)
  }
  const count = controllers.hub.devices.size
  const start = performance.now()
  stage('shutdownRequest')
  const quitting = desktop.dispatch('select', !windowExit)
  await until(contents, function poweringOff() {
    return !document.querySelector('#shutdown').hidden && document.querySelector('#home').inert &&
      document.querySelector('#shutdown p').textContent !== 'Checking controllers…'
  })
  const status = await read(contents, function shutdownMessage() {
    return document.querySelector('#shutdown p').textContent
  })
  assert.equal(status, count ? count + ' controllers may need to be turned off manually.' : 'Closing the suspended game…')
  assert.equal(controllers.hub.active, false)
  assert.equal(desktop.captureTarget(), undefined)
  assert.equal(desktop.menus.main.getMenuItemById('quit').enabled, false)
  await desktop.requestQuit()
  await send('back')
  await send('home')
  await paint(contents, 'shutdown')
  assert.ok(!game.closing && game.suspended && !desktop.ending && !window.isDestroyed())
  assert.deepEqual(trace, [])
  stage('shutdownClose')
  await quitting
  assert.ok(performance.now() - start >= (count ? 1900 : 1700))
  assert.deepEqual(trace, ['shutdown-close', 'shutdown-hidden'])
  assert.ok(game.contents.isDestroyed() && window.isDestroyed() && !desktop.live && !menu.history.playing)
  stage('shutdownVerified')
  return { shutdown: true, manualControllers: count }
}

module.exports = { verifyConsole, libraryStart, verifyInstall, verifyLocalGames, verifyStatistics, verifyManagement, verifyUpdates,
  verifyCatalog, verifyRepository, verifyPublicShop, verifyShutdown }
