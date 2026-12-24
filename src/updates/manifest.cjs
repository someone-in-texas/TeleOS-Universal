'use strict'
const { check } = require('../packages/xml.cjs')
const { declaration } = require('../packages/cartridge.cjs')
const { personalProfile } = require('../input/manifest.cjs')
const { updatePolicy } = require('../packages/identity.cjs')

function manifestFor(kind) {
  check(kind === 'game' || kind === 'controller')
  return kind === 'game' ? 'cartridge.xml' : 'Controller.xml'
}

function limitFor(kind) {
  manifestFor(kind)
  return kind === 'game' ? 8 * 1024 ** 2 : 65536
}

// An upstream declaration is a suggestion for a shared copy only.
// Transport identity must come from the selected repository itself.
function releaseInfo(kind, bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length && bytes.length <= limitFor(kind))
  const game = kind === 'game'
  // Release metadata can describe an installed project. Each source still
  // validates the paths of its own snapshot before any transfer or launch.
  const value = game ? declaration(bytes, { localPaths: true }) : personalProfile(bytes)
  const { id, minimum, repository: upstream, manifest: digest } = value
  const title = game ? value.info.title : value.name
  const version = game ? value.info.version : value.version
  const policy = game ? value.policy : value.updatePolicy
  const network = game ? value.network : 'offline'
  return Object.freeze({ kind, id, title, version, minimum, policy, network, digest, upstream })
}

function policyLabel(item) {
  if (item.pin) return 'Reviewed shop versions'
  const policy = updatePolicy(item.policy, item.version)
  if (policy === 'release') return 'Published releases'
  if (policy === 'version') return 'Newer versions'
  if (policy === 'commit') return 'Each commit'
  return item.commit ? 'Each commit (default)' : 'Shared copy default'
}

module.exports = { manifestFor, limitFor, releaseInfo, policyLabel }
