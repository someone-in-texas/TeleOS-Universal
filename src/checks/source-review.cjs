'use strict'

const assert = require('node:assert/strict')
const { games, transport } = require('./listing.cjs')
const { read, until } = require('./renderer.cjs')
const { player } = require('./package-pad.cjs')

// Reuse the synthetic public shop, including its real installed receipt
// when channel support is present. No browser, network or player data.
async function verifySourceReview(desktop, { catalog, choose, record, inventory, installable, changed, paint, manage }) {
  const { menu, contents, management } = desktop
  const { packages, catalogChecks: checks, shops } = menu
  const library = management.library.public
  assert.ok(desktop.smoke && !checks.reader && !packages.openLink && !menu.pad && !menu.full)
  const send = command => desktop.dispatch(command)
  const click = key => send('click-' + key)
  const prior = record()
  const game = games[4]
  const next = { ...game, source: game.source + '-studio', commit: 'b'.repeat(40) }
  const xml = game.xml.replace(game.source, next.source).replace(game.commit, next.commit).replace('460', '486')
  const moves = '<sourceMoves format="1" shop="example.coastline"><move id="' + game.id + '" kind="cartridge">' +
    '<from url="' + game.source + '" owner="123" repository="460"/>' +
    '<to url="' + next.source + '" owner="123" repository="486"/>' +
    '<reason>We moved the game and its artwork into one project.</reason></move></sourceMoves>'
  const before = transport(menu.shop, prior ? new Map([[game.id, { version: prior.version, commit: prior.commit }]]) : undefined)
  const after = transport(menu.shop, new Map([[game.id, { version: '3.0', https: true }]]), [next])
  const proposed = catalog(xml + games[3].xml, '2.1', moves)
  library.reader = proposed.reader
  checks.reader = (spec, signal) => (spec.source === next.source ? after : before).reader(spec, signal)
  await click('catalogChecks')
  await click('catalogOnce')
  await click(menu.layer.action)
  await checks.finished
  assert.equal(menu.shop.version, '2.1', checks.message)
  assert.ok(menu.shop.items[game.id].sourcePending && !menu.shop.items[games[3].id].sourcePending)
  assert.equal(before.requests.length + after.requests.length, 0)
  await send('back')
  await click('sourceChanges')
  assert.equal(menu.layer.key, 'listing')
  const listing = shops.selected
  assert.ok(!shops.trust.trusted(menu.shop))
  await until(contents, function pending() {
    return document.querySelector('[data-id="pkgSource"]:enabled')?.textContent.includes('Review New Source') &&
      !document.querySelector('[data-id="pkgInstall"], [data-id="pkgUpdate"]')
  })
  await paint(contents, 'sourcePending')
  const links = []
  packages.openLink = url => links.push(url)
  const review = async () => {
    await click('pkgSource')
    await choose()
    assert.equal(menu.layer.key, 'packageReview', menu.toast)
    assert.equal(menu.layer.focus, 'back')
    assert.equal(menu.layer.checked, false)
    await until(contents, function desktopReview() {
      return document.querySelectorAll('.githubLink').length === 3 &&
        document.querySelector('[role=checkbox]')?.getAttribute('aria-checked') === 'false' &&
        document.activeElement.dataset.id === 'back' &&
        document.querySelector('.sourceQuote')?.textContent.includes('artwork')
    })
    assert.ok(await read(contents, function visibleActions() {
      const card = document.querySelector('.moveSummary')
      const area = card.querySelector('.description')
      return area.scrollHeight > area.clientHeight && card.scrollWidth <= card.clientWidth + 1 &&
        [...card.querySelectorAll('button')].every(node => node.getBoundingClientRect().bottom < innerHeight)
    }))
  }
  await review()
  assert.deepEqual(links, [])
  await paint(contents, 'sourceDesktop')
  for (const link of menu.view().panel.rows.filter(item => item.github)) await click(link.key)
  assert.deepEqual(links, [game.source, next.source, next.source + '/commit/' + next.commit])
  await click(menu.layer.action)
  assert.equal(menu.layer.key, 'packageReview')
  await send('back')
  assert.ok(listing.sourcePending)
  assert.deepEqual(record(), prior)
  const virtual = desktop.controllers.mode === 'virtual'
  if (virtual) {
    await send('home')
    await send('shop')
    await manage()
    await click('gameTrust')
    await click(menu.layer.action)
    assert.ok(shops.trust.trusted(menu.shop))
    await click('sourceChanges')
    await desktop.display(true)
    const { tap, confirm, cancel, hub } = player(desktop, changed)
    const open = async () => {
      await changed(function priority() { return hub.now() >= hub.priority.desktopUntil })
      // Full screen starts in desktop mode with this action disabled.
      // Move onto a real listing action using the initiating pad.
      if (!menu.pad || !['play', 'pkgSource'].includes(menu.layer?.focus)) {
        tap(13)
        await changed(function moveFocus() {
          return menu.pad && ['play', 'pkgSource'].includes(menu.layer?.focus)
        })
      }
      if (menu.layer.focus === 'play') tap(14)
      await changed(function moveAction() {
        return menu.layer?.focus === 'pkgSource' && !hub.players[0].gate.waiting
      })
      tap(1)
      await changed(function sourcePrompt() { return menu.layer?.key === 'packagePad' })
      await packages.finished
      assert.equal(menu.layer?.key, 'packagePad', menu.toast)
      assert.ok(menu.layer.summary && (menu.layer.phase === 'armed' || menu.view().panel.padReady === menu.layer.token))
      await changed(function safePrompt() { return menu.layer?.phase === 'armed' || !hub.consent })
      assert.equal(hub.consent?.phase, 'armed', menu.toast)
      assert.equal(menu.layer.focus, 'back')
      await until(contents, function verified() {
        return document.querySelector('.sourceOwner')?.textContent.includes('Verified same GitHub owner') &&
          document.querySelector('.sourcePair')?.textContent.includes('HTTPS') && document.activeElement.dataset.id === 'back'
      })
      return hub.consent
    }
    const first = await open()
    assert.ok(menu.full && menu.pad)
    assert.ok(await read(contents, function summaryFits() {
      const body = document.querySelector('.moveSummary .description')
      return body.scrollHeight <= body.clientHeight + 1 && body.scrollWidth <= body.clientWidth + 1 &&
        body.innerText.includes('B to cancel') && body.innerText.includes('listing only')
    }))
    await paint(contents, 'sourcePad')
    tap(3)
    await until(contents, function page() { return document.querySelector('.byline')?.textContent.includes('Page 1') })
    assert.ok(await read(contents, function detailsFit() {
      const body = document.querySelector('.moveDetails .description')
      return body.scrollHeight <= body.clientHeight + 1 && body.scrollWidth <= body.clientWidth + 1
    }))
    await paint(contents, 'sourceDetail')
    tap(0)
    await cancel(first)
    assert.ok(shops.selected.sourcePending)
    await confirm(await open())
    await desktop.display(false)
    await send('motion')
  } else {
    await review()
    await click(menu.layer.toggle)
    await choose()
  }
  assert.equal(menu.layer.key, 'listing')
  assert.ok(!shops.selected.sourcePending, menu.toast)
  assert.deepEqual(record(), prior)
  assert.equal(after.downloads.length, 0)
  if (installable) {
    assert.equal(record().source, game.source)
    await review()
    assert.ok(menu.layer.model.text.includes('future updates'))
    await paint(contents, 'sourceUpdate')
    await click(menu.layer.toggle)
    await choose()
    assert.equal(record().source, next.source, menu.toast)
    assert.equal(record().version, '3.0')
    assert.equal(inventory().previous, prior.version)
    assert.ok(after.downloads.length)
  }
  packages.openLink = null
  checks.reader = null
  await send('home')
  await send('shop')
  await manage()
}

module.exports = { verifySourceReview }
