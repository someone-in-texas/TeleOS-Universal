'use strict'
const { image, source, pin, revised } = require('./public-gallery.cjs')
const prefix = 'Game/'
const item = { kind: 'game', expectedID: 'example.one', repository: source, commit: pin,
  identity: { owner: '123', repository: '456' }, subdirectory: 'Game',
  cover: { src: 'fallback.png', mode: 'fallback' }, previews: [{ src: 'old.png', caption: 'Legacy' }] }
const game = Buffer.from('<cartridge schema="1" id="example.one"><title>One</title><version>1.3</version>' +
  '<players min="1" max="3"/><icon src="first.png"/><runtime type="web" root="site"/><developerLog src="log.html"/>' +
  '<shopListing><icon src="one.png"/><minimumAge>7</minimumAge><requirement>Controller</requirement>' +
  '<screenshot src="photo.png" caption="A round"/></shopListing></cartridge>')
const change = (bytes, a, b) => Buffer.from(bytes.toString().replace(a, b))
const log = Buffer.from('<script>never()</script><p>New game</p>')

function previewSource(overrides = {}) {
  const revision = { source, commit: pin, ...item.identity, branch: 'main', ...overrides.revision }
  const head = { ...revision, commit: revised, ...overrides.head }
  const files = new Map([['Game/cartridge.xml', game], ['Game/first.png', image(0)], ['Game/one.png', image(1)],
    ['Game/photo.png', image(2)], ['Game/site/log.html', log], ['Game/site/index.html', Buffer.from('Play')],
    ['old.png', image(4)], ['screen.png', image(5)]])
  const latest = new Map([['Game/cartridge.xml', change(game, 'One', 'Later')], ['Game/one.png', image(3)]])
  const reads = [], artwork = [], checks = []
  const get = (map, name, max) => {
    const bytes = map.get(name)
    if (!bytes || bytes.length > max) throw new Error('Missing file')
    return bytes
  }
  const reader = async (spec, signal) => ({
    revision, head,
    index: () => ({ file: (name, max) => { checks.push(name); get(files, name, max) } }),
    file(name, max) {
      reads.push(name)
      signal?.throwIfAborted()
      return get(files, name, max)
    },
    coverFile(name) {
      artwork.push(name)
      return get(latest, name, 8 * 1024 ** 2)
    },
    published: () => overrides.published,
    recheck: overrides.recheck ?? (() => checks.push('recheck'))
  })
  return { reader, checks, reads, artwork, files, latest }
}

module.exports = { previewSource, item, game, change, prefix }
