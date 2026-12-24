'use strict'
const { createHash, verify, KeyObject } = require('node:crypto')
const { githubSource, packageVersion, compareVersions } = require('../packages/identity.cjs')
const { validCommit } = require('./history.cjs')
const { targets } = require('../../targets.json')

const releases = new WeakSet()
const fields = ['format', 'application', 'source', 'commit', 'target', 'version', 'build', 'electron',
  'library', 'archiveBytes', 'archive', 'inventory', 'payload']
const digest = data => createHash('sha256').update(data).digest('hex')
const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) && !/^0+$/.test(value)
const domain = Buffer.from('TeleOS Universal distribution v1\0')

function check(value) {
  if (!value) throw new Error('Check the trusted publisher, source, package and release details.')
}

function systemVersion(value) {
  const version = packageVersion(value)
  check(!version.prerelease && version.normalized === value)
}

function archiveURL(record) {
  const suffix = record.target.startsWith('windows-') ? '.zip' : '.tar.gz'
  return record.source + '/releases/download/v' + record.version + '/TeleOS-Universal-' + record.target +
    '-' + record.archive.slice(0, 16) + suffix
}

// Only the independent installer supplies trust. No key or redirect from
// the package, catalog, command line or network response is accepted.
// Use the exact signed bytes. Re-encoding rejects duplicate fields, unknown
// fields, alternative number encodings, extra whitespace and invalid UTF-8.
function reviewRelease(bytes, signature, { key, source, target, url }) {
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 4096 &&
    Buffer.isBuffer(signature) && signature.length === 64 && key instanceof KeyObject &&
    key.type === 'public' && key.asymmetricKeyType === 'ed25519')
  const body = Buffer.from(bytes)
  check(verify(null, Buffer.concat([domain, body]), key, signature))
  const input = JSON.parse(body)
  const data = Object.fromEntries(fields.map(field => [field, input[field]]))
  check(body.equals(Buffer.from(JSON.stringify(data) + '\n')))
  check(data.format === 1 && data.application === 'TeleOS-Universal' && data.library === 'console-v1' &&
    validCommit(data.commit) && data.source === source && githubSource(source).url === source &&
    data.target === target && targets.some(item => item.id === target) &&
    Number.isSafeInteger(data.build) && data.build >= 1 && Number.isSafeInteger(data.archiveBytes) &&
    data.archiveBytes > 0 && data.archiveBytes <= 1024 ** 3 && hash(data.archive) &&
    hash(data.inventory) && hash(data.payload))
  systemVersion(data.version)
  systemVersion(data.electron)
  check(archiveURL(data) === url)
  const publisher = digest(key.export({ format: 'der', type: 'spki' }))
  const release = Object.freeze({ ...data, publisher, url, identity: digest(body) })
  releases.add(release)
  return release
}

function requireRelease(release) {
  check(releases.has(release))
}

function requireUpgrade(current, next) {
  requireRelease(current)
  requireRelease(next)
  check(current.publisher === next.publisher && current.source === next.source && current.target === next.target &&
    current.library === next.library && current.inventory !== next.inventory &&
    current.archive !== next.archive && next.build > current.build &&
    compareVersions(next.version, current.version) >= 0)
}

module.exports = { reviewRelease, requireRelease, requireUpgrade }
