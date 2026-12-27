'use strict'
const { app } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { read, until, wheel } = require('./renderer.cjs')

function sample(root, index) {
  const folder = path.join(root, 'Example ' + index)
  const id = 'demo.orbit-' + index
  const title = index === 0 ? 'Star Chart' : index === 3 ? 'Sky'.repeat(26) : 'Sky Survey ' + index
  const page = path.join(folder, 'index.html')
  const manifest = path.join(folder, 'cartridge.xml')
  const longNotes = index === 3 ? '<description>' + 'Visit a new world. '.repeat(25) + '</description>' +
    '<controls>' + 'Move with the stick. '.repeat(17) + '</controls>' : ''
  const xml = '<cartridge id="' + id + '" schema="1"><title>' + title + '</title><developer>Test Pilot</developer>' +
    '<version>1.0</version>' + longNotes + '<runtime type="web" viewportWidth="640"/></cartridge>'
  const html = '<!doctype html><title>Sample</title><body><script>document.body.textContent=TeleOS.id;' +
    'window.firstSize=[innerWidth,innerHeight];' +
    'window.firstVisit=!localStorage.getItem("score");localStorage.setItem("score","19")</script></body>'
  fs.mkdirSync(folder)
  fs.writeFileSync(manifest, xml)
  fs.writeFileSync(page, html)
  return { folder, title, id, page, manifest, html }
}

async function verifyPersonal(desktop, root, paint) {
  const { storage, menu, library, contents } = desktop
  const first = sample(storage.cartridgeFolder(), 7)
  const second = sample(storage.cartridgeFolder(), 8)
  // Use two selectors above 4 KiB and decorated text, unchanged through
  // discovery, consent and launch. A nested runtime cannot grant access.
  const manifest = fs.readFileSync(second.manifest, 'utf8')
    .replace(second.title, '<runtime network="https"/>Sky <b lang="en">Survey</b> <![CDATA[8]]>')
    .replace('<version>1.0</version>', '<version><![CDATA[1.0]]></version>')
    .replace('</cartridge>', '<custom name="ignored"/><input controllerPanel="#' + 'x'.repeat(4096) +
      '" windowedOnly="#' + 'é'.repeat(2048) + '"/></cartridge>')
  fs.writeFileSync(second.manifest, manifest)
  const dispatch = key => desktop.dispatch(key)
  const before = menu.games.length
  await dispatch('library')
  await dispatch('click-refresh')
  assert.equal(menu.layer.key, 'library')
  assert.equal(menu.games.length, before)
  await dispatch('click-reviewGames')
  assert.deepEqual(menu.layer.choices.map(row => row.id), [first.id, second.id])
  assert.ok(!desktop.captureTarget())
  await until(contents, function newGames() {
    return document.activeElement.dataset.id === 'found-0' && document.body.textContent.includes('Sky Survey 8')
  })
  await paint(contents, 'personalGames')
  await dispatch('select')
  assert.equal(menu.layer.focus, 'back')
  await dispatch('select')
  assert.throws(() => library.open(first.id))
  await dispatch('click-found-1')
  assert.equal(menu.layer.review.title, second.title)
  await dispatch('click-' + menu.layer.action)
  assert.equal(menu.contextGame.id, second.id)
  assert.equal(menu.contextGame.title, second.title)
  assert.equal(menu.contextGame.version, '1.0')
  assert.equal(menu.games.length, before + 1)
  await dispatch('select')
  assert.equal(await read(desktop.live.game.contents, function played() { return document.body.textContent }), second.id)
  await read(desktop.live.game.contents, function addPanel() {
    const panel = document.createElement('aside')
    panel.id = 'x'.repeat(4096)
    const picker = document.createElement('button')
    picker.id = 'é'.repeat(2048)
    document.body.append(panel, picker)
  })
  await until(desktop.live.game.contents, function controllerPanel() {
    return document.querySelectorAll('aside button').length === 1 &&
      document.querySelector('aside button').textContent === 'Manage controllers in TeleOS'
  })
  await desktop.live.game.displayMode(true)
  assert.equal(await read(desktop.live.game.contents, function restricted() {
    return document.querySelector('body > button').disabled && !document.querySelector('aside button').disabled
  }), true)
  await desktop.live.game.displayMode(false)
  assert.equal(await read(desktop.live.game.contents, function restored() {
    return document.querySelector('body > button').disabled
  }), false)
  await desktop.stop()
  await dispatch('details')
  await dispatch('click-forgetGame')
  await dispatch('click-' + menu.layer.action)
  assert.equal(menu.games.length, before)
  assert.equal(menu.home.pendingGames.length, 2)
  assert.equal(fs.readFileSync(second.page, 'utf8'), second.html)
  assert.equal(fs.readFileSync(second.manifest, 'utf8'), manifest)
  for (const item of [first, second]) fs.renameSync(item.folder, path.join(root, '.reviewed-' + item.id))
  await dispatch('refresh')
  assert.equal(menu.home.pendingGames.length, 0)
}

async function verifyAccess(desktop, selected, paint) {
  const { menu, contents } = desktop
  const dispatch = key => desktop.dispatch(key)
  const policy = () => read(desktop.live.game.contents, async function connected() {
    const response = await fetch(location.href)
    return response.headers.get('Content-Security-Policy').includes('https: wss:')
  })
  await dispatch('select')
  assert.equal(menu.layer.key, 'gameAccess')
  assert.equal(menu.layer.focus, 'back')
  assert.ok(!desktop.live && !desktop.captureTarget())
  const stale = menu.layer.action
  await until(contents, function accessReview() {
    return document.activeElement.dataset.id === 'back' && document.querySelector('[data-panel="gameAccess"]') &&
      document.body.textContent.includes('Allow Once & Play')
  })
  await paint(contents, 'gameAccess')
  await dispatch('select')
  assert.ok(!desktop.live && !menu.layer)
  const target = menu.contextGame.id
  menu.shelf(selected.id)
  await dispatch('select')
  const original = desktop.live
  await desktop.home()
  menu.shelf(target)
  await dispatch('settings')
  assert.equal(menu.layer.key, 'settings')
  await dispatch('home')
  assert.ok(!menu.layer && menu.phase === 'home' && desktop.live === original && original.game.suspended)
  assert.equal(menu.contextGame.id, selected.id)
  assert.equal(menu.focus, menu.card)
  menu.shelf(target)
  await dispatch('select')
  await dispatch('click-confirmSwitch')
  assert.equal(menu.layer.key, 'gameAccess')
  await dispatch('click-' + stale)
  await desktop.dispatch('click-' + menu.layer.action, true)
  assert.equal(menu.layer.key, 'gameAccess')
  await dispatch('back')
  assert.equal(menu.layer.key, 'confirmSwitch')
  assert.ok(desktop.live === original && original.game.suspended)
  await dispatch('click-confirmSwitch')
  await dispatch('click-' + menu.layer.offline)
  assert.ok(original.game.contents.isDestroyed())
  assert.equal(desktop.live.revision.id, target)
  assert.equal(await policy(), false)
  await desktop.stop()
  await dispatch('select')
  await dispatch('click-' + menu.layer.action)
  assert.equal(await policy(), true)
  const session = desktop.live
  await desktop.home()
  await dispatch('select')
  assert.equal(desktop.live, session)
  assert.equal(menu.phase, 'playing')
  assert.equal(await policy(), true)
  await desktop.stop()
  await dispatch('select')
  assert.equal(menu.layer.key, 'gameAccess')
  assert.ok(!desktop.live)
  await dispatch('back')
  await dispatch('details')
  await dispatch('click-forgetGame')
  await dispatch('click-' + menu.layer.action)
  assert.ok(!menu.games.some(game => game.id === target))
}

// Exercise the native window, session, renderer and isolated storage.
// Dialog answers and reveal requests stay inside this disposable check.
async function verifyLocalGames(desktop, { keys, paint }) {
  const { menu, contents, storage, library, gamesManager: manager } = desktop
  const temp = app.getPath('temp')
  assert.ok(desktop.smoke && !desktop.live && !manager.choose && !manager.reveal && !menu.full && !menu.layer)
  assert.equal(path.dirname(path.dirname(storage.cartridgeFolder())), temp)
  const root = fs.mkdtempSync(path.join(temp, 'local-games-'))
  await verifyPersonal(desktop, root, paint)
  const before = menu.games.length
  const selected = sample(root, 0)
  const dispatch = key => desktop.dispatch(key)
  let selection = selected.manifest
  manager.choose = () => desktop.withSheet(async () => {
    assert.ok(desktop.sheetOpen && !desktop.captureTarget())
    return { filePaths: [selection], canceled: false }
  })
  const shown = []
  manager.reveal = file => shown.push(file)
  const choose = async (inspect = false) => {
    await dispatch('add')
    if (inspect) {
      await until(contents, function addChoices() {
        const manual = document.querySelector('[data-panel="add"] [data-id="manual"]')
        return document.activeElement.dataset.id === 'shop' && manual?.querySelector('.desktopHint') &&
          manual.querySelector('use').getAttribute('href') === '#addFolder'
      })
      await paint(contents, 'addGame')
      assert.ok(await read(contents, function addHints() {
        const labels = document.querySelectorAll('[data-panel="add"] .padDetail > span')
        return labels.length === 2 && [...labels].every(label => label.scrollWidth <= label.clientWidth + 1)
      }))
    }
    await dispatch('click-manual')
    if (inspect) {
      await until(contents, function manualChoices() {
        return document.activeElement.dataset.id === 'chooseGame' &&
          document.querySelector('[data-id="githubGame"] use')?.getAttribute('href') === '#link'
      })
      await paint(contents, 'manualGame')
    }
    await dispatch('click-chooseGame')
    assert.equal(menu.layer.key, 'localReview')
    assert.equal(menu.layer.focus, 'back')
    assert.ok(!JSON.stringify(menu.view()).includes(root))
  }
  const approve = () => dispatch('click-' + menu.layer.action)
  await choose(true)
  await until(contents, function cancelFirst() {
    return document.activeElement.dataset.id === 'back' && document.querySelector('[data-panel="localReview"]') &&
      document.body.textContent.includes('demo.orbit-0')
  })
  await paint(contents, 'localReview')
  const first = menu.layer.action
  await desktop.dispatch('select', true)
  assert.equal(menu.layer.key, 'manual')
  await dispatch('click-chooseGame')
  await dispatch('click-' + first)
  assert.equal(menu.layer.key, 'localReview')
  fs.appendFileSync(selected.page, '<!-- changed after review -->')
  await approve()
  assert.equal(menu.layer.key, 'problem')
  assert.equal(menu.games.length, before)
  await dispatch('back')
  selection = root
  await dispatch('click-chooseGames')
  assert.equal(menu.layer.key, 'foundGames')
  assert.ok(!desktop.captureTarget() && !JSON.stringify(menu.view()).includes(root))
  await until(contents, function collection() {
    return document.activeElement.dataset.id === 'found-0' && document.body.textContent.includes('Star Chart')
  })
  await dispatch('select')
  assert.equal(menu.layer.key, 'localReview')
  assert.equal(menu.layer.review.id, selected.id)
  selection = selected.manifest
  await approve()
  assert.equal(menu.games.length, before + 1)
  assert.equal(menu.contextGame.id, selected.id)
  await dispatch('details')
  await dispatch('click-revealGame')
  assert.deepEqual(shown, [selected.manifest])
  await dispatch('click-play')
  const original = desktop.live.game.contents
  assert.deepEqual(await read(original, function started() {
    return [window.firstVisit, document.body.textContent, !window.process, !window.require]
  }), [true, selected.id, true, true])
  await require('./displays.cjs').verifyTV(desktop)
  const replacement = selected.html.replace('TeleOS.id;', 'TeleOS.id + " updated";')
  fs.writeFileSync(selected.page, replacement)
  await desktop.home()
  assert.equal(menu.home.missingGames[0]?.id, selected.id)
  assert.equal(menu.contextGame.id, selected.id)
  assert.ok(library.retained)
  // While the old document is suspended, change its visible metadata
  // and entry together. Only a fresh review may expose the new copy.
  assert.ok(desktop.live.game.suspended)
  const renamed = 'New Sky Chart'
  const revision = fs.readFileSync(selected.manifest, 'utf8').replace(selected.title, renamed)
    .replace('<version>1.0</version>', '<version>1.1</version><updated>2026-10-15</updated>')
  fs.writeFileSync(selected.manifest, revision)
  fs.writeFileSync(selected.page, replacement + '<!-- new revision -->')
  await dispatch('details')
  assert.ok(!menu.items.some(item => item.key === 'forgetGame'))
  await dispatch('back')
  await dispatch('refresh')
  assert.equal(menu.layer.key, 'problem')
  await dispatch('back')
  await dispatch('add')
  await dispatch('click-manual')
  await dispatch('click-missing-0')
  await dispatch('click-reviewAgain')
  assert.equal(menu.layer.key, 'localReview')
  assert.equal(menu.layer.review.title, renamed)
  assert.equal(menu.layer.review.version, '1.1')
  await approve()
  assert.equal(menu.contextGame.title, renamed)
  assert.equal(menu.contextGame.version, '1.1')
  assert.equal(menu.contextGame.updated, '2026-10-15')
  assert.ok(menu.view().status.unread)
  await dispatch('select')
  assert.equal(desktop.live.game.contents, original)
  assert.equal(await read(original, function unchanged() { return document.body.textContent }), selected.id)
  await desktop.home()
  assert.ok(menu.view().status.unread)
  await until(contents, function announcedUpdate() {
    return document.activeElement?.getAttribute('aria-label')?.includes(', Updated')
  })
  await require('./accessibility.cjs').accessibleHome(contents, 'updated', menu.home.game.title)
  await desktop.stop()
  await dispatch('details')
  await dispatch('click-forgetGame')
  assert.equal(menu.layer.focus, 'back')
  await approve()
  assert.equal(menu.games.length, before)
  assert.equal(fs.readFileSync(selected.page, 'utf8'), replacement + '<!-- new revision -->')
  assert.equal(fs.readFileSync(selected.manifest, 'utf8'), revision)
  assert.deepEqual(library.local.records(), [])
  await choose()
  assert.ok(menu.layer.review.played)
  await approve()
  await dispatch('select')
  assert.deepEqual(await read(desktop.live.game.contents, function restored() {
    return [window.firstVisit, localStorage.getItem('score'), document.body.textContent]
  }), [false, '19', selected.id + ' updated'])
  await desktop.stop()
  assert.equal(menu.view().status.unread, false)

  const connected = sample(root, 9)
  selection = connected.manifest
  fs.writeFileSync(selection, fs.readFileSync(selection, 'utf8').replace('type="web"', 'type="web" network="https"'))
  await choose()
  assert.equal(menu.layer.review.network, 'https')
  assert.match(menu.view().panel.controls, /Asks for Internet access/)
  await approve()
  await verifyAccess(desktop, selected, paint)
  assert.equal(menu.games.length, before + 1)

  for (let i = 1; i < 6; i++) {
    selection = sample(root, i).folder
    await choose()
    await approve()
    if (i === 3) {
      await dispatch('details')
      await until(contents, function longNotes() {
        const panel = document.querySelector('[data-panel="details"] .sheet')
        const body = panel?.querySelector('.gameInfo')
        return body && body.scrollHeight > body.clientHeight && body.clientHeight > 0 &&
          panel.scrollWidth <= panel.clientWidth && panel.scrollHeight <= panel.clientHeight + 1 &&
          panel.querySelector('h2').textContent.length === 78 && document.activeElement.dataset.id === 'play'
      })
      keys(contents, 'PageDown')
      await until(contents, function more() { return document.querySelector('.gameInfo').scrollTop > 0 })
      keys(contents, 'PageUp')
      await until(contents, function first() { return document.querySelector('.gameInfo').scrollTop < 1 })
      await dispatch('back')
    }
  }
  for (let i = 0; i < menu.cards.length; i++) await dispatch('right')
  assert.equal(menu.focus, 'add')
  desktop.toast('')
  desktop.present()
  await until(contents, function lastCard() {
    const node = document.querySelector('.add.current')
    if (!node || !node.classList.contains('visible') || node.getAnimations().length ||
        node.closest('.shelfRow').getAnimations().length) return false
    const add = node.getBoundingClientRect()
    const previous = node.previousElementSibling.getBoundingClientRect()
    const scale = Math.min(innerWidth / 1440, innerHeight / 810)
    const step = (add.left + add.right - previous.left - previous.right) / 2
    return add.right <= innerWidth && document.querySelector('.game').getBoundingClientRect().right < 0 &&
      Math.round(add.width / scale) === 275 && Math.round(previous.width / scale) === 264 &&
      Math.round(step / scale) === 301
  })
  await paint(contents, 'longShelf')
  await dispatch('down')
  await until(contents, function tools() { return document.activeElement.dataset.id === 'controllers' })
  await wheel(contents, 12, -51)
  await until(contents, function finalGame() { return [...document.querySelectorAll('.game')].at(-1) === document.activeElement })
  assert.equal(menu.focus, menu.cards.at(-2))
  await wheel(contents, 50, -2)
  await until(contents, function addAgain() { return document.activeElement.dataset.id === 'add' })
  const beforeWheel = desktop.navigation
  assert.ok(await read(contents, function wheelBurst() {
    for (const [deltaY, momentum] of [[-24, false], [102, true], [-26, false], [-50, false], [-100, true]]) {
      const event = new WheelEvent('wheel', { cancelable: true, deltaY, momentum })
      if (event.momentum !== momentum || document.dispatchEvent(event)) return false
    }
    return true
  }))
  await until(contents, function twoSteps() {
    return document.activeElement === [...document.querySelectorAll('.game')].at(-2)
  })
  assert.equal(menu.focus, menu.cards.at(-3))
  assert.equal(desktop.navigation, beforeWheel + 2)
  for (let i = 0; i < menu.cards.length; i++) await dispatch('left')
  await until(contents, function firstCard() {
    const node = document.querySelector('.game.current')
    return node?.classList.contains('visible') && !node.getAnimations().some(a => a.transitionProperty === 'translate') &&
      node.getBoundingClientRect().left > 0 && document.querySelectorAll('.game.visible').length >= 3
  })
  manager.choose = null
  manager.reveal = null
  await checkLibraryTile(desktop, paint)
  return { localReview: true, localResume: true, localRemoval: true, localSearch: true, personalGames: true,
    networkReview: true, longShelf: true, tvScaling: true, unreadOnResume: true, suspendedRevision: true }
}

async function checkLibraryTile(desktop, paint) {
  const { menu, contents } = desktop
  const original = menu.home.games
  const games = Array.from({ length: 21 }, (_, i) => ({
    id: 'example.shelf-' + i, title: 'Sample ' + (i + 1), minPlayers: 1, maxPlayers: 1
  }))
  const order = menu.order
  try {
    menu.order = 0
    menu.home.games = games.slice(0, 20)
    menu.shelf(games[19].id)
    desktop.present()
    await until(contents, function twentyGames() {
      return document.querySelectorAll('.game').length === 20 && !document.querySelector('.moreGames') &&
        document.activeElement.dataset.id === 'game-19' && document.querySelector('.all b').textContent === '20'
    })
    menu.home.games = games
    await desktop.dispatch('right')
    await until(contents, function moreGames() {
      const link = document.querySelector('.moreGames.current')
      if (!link || document.activeElement !== link || link.getAnimations().length ||
          link.closest('.shelfRow').getAnimations().length) return false
      return document.querySelectorAll('.game').length === 20 && link.previousElementSibling.dataset.id === 'game-19' &&
        link.nextElementSibling.dataset.id === 'add' && link.querySelector('use').getAttribute('href') === '#grid' &&
        document.querySelector('.all b').textContent === '21' && document.querySelector('#title').textContent === 'All Games' &&
        document.querySelector('[data-action=details]').hidden && link.getBoundingClientRect().right < innerWidth
    })
    await paint(contents, 'libraryTile')
    await read(contents, function clickMore() { document.querySelector('.moreGames').click() })
    await until(contents, function twentiethGame() {
      const row = document.activeElement
      return row.dataset.id === 'libraryGame-19' && row.getBoundingClientRect().bottom <= innerHeight
    })
    assert.equal(menu.contextGame.id, games[19].id)
    await paint(contents, 'libraryTwentieth')
    await desktop.dispatch('back')
    await until(contents, function returned() { return document.activeElement.dataset.id === 'allGames' })
  } finally {
    menu.order = order
    menu.home.games = original
    menu.shelf(menu.games[0].id)
    desktop.present()
  }
}

module.exports = { verifyLocalGames, verifyPersonal }
