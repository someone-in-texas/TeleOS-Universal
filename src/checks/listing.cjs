'use strict'
const assert = require('node:assert/strict')
const { encode } = require('../photos/pixels.cjs')
const { PreviewShelf } = require('../console/preview-shelf.cjs')
const { galleryEntry, gallerySeed } = require('../runtime/shops.cjs')
const { until } = require('./renderer.cjs')
const { publicTree } = require('./public-source.cjs')

const titles = ['Solar Sketch', 'City Maps', 'Sky Loop', 'Pinwheel', 'Painter']
const games = titles.map((title, i) => {
  const name = title.toLowerCase().replace(' ', '-')
  const source = 'https://github.com/example/' + name
  const id = 'example.' + name
  const commit = String(i + 1).repeat(40)
  const xml = '<cartridge id="' + id + '"><repository>' + source + '</repository>' +
    '<identity owner="123" repository="' + (456 + i) + '"/><commit>' + commit + '</commit>' +
    '<label>' + title + '</label></cartridge>'
  return { source, xml, title, id, commit }
})

const pad = { name: 'Trail Pad', id: 'example.trail', source: 'https://github.com/example/trail',
  commit: '6'.repeat(40) }
const listing = '<controller id="' + pad.id + '"><repository>' + pad.source + '</repository>' +
  '<identity owner="123" repository="461"/><commit>' + pad.commit + '</commit><label>' + pad.name +
  '</label></controller>'

function picture(width, height) {
  const rgba = Buffer.alloc(4 * width * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4
    const satellite = Math.hypot(x - width * .64, y - height * .34) < height * .18
    const sea = y > height * (.68 + .08 * Math.sin(x / 28))
    rgba[i] = satellite ? 250 : sea ? 24 : 65 + 154 * y / height
    rgba[i + 1] = satellite ? 204 : sea ? 82 : 42 + 80 * y / height
    rgba[i + 2] = satellite ? 92 : sea ? 112 : 155
    rgba[i + 3] = 255
  }
  return encode({ width, height, rgba })
}

function transport(shop, changes = new Map(), catalog = games) {
  const requests = [], reads = [], downloads = []
  const cover = picture(160, 160), scene = picture(320, 180)
  let fail = false
  async function reader(spec, signal) {
    requests.push(spec)
    signal.throwIfAborted()
    if (spec.kind === 'shop') return { revision: gallerySeed(shop), recheck() { signal.throwIfAborted(); return this.revision } }
    const { source, owner, repository, pin: commit } = spec
    const controller = spec.kind === 'controller'
    const game = controller ? pad : catalog.find(g => g.source === source)
    const update = changes.get(game.id)
    assert.equal(update?.commit ?? game.commit, commit)
    assert.equal(game.source, source)
    const revision = { source, owner, repository, branch: 'main', commit }
    const version = update?.version ?? (controller ? '1.2' : '1.1')
    const xml = '<cartridge schema="1" id="' + game.id + '"><title>' + game.title + '</title>' +
      '<version>' + version + '</version>' + (update?.extra ?? '') +
      '<developer>Example</developer><description>Trace a path from the coast to the evening sun.</description>' +
      '<runtime type="web"' + (update?.https ? ' network="https"' : '') + '/>' +
      '<icon src="cover.png"/><developerLog src="notes.html"/><shopListing>' +
      '<screenshot src="scene.png" caption="At the coast"/></shopListing></cartridge>'
    const mapping = '<controller schema="1" id="' + pad.id + '" name="' + pad.name + '" version="' + version + '" ' +
      'driver="gamecontroller" layout="standard"><match vendor="Trail Radio"/><axes rightY="-rightY"/></controller>'
    const files = controller ? new Map([['Controller.xml', Buffer.from(mapping)], ['other.bin', Buffer.from('Unused')]]) :
      new Map([['cartridge.xml', Buffer.from(xml)], ['cover.png', cover], ['scene.png', scene],
      ['index.html', Buffer.from('<!doctype html><title>Example</title><p>Installation test ' + version + '</p>')],
      ['notes.html', Buffer.from('<h1>A longer evening</h1><script>never()</script>' + (update?.notes ?? ''))]])
    return { head: revision, revision,
      index: () => publicTree(files),
      file(name) { reads.push(name); assert.ok(files.has(name)); return files.get(name) },
      gameFile(name) { assert.ok(!controller); downloads.push(name); return files.get(name) },
      recheck() { if (fail) throw new Error('Changed'); return revision }
    }
  }
  return { reader, requests, reads, downloads, fail() { fail = true } }
}

async function verifyPreviews(desktop, { paint, changed }) {
  const { storage, menu, contents } = desktop
  const checks = menu.catalogChecks
  const shop = menu.shops.gallery
  const wide = '🎮'.repeat(75)
  const excerpt = [
    '· The last ferry used to leave just as the sun touched the water.',
    'That gave you time to sketch the pier or the boats, but rarely both.',
    'We added ten minutes of daylight and a bench at the end of the pier.',
    'Sit down there and the clock will pause until you put away your sketchbook.',
    'You can also hear the ferry bell from the dunes now.',
    'If you play with the sound off, watch for a white light above the wheelhouse.',
    'It blinks twice when the captain is ready to leave.',
    'We kept the old sunset colors for the first trip and saved the new skies for the return journey.',
    'Thanks to the two players who stayed on the beach to draw every boat in the harbor.',
    'Their drawings gave us the idea for the new postcards.',
    'You can find the first one under the blue umbrella beside the ticket office.',
    wide, 'End of notes.'
  ].join(' ')
  const api = transport(shop, new Map([[games[0].id, { notes: '<p>' + excerpt + '</p>' }]]))
  const send = key => desktop.dispatch(key)
  const item = shop.items[games[0].id]
  assert.equal(galleryEntry(shop, { ...item }), undefined)
  assert.equal(galleryEntry({ ...shop }, item), undefined)
  assert.ok(Object.isFrozen(galleryEntry(shop, item)))
  checks.reader = api.reader
  checks.now = () => Date.now() - 2 * 86400000
  await send('click-catalogDaily')
  await send('click-' + menu.layer.action)
  await checks.finished
  assert.equal(checks.status, 'On')
  assert.equal(api.requests.length, 1)
  checks.now = Date.now
  const start = performance.now()
  await send('home')
  await changed(function backgroundCheck() { return api.requests.length > 1 })
  await checks.finished
  assert.ok(performance.now() - start >= 1450)
  assert.equal(api.requests[1].source, gallerySeed(shop).source)
  assert.deepEqual(api.requests.slice(2).map(r => r.source), games.slice(0, 4).map(g => g.source))
  assert.deepEqual(api.reads, Array(4).fill(['cartridge.xml', 'cover.png']).flat())
  assert.equal(storage.values.galleryPreviews.entries.length, 4)
  await send('shop')
  await send('click-store-0')
  await until(contents, function checkedShelf() {
    const message = document.querySelector('.shopMessage[data-checked]')
    return message?.textContent.startsWith('Refreshed ') && !message.classList.contains('stale') &&
      !!document.querySelector('.shopBadge')
  })
  await send('click-item-0')
  assert.equal(menu.shops.selected, item)
  assert.equal(menu.shops.card.screenshots.length, 0)
  assert.equal(menu.shops.card.details.version, '1.1')
  await send('click-catalogPreview')
  assert.equal(menu.layer.focus, 'back')
  assert.deepEqual(menu.layer.sources, [{ title: games[0].title, source: games[0].source }])
  await send('select')
  assert.equal(api.requests.length, 6)
  await send('click-catalogPreview')
  await send('click-' + menu.layer.action)
  await checks.finished
  assert.deepEqual(api.reads.slice(8), ['cartridge.xml', 'cover.png', 'scene.png', 'notes.html'])
  assert.equal(menu.layer.focus, 'shopPreview')
  assert.equal(menu.shops.card.preview.log, 'A longer evening ' + excerpt)
  await until(contents, function checkedListing() {
    return document.querySelector('.listingTitle img')?.naturalWidth === 160 &&
      document.querySelector('.shopMessage')?.textContent.includes('Listing checked') &&
      document.activeElement?.dataset.id === 'shopPreview'
  })
  await paint(contents, 'checkedListing')
  await send('select')
  await until(contents, function previewImage() {
    return document.querySelector('.shopMedia img')?.naturalWidth === 320
  })
  await send('back')
  const beforeLog = [api.requests.length, api.reads.length]
  await send('click-shopLog')
  const pages = menu.layer.pages
  assert.equal(pages.length, 2)
  assert.equal(pages[0].length, 11)
  assert.ok(pages[1].includes(wide))
  await until(contents, function previewLog() {
    const panel = document.querySelector('.shopReader')
    return panel?.querySelector('#panelTitle')?.textContent === 'Developer log' &&
      panel.querySelector('.shopText')?.textContent.startsWith('A longer evening') &&
      !panel.querySelector('script, iframe, a, webview')
  })
  await paint(contents, 'shopLog')
  await send('next')
  await until(contents, function lastPage() {
    const lines = document.querySelector('.shopText')
    if (!lines?.textContent.endsWith('End of notes.')) return false
    const edge = lines.getBoundingClientRect().right
    return Array.from(lines.children).every(line => line.scrollWidth <= line.clientWidth &&
      line.getBoundingClientRect().right <= edge + 1)
  })
  await send('back')
  assert.equal(menu.layer.focus, 'shopLog')
  assert.ok(!desktop.live && !desktop.log)
  assert.deepEqual([api.requests.length, api.reads.length], beforeLog)
  await send('click-shopAbout')
  assert.doesNotMatch(menu.layer.pages.flat().join(' '), /A longer evening/)
  await send('back')
  const saved = menu.shops.card
  api.fail()
  await send('click-catalogPreview')
  await send('click-' + menu.layer.action)
  await checks.finished
  assert.equal(menu.shops.card, saved)
  assert.match(menu.layer.previewMessage, /Couldn’t verify/)
  checks.reader = null
  await send('click-shopLog')
  assert.deepEqual(menu.layer.pages, pages)
  await send('back')
  await send('home')
  const media = new Map()
  const reopened = new PreviewShelf({ media }, storage)
  assert.deepEqual(reopened.display(shop, item), saved)
  assert.equal(media.size, 2)
  reopened.clear()
  assert.equal(media.size, 0)
  checks.schedule.save(null, Date.now())
  return { featuredPreviews: 4, listingPreview: true, listingLogPages: pages.length }
}

module.exports = { listings: games.map(g => g.xml).join('') + listing, verifyPreviews, transport, games, pad, picture }
