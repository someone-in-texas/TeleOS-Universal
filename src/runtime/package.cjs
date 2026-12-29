'use strict'
const { grant, relative } = require('./assets.cjs')
const { readGame } = require('../packages/cartridge.cjs')

function target(pattern, assets) {
  if (!pattern.includes('*')) return assets.has(pattern) ? pattern : null
  const [first, last] = pattern.split('*')
  const matches = [...assets.keys()].filter(name =>
    name.startsWith(first) && name.endsWith(last) && name.lastIndexOf('/') === first.lastIndexOf('/'))
  return matches.length === 1 ? matches[0] : null
}

function sourceMount(game, files, assets) {
  const { source } = game
  if (!source || !files.get(source.html)?.length) return
  const mount = new Map(assets)
  if (source.assets) {
    const prefix = source.assets + '/'
    let count = 0
    for (const [name, data] of files) {
      if (!name.startsWith(prefix)) continue
      const key = name.slice(prefix.length)
      if (!relative(key)) return
      mount.set(key, data)
      count++
    }
    if (!count) return
  }
  mount.set(game.log, files.get(source.html))
  const aliases = new Map()
  for (const [path, pattern] of source.imports) {
    const name = target(pattern, assets)
    if (!name || path === name || path === game.entry || path === game.log) return
    // Redirect via an import so relative URLs in the compiled module keep
    // the compiled file's base. No source compiler or script loader runs.
    const url = JSON.stringify('/' + name.split('/').map(encodeURIComponent).join('/'))
    const body = name.endsWith('.css') ? '@import url(' + url + ');' : 'import ' + url + ';'
    aliases.set(path, { target: name, bytes: Buffer.from(body) })
  }
  return grant(game, mount, aliases)
}

// Only call after verifying the entire package against the selected
// allowlist. The manifest supplies data, never execution permission.
function reviewedGame(files, { reviewNetwork = false } = {}) {
  const game = readGame(files)
  if (game.network !== 'offline' && reviewNetwork !== true) throw new Error('Online cartridges need a separate review')
  const assets = new Map()
  for (const [name, bytes] of files) {
    if (!relative(name)) throw new Error('Unexpected package path')
    if (name.startsWith(game.prefix)) assets.set(name.slice(game.prefix.length), bytes)
  }
  const access = grant(game, assets)
  const reader = sourceMount(game, files, assets)
  // Reopening a declared migration must also compare the bounded entry
  // digest, including a rebuild that changes only the HTML script links.
  const saves = game.saves?.migration ? Object.freeze({ ...game.saves, entryHash:game.info.entryHash }) : game.saves
  const cartridge = Object.freeze({ access, reader, metadata: game.metadata, network: game.network,
    ...(saves && { saves }) })
  if (game.network === 'https') requests.add(cartridge)
  return cartridge
}

// Only the main process can mint a one-use decision for the exact open
// snapshot. Reopening the same ID, or a log, requires a new decision.
const requests = new WeakSet()
const decisions = new WeakMap()

function allowOnce(cartridge) {
  if (!requests.has(cartridge)) throw new Error('This game has no network request')
  const permission = Object.freeze({})
  decisions.set(permission, cartridge)
  return permission
}

function consume(cartridge, permission) {
  if (!decisions.has(permission)) return false
  const owner = decisions.get(permission)
  decisions.delete(permission)
  return owner === cartridge
}

module.exports = { reviewedGame, allowOnce, consume }
