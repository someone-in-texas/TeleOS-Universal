'use strict'
const { catalog } = require('../src/packages/catalog.cjs')
const { seed } = require('../src/packages/gallery.cjs')
const { reviewStorefront } = require('../src/updates/storefront.cjs')
const { commit, xml, publicFiles } = require('./public-gallery.cjs')
const address = 'https://github.com/example/market'
const first = { source: address, owner: '910', repository: '912', branch: 'main', commit }

function market({ version = '1.0', policy, target, fields, transform } = {}) {
  const content = xml(version, target, fields).toString()
    .replace(seed.id, 'example.market').replace('Test Gallery', 'Market').replace('TeleOS', 'Example')
    .replace('</version>', '</version>' + (policy ? '<updatePolicy>' + policy + '</updatePolicy>' : ''))
  return Buffer.from(transform ? transform(content) : content)
}

function remote(options = {}) {
  const bytes = options.xml ?? market()
  const api = publicFiles({ xml: bytes, ...options })
  const packages = publicFiles(options)
  const requests = []
  async function reader({ source, current }, signal) {
    requests.push({ source, current })
    const { id, policy } = catalog(bytes)
    const access = await api.reader({ ...first, source, kind: 'shop' }, signal)
    const accepted = current && {
      revision: Object.fromEntries(Object.keys(first).map(key => [key, current[key]])),
      index: options.acceptedIndex ?? access.index, file: options.accepted ?? access.file
    }
    return { ...access, accepted, tag: options.tag, discovered: options.discovered ?? { id, policy } }
  }
  return { ...api, requests, reader, listings: packages, packages: packages.reader }
}

async function opened(options = {}) {
  return reviewStorefront(options.origin?.source ?? address, remote(options))
}
module.exports = { address, first, market, remote, opened }
