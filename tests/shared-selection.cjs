'use strict'
const assert = require('node:assert/strict')
const { libraryFixture, source, padSource } = require('./update-fixture.cjs')
const { SoftwareUpdates } = require('../src/updates/software.cjs')
const { releaseInfo } = require('../src/updates/manifest.cjs')
const { inspectRepository, receiveRepository } = require('../src/updates/public-package.cjs')
const { repository, next } = require('./repository.cjs')

// The update notice and the later export use independent readers. The
// installer must ask for the same public source, even if the candidate
// names another repository inside its own XML.
async function selection(t, controller = false, prepare) {
  const fixture = libraryFixture(t)
  prepare?.(fixture)
  const { library, xml, pad } = fixture
  const item = { kind: controller ? 'controller' : 'game', source: controller ? padSource : source }
  const revision = { source: item.source, commit: next }
  const text = (controller ? pad.replace(/ version="[^"]+" driver=/, ' version="2" driver=') :
    xml.replace('1.0</version>', '2</version>')).replace(item.source, source + '-unrelated')
  const manifest = Buffer.from(text)
  const service = (options = {}) => repository({ controller, manifest, ...options,
    revision: { ...revision, ...options.revision } })
  const api = service()
  const software = new SoftwareUpdates(library, {
    version: '0.0.0', changed() {}, allowed: () => true,
    repository() {
      return { select: () => api.revision,
        inspect: () => ({ ...api.revision, ...releaseInfo(item.kind, manifest) }) }
    }
  })
  const original = software.items.find(candidate => candidate.kind === item.kind)
  assert.ok(original)
  assert.equal(software.shared(original), undefined)
  assert.ok(await software.approve(software.review(false, original)))
  const shared = software.shared(original)
  assert.ok(shared)
  const settings = { ...api.settings, shared }
  const inspect = config => inspectRepository(item, { ...settings, ...config })
  const receive = (plan, config) => receiveRepository(item, plan, { ...settings, ...config })
  const event = ({ release }) => ({ ...item, hostVersion: '0.0.0', shared, release })
  return { ...fixture, item, api, software, original, shared, settings, service, inspect, receive, event }
}

module.exports = { selection }
