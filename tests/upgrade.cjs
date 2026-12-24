'use strict'
const { createHash } = require('node:crypto')
const { catalog } = require('../src/packages/catalog.cjs')
const { inspectPackage, receivePackage } = require('../src/updates/public-package.cjs')
const { source, mapping } = require('./public-package.cjs')
const { game } = require('./public-gallery.cjs')

function updateSource(h, installed, options = {}) {
  const controller = installed.kind === 'controller'
  const commit = options.commit ?? '2'.repeat(40)
  const manifest = controller ? Buffer.from(mapping.toString().replace('version="1.2"', 'version="1.3"')) :
    game('2.0', installed.id, '<updatePolicy>version</updatePolicy>')
  const api = source({ controller, manifest, ...options, revision: { commit, ...options.revision } })
  const bytes = Buffer.from(h.event.bytes.toString().replace(installed.commit, commit)
    .replace('<version>1.3.0</version>', '<version>1.4.0</version>'))
  const shop = catalog(bytes)
  const revision = { ...h.event.revision, commit: 'd'.repeat(40), version: shop.version,
    manifest: createHash('sha256').update(bytes).digest('hex') }
  const listing = shop.entries[0].id
  const upgrade = { installed, revision, listing }
  const spec = { ...api.spec, commit }
  const event = plan => ({ revision, listing, bytes, release: plan.release, hostVersion: '0.0.0' })
  const settings = { ...api, upgrade }
  async function request() {
    const plan = await inspectPackage(spec, settings)
    return { plan, event: event(plan), download: await receivePackage(spec, plan, settings) }
  }
  return { ...settings, spec, bytes, event, request }
}

module.exports = { updateSource }
