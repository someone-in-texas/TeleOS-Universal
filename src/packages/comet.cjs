'use strict'
// Identity and content rules shared by setup, the Gallery and game updates.
// Neither a folder name nor the TeleOS prefix grants a game access to pilots.
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { check } = require('./xml.cjs')
const { readGame } = require('./cartridge.cjs')
const { fingerprint } = require('./project.cjs')
const { compareVersions, packageVersion } = require('./identity.cjs')
const pin = require('../../reference/comet-starter.json')

const source = 'https://github.com/someone-in-texas/Comet-Run-for-TeleOS'
const origin = Object.freeze({ source, owner: '225304264', repository: '1514345102', branch: 'main' })
const id = 'teleos.comet-run'
const sha = data => createHash('sha256').update(data).digest('hex')
const hashes = files => Object.fromEntries(Array.from(files, ([name, bytes]) => [name, sha(bytes)]))
const roots = new Set(['LICENSE', 'NOTICE', 'cartridge.xml', 'cover.jpg'])
const icon = 'de0443931e9126b073e0ad1c100bcb62114eddf5a0e357aca64af40a43f17d3e'
const runtime = /^site\/(?:[a-z][a-z0-9-]*\/)*[a-z][a-z0-9-]*\.(?:html|js|css|webp|jpg|json|mp3)$/
const asset = name => roots.has(name) || (name.length < 100 && runtime.test(name))
const max = 64 * 1024 ** 2

function official(row) {
  return row?.kind === 'game' && row.id === id && row.source === source && !row.privateSource &&
    row.owner === origin.owner && row.repository === origin.repository && row.branch === 'main' &&
    !row.subdirectory && row.network === 'offline' && row.policy === 'version'
}

function manifest(game) {
  check(game.id === id && game.repository === source && game.policy === 'version' &&
    game.network === 'offline' && game.prefix === 'site/' && game.entry === 'index.html' &&
    game.icon?.src === 'cover.jpg' && game.portable?.path === 'validators/pilot-v1.json')
}

function verified(files, release) {
  check(files.size <= 512 && [...roots].every(name => files.has(name)) &&
    [...files.keys()].every(asset) && sha(files.get('cover.jpg')) === icon)
  const game = readGame(files)
  manifest(game)
  check(game.info.version === release.version && (game.minimum ?? '0.0.0') === release.minimumTeleOSVersion)
  const digest = hashes(files)
  if (release.version === pin.release.version) check(isDeepStrictEqual(digest, pin.files))
  return { files, hashes: digest, release }
}

// Only the exact reviewed runtime can keep the previous built-in save origin.
// Project snapshots omit the two legal files, which are never executable.
function reviewed(files) {
  if (!files) return false
  if (files.size === Object.keys(pin.files).length - 2 &&
    [...files].every(([name, data]) => name !== 'LICENSE' && name !== 'NOTICE' && pin.files[name] === sha(data))) return true
  // Existing 5.0.0 starters stay installed across a console update. Bind
  // every path and byte to that reviewed runtime, including its manifest.
  return files.size === 103 &&
    fingerprint(files) === '7e7b8dcec08beb290e00fd84f536f2a82521827265fa270822c0c564350f1405'
}

function newest(bytes, version) {
  check(Buffer.isBuffer(bytes) && bytes.length <= 65536)
  const index = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes))
  check(index?.format === 1 && index.id === id && Array.isArray(index.releases) &&
    index.releases.length > 0 && index.releases.length <= 128)
  const seen = new Set()
  let best
  for (const row of index.releases) {
    for (const word of [row.version, row.minimumTeleOSVersion]) {
      packageVersion(word)
      check(/^\d+\.\d+\.\d+$/.test(word))
    }
    check(!seen.has(row.version) && typeof row.commit === 'string' && /^[a-f0-9]{40}$/.test(row.commit) &&
      typeof row.sha256 === 'string' && /^[a-f0-9]{64}$/.test(row.sha256) && Number.isSafeInteger(row.bytes) &&
      row.bytes >= 10240 && row.bytes <= max)
    seen.add(row.version)
    if (compareVersions(version, row.minimumTeleOSVersion) >= 0 &&
      compareVersions(row.version, best?.version ?? pin.release.version) > 0) best = row
  }
  return best
}

// A regular-file USTAR subset from the game's deterministic packager. Read
// in memory only. No tar shell, extended paths, links or executable modes.
function unpack(bytes, release = pin.release) {
  check(Buffer.isBuffer(bytes) && bytes.length === release.bytes && bytes.length <= max &&
    bytes.length % 10240 === 0 && sha(bytes) === release.sha256)
  let start = 0, previous = ''
  const files = new Map()
  while (start + 512 <= bytes.length && bytes[start]) {
    const h = bytes.subarray(start, start + 512)
    const string = (a, b) => h.toString('latin1', a, b).split('\0')[0]
    const octal = (a, b) => {
      const value = string(a, b)
      check(/^[0-7]+$/.test(value))
      return parseInt(value, 8)
    }
    const name = string(0, 100)
    const length = octal(124, 136)
    const sum = h.reduce((n, byte, i) => n + (i >= 148 && i < 156 ? 32 : byte), 0)
    check(name > previous && name.length < 100 && asset(name) && files.size < 512 &&
      string(100, 108) === '0000644' && string(156, 157) === '0' && string(257, 263) === 'ustar' &&
      !h.subarray(157, 257).some(Boolean) && !h.subarray(345).some(Boolean) && octal(148, 156) === sum &&
      length > 0 && length <= bytes.length - start - 512)
    previous = name
    start += 512
    files.set(name, bytes.subarray(start, start + length))
    start += Math.ceil(length / 512) * 512
  }
  check(start + 1024 <= bytes.length && !bytes.subarray(start).some(Boolean))
  return verified(files, release)
}

module.exports = { id, origin, pin, official, manifest, asset, newest, unpack, verified, reviewed }
