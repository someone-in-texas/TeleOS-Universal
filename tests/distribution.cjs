'use strict'
const { generateKeyPairSync, sign, createHash } = require('node:crypto')
const { reviewRelease } = require('../src/updates/system-release.cjs')
const { targets, electron } = require('../targets.json')
const { version } = require('../package.json')

const source = 'https://github.com/example/console'
const target = targets.find(t => t.platform === process.platform && t.arch === process.arch) || targets[0]
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

// One synthetic trust domain per test. Keys never leave the process.
// Do not add a command that signs user-selected files or production builds.
function issuer() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  function signBytes(bytes) {
    return sign(null, Buffer.concat([Buffer.from('TeleOS Universal distribution v1\0'), bytes]), privateKey)
  }
  function envelope(revision = 1, fields = {}) {
    const data = {
      format: 1, application: 'TeleOS-Universal', source, commit: sha('commit-' + revision).slice(0, 40),
      target: target.id, version, build: revision, electron, library: 'console-v1',
      archiveBytes: 512, archive: sha('archive-' + revision), inventory: sha('inventory-' + revision),
      payload: sha('payload-' + revision), ...fields
    }
    const bytes = Buffer.from(JSON.stringify(data) + '\n')
    const signature = signBytes(bytes)
    const suffix = String(data.target).startsWith('windows-') ? '.zip' : '.tar.gz'
    const url = data.source + '/releases/download/v' + data.version + '/TeleOS-Universal-' + data.target +
      '-' + String(data.archive).slice(0, 16) + suffix
    const trust = { key: publicKey, source, target: data.target, url }
    const review = extra => reviewRelease(bytes, signature, { ...trust, ...extra })
    return { data, bytes, signature, trust, review }
  }
  return { envelope, signBytes }
}

module.exports = { issuer, target, sha }
