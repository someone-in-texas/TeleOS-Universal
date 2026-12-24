'use strict'
const { publicTree } = require('../src/checks/public-source.cjs')
const { reviewStorefront } = require('../src/updates/storefront.cjs')
const { publicView, folderEntry } = require('../src/runtime/shops.cjs')
const { game, image } = require('./public-gallery.cjs')
const { mapping } = require('./public-package.cjs')
const { address, first } = require('./storefront.cjs')

const upstream = 'https://github.com/example/game'
const xml = Buffer.from('<shop format="1"><name>Coastline</name><id>example.coast</id>' +
  '<version>1</version><publisher>Example</publisher><description>New listings</description>' +
  '<collection name="Fresh"><cartridge><folder>Day Trip</folder></cartridge>' +
  '<controller><folder>Input</folder></controller></collection></shop>')

async function folders({ profile = false, manifest, origin, transfer, recheck } = {}) {
  const files = new Map([['TeleOS-Shop.xml', xml],
    ['Day Trip/cartridge.xml', manifest ?? game('1.2', 'example.trip', '<repository>' + upstream + '</repository>')],
    ['Day Trip/index.html', Buffer.from('<p>Go</p>')], ['Day Trip/View/style.css', Buffer.from('p{}')],
    ['Day Trip/NOTICE', Buffer.from('Notice')], ['Day Trip/.hidden', Buffer.from('Skip')],
    ['Input/Controller.xml', mapping], ['Input/cover.png', image(10)], ['Input/notes.txt', Buffer.from('Extra')],
    ['Day Trip 2/index.html', Buffer.from('Another game')], ['outside.md', Buffer.from('About')]])
  const reads = [], transfers = [], requests = []
  const controller = new AbortController()
  function snapshot(revision, tracking) {
    const tree = publicTree(files)
    return {
      revision, discovered: { id: 'example.coast', policy: 'version' },
      index: () => tree,
      file(name, limit) {
        if (tracking) reads.push(name)
        return tree.verify(name, files.get(name), limit)
      },
      gameFile(name) {
        transfers.push(name)
        transfer?.({ files, controller, name })
        return files.get(name)
      },
      recheck() { if (tracking) recheck?.({ files, controller }); return revision }
    }
  }
  const source = () => snapshot(first, false)
  const accepted = await reviewStorefront(address, { reader: source })
  const { shop } = publicView(accepted, accepted.cache.bytes)
  const item = shop.items[profile ? 'example.pad' : 'example.trip']
  const spec = folderEntry(shop, item)
  function reader(request) {
    requests.push(request)
    return snapshot({ ...first, ...origin }, true)
  }
  return { shop, item, spec, source, files, reads, transfers, requests, controller,
    reader, active: () => true, signal: controller.signal }
}

module.exports = { folders, upstream }
