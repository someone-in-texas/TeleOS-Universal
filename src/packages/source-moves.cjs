'use strict'

// The companion is publisher input. No element can convey trust, choose a
// commit, enable a download or supply a URL to an external-link handler.
const { createHash } = require('node:crypto')
const { parse, structure, optional } = require('./xml.cjs')
const { githubSource, trimmed } = require('./identity.cjs')
const { gameID } = require('./cartridge.cjs')
const { mediaPath } = require('./listing.cjs')
const { sourceKey } = require('./subscription.cjs')

const filename = 'TeleOS-Source-Moves.xml'
const limit = 65536
const digest = value => createHash('sha256').update(value).digest('hex')
const numeric = value => typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value) &&
  BigInt(value) <= 9223372036854775807n

// Present only fixed host messages. Network errors and publisher text
// are never interpolated into a recovery instruction.
class SourceMoveError extends Error {
  constructor(kind) {
    super(kind === 'evidence' ?
      'The old listing needs verification. Reconnect and refresh the original shop. Keep your subscription and game.' :
      kind === 'history' ?
        'A game changed sources without a matching declaration. Keep the shop and ask its publisher to check the source history.' :
        'Ask the publisher to check ' + filename + ' and the game’s complete source history.')
  }
}

function check(ok) {
  if (!ok) throw new SourceMoveError()
}

// Match XML whitespace exactly. JavaScript trim() also removes NBSP
// and an embedded byte order mark, neither of which is indentation.
function fields(node, attributes, children) {
  structure(node, attributes, children, text => text.replace(/[\t\n\r ]/g, ''))
}

function endpoint(node) {
  fields(node, ['url', 'owner', 'repository', 'subdirectory'])
  const { url, owner, repository, subdirectory } = node.attrs
  const { slug } = githubSource(url)
  check(url === 'https://github.com/' + slug && numeric(owner) && numeric(repository))
  if (subdirectory !== undefined) check(mediaPath(subdirectory) === subdirectory.normalize('NFC'))
  const address = url.toLowerCase()
  const source = address + (subdirectory ? '/' + subdirectory : '')
  return Object.freeze({ url, owner, repository, subdirectory, key: sourceKey(source), entryID: 'game/' + source })
}

function sameEndpoint(a, b) {
  return a?.key === b?.key && a?.owner === b?.owner && a?.repository === b?.repository
}

function readMoves(bytes, shop, entries = []) {
  try {
    check(Buffer.isBuffer(bytes) && bytes.length <= limit && !bytes.includes('<!'))
    const root = parse(bytes, limit)
    fields(root, ['format', 'shop'], ['move'])
    check(root.tag === 'sourceMoves' && root.attrs.format === '1' && root.attrs.shop === shop &&
      gameID(shop) && shop.includes('.') && root.children.length >= 1 && root.children.length <= 128)
    const names = new Map(), numbers = new Map(), owners = new Map(), people = new Map()
    const claimed = new Map(), paths = new Map()
    function bind(map, key, value) {
      check(!map.has(key) || map.get(key) === value)
      map.set(key, value)
    }
    function register({ url, owner, repository, key }, id) {
      const address = url.toLowerCase(), login = address.split('/')[3]
      bind(names, address, owner + '/' + repository)
      bind(numbers, repository, address)
      bind(owners, login, owner)
      bind(people, owner, login)
      bind(claimed, key, id)
    }
    for (const node of root.children) {
      fields(node, ['id', 'kind'], ['from', 'to', 'reason'])
      const { id, kind } = node.attrs
      check(kind === 'cartridge' && gameID(id) &&
        ['from,to', 'from,to,reason'].includes(node.children.map(n => n.tag).join(',')))
      const from = endpoint(node.children[0]), to = endpoint(node.children[1])
      const reason = optional(node, 'reason', 240, false)
      check(reason === undefined || reason === trimmed(reason))
      register(from, id)
      register(to, id)
      const steps = paths.get(id) ?? []
      check(steps.length < 8 && from.key !== to.key &&
        (!steps.length || sameEndpoint(steps.at(-1).to, from)) &&
        !steps.some(step => step.from.key === to.key || step.to.key === to.key))
      paths.set(id, Object.freeze([...steps, Object.freeze({ from, to, reason })]))
    }
    for (const entry of entries) {
      const { repository, subdirectory, identity, expectedID, commit, kind } = entry
      const id = entry.packageID ?? expectedID
      const key = sourceKey(entry.sourceKey)
      check(!claimed.has(key) || claimed.get(key) === id)
      if (repository && identity) {
        const address = repository.toLowerCase()
        check(!names.has(address) || names.get(address) === identity.owner + '/' + identity.repository)
        check(!numbers.has(identity.repository) || numbers.get(identity.repository) === address)
      }
      const destination = paths.get(id)?.at(-1).to
      if (!destination) continue
      check(kind === 'game' && id === expectedID && repository && /^[a-f0-9]{40}$/.test(commit) &&
        !/^0+$/.test(commit) && key === destination.key && destination.subdirectory === subdirectory &&
        identity?.owner === destination.owner && identity.repository === destination.repository)
    }
    return Object.freeze({ digest: digest(bytes), document: bytes.toString('base64'), paths })
  } catch { check(false) }
}

function preserves(previous, next) {
  if (!previous) return true
  for (const [id, path] of previous.paths) {
    const steps = next?.paths.get(id)
    if (!steps || !path.every(({ from, to }, i) =>
      sameEndpoint(from, steps[i]?.from) && sameEndpoint(to, steps[i]?.to))) return false
  }
  return true
}

// A missing file is proved by the complete, checked Git tree of the catalog
// commit. Any tree or file error aborts the refresh, including case aliases.
async function fetchMoves(access, files, signal) {
  signal?.throwIfAborted()
  const index = await access.index()
  const found = index.entries().filter(row => row.path.toLowerCase() === filename.toLowerCase())
  if (!found.length) return
  check(found.length === 1 && found[0].path === filename)
  index.file(filename, limit)
  const bytes = await access.file(filename, limit)
  signal?.throwIfAborted()
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= limit)
  files.set(filename, bytes)
}

module.exports = { filename, limit, SourceMoveError, readMoves, preserves, fetchMoves }
