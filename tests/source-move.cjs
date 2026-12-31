'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { exported } = require('./activate.cjs')
const { game, pin, source, revised } = require('./public-gallery.cjs')
const { address, remote, market } = require('./storefront.cjs')
const { filename } = require('../src/packages/source-moves.cjs')
const { publicTree } = require('../src/checks/public-source.cjs')
const { PublicShops } = require('../src/runtime/public-shops.cjs')
const { ShopTrust } = require('../src/console/shop-trust.cjs')
const { reviewedShop } = require('../src/runtime/shops.cjs')
const { prepareSource, acceptSource } = require('../src/runtime/source-review.cjs')

function access(files, revision, extra = {}) {
  const index = publicTree(files)
  return { revision, head: revision, index: () => index,
    file: (name, max) => index.verify(name, files.get(name), max),
    gameFile: name => index.verify(name, files.get(name)),
    recheck: () => revision, ...extra }
}

const old = { url: source, owner: '123', repository: '456', path: 'Game', pin }
const destination = { url: 'https://github.com/example/stars', owner: '123', repository: '457', pin: '3'.repeat(40) }
function endpoint(tag, { url, owner, repository, path }) {
  return `<${tag} url="${url}" owner="${owner}" repository="${repository}"` +
    (path ? ` subdirectory="${path}"` : '') + '/>'
}
function publication(to = destination, options = {}) {
  const transform = text => text.replace(source, to.url).replace('owner="123" repository="456"',
    `owner="${to.owner}" repository="${to.repository}"`).replace('<subdirectory>Test Game</subdirectory>',
    to.path ? `<subdirectory>${to.path}</subdirectory>` : '')
  const current = remote({ xml: market({ transform, target: to.pin, fields: options.fields,
    version: options.version ?? '2' }), commit: options.commit ?? revised })
  const xml = '<sourceMoves format="1" shop="example.market"><move kind="cartridge" id="example.one">' +
    endpoint('from', old) + endpoint('to', to) +
    '<reason>One has a new home.</reason></move></sourceMoves>'
  current.files.set(filename, Buffer.from(xml))
  return current
}

async function fixture(t, config = {}) {
  const h = await exported(t)
  const id = 'example.one'
  const api = remote({ xml: market({ transform: text => text.replace('Test Game', 'Game') }) })
  const to = { ...destination, ...config.to }
  const next = publication(to, config)
  let library, store, installed
  const requests = [], transfers = []
  const prefix = to.path ? to.path + '/' : ''
  const files = new Map([[prefix + 'cartridge.xml', config.game ?? game('2.0')], [prefix + 'index.html', Buffer.from('New')]])
  const options = { active: () => true, signal: h.stop.signal, controller: false, acknowledged: true, confirm: () => true,
    async reader(request) {
      requests.push(request)
      const { source, owner, repository, pin: commit } = request
      const before = commit === pin
      const selected = before ? h.api.files : files
      const revision = { source, owner, repository, branch: 'main', commit,
        ...(before ? config.previous : config.destination) }
      return access(selected, revision, {
        gameFile(name) { transfers.push(name); return selected.get(name) },
        published() { return config.tag }
      })
    }
  }
  function open() {
    library = new PublicShops(h.storage, () => {
      h.home.shops = [...library.displays()].flatMap(entry => entry.view?.shop ?? [])
    }, () => true)
    h.home.shops = [...library.displays()].flatMap(entry => entry.view?.shop ?? [])
    options.library = h.library
    library.reader = next.reader
    store = options.store = library.store([...library.displays()][0]?.descriptor.key)
  }
  open()
  library.reader = api.reader
  store = options.store = await library.approve(await library.prepare(address, options), options)
  if (config.install) {
    const entry = reviewedShop(store.shop, store.shop.items[id])
    installed = await h.install({}, h.download, config.unrelated ? h.event : { ...h.event, ...entry })
    h.library.refresh()
  }
  if (config.trusted) new ShopTrust(h.storage).save(store.shop, true)
  await config.setup?.(h, store)
  library.reader = next.reader
  await store.refresh(options)
  return { h, id, installed, api, next, requests, transfers, files, options,
    get item() { return store.shop.items[id] }, get store() { return store },
    get shops() { return library }, get shop() { return store.shop },
    review: changes => prepareSource(store.shop, store.shop.items[id], { ...options, ...changes }),
    accept: (review, changes) => acceptSource(review, { ...options, ...changes }),
    cache: () => path.join(h.storage.publicShopFolder(), store.revision.contents + '.json'),
    reopen() { library.close(); h.reopen(); open() }
  }
}

module.exports = { fixture, access, publication, destination, old }
