'use strict'
const { createHash } = require('node:crypto')
const { parse, check, single, structure, plain, minimumVersion } = require('./xml.cjs')
const { packageVersion, githubSource, updatePolicy, trimmed } = require('./identity.cjs')
const { mediaPath, localAssetPath, packageListing } = require('./listing.cjs')
const { artInfo } = require('./art.cjs')
const { displayText } = require('./characters.cjs')

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const codec = require('../../vendor/contract/saves/v1/SaveCodec.js')(digest)
const validator = require('../../vendor/contract/saves/v1/SaveValidator.js')(codec)
const entryDigestLimit = 2 * 1024 ** 2
const gameFields = ['title', 'developer', 'version', 'updated', 'genre', 'description',
  'controls', 'players', 'runtime', 'input', 'developerLog', 'icon', 'repository', 'updatePolicy',
  'minimumTeleOSVersion', 'shopListing', 'portableSaves']
const migrationFile = 'teleos-save-migration.json'
const labels = new Set(['title', 'developer', 'genre', 'description', 'controls', 'version', 'updated'])
const manifestLimit = 8 * 1024 ** 2
const localText = {
  stringValue: tag => labels.has(tag) || !gameFields.includes(tag),
  literals: new Set(['minimumTeleOSVersion', 'repository', 'updatePolicy'])
}
const installedXML = { ...localText, reserved: 'minimumTeleOSVersion' }

// An existing package can occupy an ID even if its runtime, minimum
// version or other declarations are invalid. Read only its identity,
// using the same XML syntax and whitespace rules as local discovery.
function claimedGameID(bytes) {
  const { id } = parse(bytes, manifestLimit, localText).attrs
  return id && trimmed(id)
}

function gameID(value) {
  return typeof value === 'string' && value.length <= 120 && value.split('.').every(part =>
    /^[a-z][a-z0-9-]{0,62}$/.test(part) && !part.endsWith('-'))
}

function html(value, path) {
  check(/\.html?$/i.test(path(value)), 'Expected a local HTML file')
  return value
}

function decimal(text, min, max) {
  check(typeof text === 'string' && /^\+?\d+$/.test(text) && Number(text) >= min && Number(text) <= max)
  return Number(text)
}

// This is a private parse tree. Normalize installed games only.
// Shop snapshots and release declarations continue to require exact
// asset paths. Always hash the original bytes, never a rewritten XML file.
function installedFields(root) {
  function normalize(node) {
    for (const key of Object.keys(node.attrs)) node.attrs[key] = trimmed(node.attrs[key])
  }
  normalize(root)
  // The XML reader already checked the whole tree for hidden minimum
  // requirements. Only recognized direct children define a cartridge.
  root.children = root.children.filter(child => gameFields.includes(child.tag))
  for (const child of root.children) {
    if (['players', 'input', 'runtime', 'icon', 'developerLog'].includes(child.tag)) normalize(child)
    if (child.tag === 'developerLog') {
      for (const source of child.children) {
        normalize(source)
        source.children.forEach(normalize)
      }
    }
  }
}

// Older cartridges can leave display fields blank. This does not apply
// to a repository, policy, minimum version or package listing.
function label(root, tag, limit, { allowBlank = true, installed = false } = {}) {
  const field = single(root, tag)
  if (!field) return
  const display = installed && labels.has(tag)
  check(!field.children.length)
  if (!display) check(!field.mixed && !field.comments && !Object.keys(field.attrs).length)
  const value = trimmed(field.text.replace(/^\uFEFF/, ''))
  if (!value && allowBlank) return
  if (!display) return plain(value, limit)
  check(displayText(value, limit, tag === 'description' || tag === 'controls'), 'Invalid cartridge text')
  return value
}

function logSource(log, asset) {
  const node = single(log, 'source')
  if (!node) return
  structure(node, ['html', 'assets'], ['import'])
  const imports = new Map()
  for (const item of node.children) {
    structure(item, ['path', 'bundle'])
    const path = asset(item.attrs.path), bundle = asset(item.attrs.bundle)
    const star = bundle.indexOf('*')
    check(!imports.has(path) && /\.(?:js|mjs|css)$/.test(bundle) &&
      (star === -1 || (star === bundle.lastIndexOf('*') && star > bundle.lastIndexOf('/'))))
    imports.set(path, bundle)
  }
  const { assets } = node.attrs
  return { html: html(node.attrs.html, asset), assets: assets === undefined ? undefined : asset(assets), imports }
}

function cover(icon, asset) {
  if (!icon) return
  check(!icon.children.length && Object.keys(icon.attrs).length === 1)
  if (icon.attrs.encoding === 'base64') {
    const text = icon.text.replace(/\s+/gu, '')
    const bytes = Buffer.from(text, 'base64')
    check(bytes.toString('base64') === text, 'Invalid inline cover')
    return { bytes }
  }
  check(!icon.text.trim())
  return { src: asset(icon.attrs.src) }
}

// An update check reads the declaration alone. It does not fetch artwork,
// open the game or confer permission to run it.
function saveContract(game, raw, sources) {
  if (!game.portable) return null
  check(Buffer.isBuffer(raw) && raw.length && raw.length <= 131072, 'Missing or oversized save validator')
  const rules = new TextDecoder('utf-8', { fatal:true, ignoreBOM:true }).decode(raw)
  const { id, info: { title, version }, portable: { model, slots, schema } } = game
  const c = { api:1, id, title, version:version || null, model, slots, schema, rules }
  if (sources !== undefined) {
    check(Buffer.isBuffer(sources) && sources.length && sources.length <= 32768, 'Missing or oversized save migration')
    c.migration = new TextDecoder('utf-8', { fatal:true, ignoreBOM:true }).decode(sources)
    c.manifest = game.manifest
  }
  validator.contract(c)
  return Object.freeze(c)
}

function declaration(bytes, { installed = false, localPaths = installed } = {}) {
  const asset = localPaths ? localAssetPath : mediaPath
  const root = parse(bytes, manifestLimit, installed ? installedXML : undefined)
  if (installed) installedFields(root)
  const { id } = root.attrs
  check(root.tag === 'cartridge' && root.attrs.schema === '1' && gameID(id), 'Invalid cartridge identity')
  structure(root, ['id', 'schema'], gameFields)
  const detail = (tag, limit) => label(root, tag, limit, { installed })
  const title = detail('title', 80)
  const runtime = single(root, 'runtime')
  check(title && runtime?.attrs.type === 'web', 'A title and web runtime are required')
  structure(runtime, ['type', 'root', 'entry', 'network', 'suspension', 'viewportWidth'])
  const { root: site = '.', network = 'offline', suspension = 'managed', viewportWidth } = runtime.attrs
  check(['offline', 'https'].includes(network) && ['managed', 'cooperative'].includes(suspension))
  const prefix = site === '.' ? '' : asset(site) + '/'
  const entry = html(runtime.attrs.entry ?? 'index.html', asset)
  const portable = single(root, 'portableSaves')
  let saves
  if (portable) {
    structure(portable, ['api','model','slots','schema','validator'])
    const { api, model, slots, schema, validator: path } = portable.attrs
    check(api === '1' && ['shared','independent'].includes(model) && path &&
      /^[1-9][0-9]{0,9}$/.test(slots) && /^[1-9][0-9]{0,9}$/.test(schema),
    'Unsupported save declaration. Existing progress is protected')
    saves = { model, slots:decimal(slots,1,model === 'shared' ? 1 : 32),
      schema:decimal(schema,1,2147483647), path:asset(path) }
  }
  const reader = single(root, 'developerLog')
  let log, source
  if (reader) {
    structure(reader, ['src'], ['source'])
    log = html(reader.attrs.src, asset)
    check(log !== entry, 'Missing or invalid developer log')
    source = logSource(reader, asset)
  }
  const input = single(root, 'input')
  if (input) structure(input, ['gamepads', 'controllerPanel', 'windowedOnly'])
  const { gamepads = 'standard', controllerPanel, windowedOnly } = input?.attrs || {}
  check(['standard', 'horipad-native'].includes(gamepads))
  // For installed games both selectors share the Mac reader's manifest
  // budget. Decoding predefined and numeric entities cannot expand it.
  // The one-use startup reply sends these strings only to the game.
  if (!installed) {
    for (const selector of [controllerPanel, windowedOnly]) {
      check(!selector || Buffer.byteLength(selector) <= 1024, 'Input selector is too long')
    }
  }
  const players = single(root, 'players')
  if (players) structure(players, ['min', 'max'])
  const minPlayers = decimal(players?.attrs.min ?? '1', 1, 4)
  const maxPlayers = decimal(players?.attrs.max ?? '1', minPlayers, 4)
  const updated = detail('updated', 10)
  if (updated) {
    const date = new Date(updated + 'T00:00:00Z')
    check(/^\d{4}-\d\d-\d\d$/.test(updated) && date.getUTCFullYear() >= 1 &&
      date.toISOString().slice(0, 10) === updated, 'Invalid update date')
  }
  const declared = label(root, 'updatePolicy', 16, { allowBlank: false })
  // A numeric policy requires a plain version. A commit-tracked or
  // unversioned game can have an ordinary display label here.
  const version = declared && declared !== 'commit' ? label(root, 'version', 32) : detail('version', 32)
  const minimum = minimumVersion(root)
  if (minimum) packageVersion(minimum)
  const repository = label(root, 'repository', 240, { allowBlank: false })
  const info = Object.freeze({
    id, title, version, minPlayers, maxPlayers, updated, developer: detail('developer', 100),
    genre: detail('genre', 40), description: detail('description', 480),
    controls: detail('controls', 360), hasLog: !!log
  })
  const metadata = Object.freeze({
    id, title, version, minPlayers, maxPlayers, managed: suspension === 'managed', rawHoripad: gamepads === 'horipad-native',
    panel: controllerPanel ?? null, windowedOnly: windowedOnly ?? null,
    viewportWidth: viewportWidth === undefined ? null : decimal(viewportWidth, 640, 3840)
  })
  return { id, info, metadata, entry, log, source, prefix, network, minimum, playersDeclared: !!players,
    ...(saves && { portable:saves }),
    manifest: digest(bytes), repository: repository && githubSource(repository).url,
    policy: updatePolicy(declared, version), listing: packageListing(root),
    icon: cover(single(root, 'icon'), asset) }
}

function withCover(game, files, shop) {
  if (game.icon) {
    const { src } = game.icon
    const bytes = game.icon.bytes ?? files.get(src, (shop ? 4 : 5) * 1024 ** 2)
    const { width, height, format } = artInfo(bytes, shop ? src : undefined, shop)
    game.icon = { width, height, format, bytes, src }
  }
  return game
}

// A remote catalog can prove a page exists in its checked Git tree
// without downloading HTML. No game or launch hash comes from this path.
function gameListing(files, page) {
  const game = declaration(files.get('cartridge.xml'))
  const { prefix, entry, log } = game
  if (game.portable) game.saves = saveContract(game, files.get(prefix + game.portable.path,131072))
  check(page(prefix + entry) === true && (!log || page(prefix + log) === true), 'Check the listed game pages')
  return withCover(game, files, true)
}

function readGame(files, { shop = false } = {}) {
  const game = declaration(files.get('cartridge.xml'), { installed: !shop })
  const { prefix, entry, log } = game
  // Catalog previews do not authorize a launch. Check the optional companion
  // against the actual package during installation and again when reopening.
  const name = prefix + migrationFile
  let sources
  if (files.has?.(name)) {
    check(game.portable, 'A save migration file requires portableSaves')
    sources = files.get(name,32768)
    check(sources, 'Missing save migration')
  }
  if (game.portable) game.saves = saveContract(game, files.get(prefix + game.portable.path,131072),sources)
  const page = files.get(prefix + entry)
  check(page?.length, 'Missing cartridge entry')
  if (log) check(files.get(prefix + log)?.length, 'Missing or invalid developer log')
  const entryHash = page.length <= entryDigestLimit ? digest(page) : null
  game.info = Object.freeze({ ...game.info, entryHash })
  return withCover(game, files, shop)
}

module.exports = { readGame, gameListing, gameID, claimedGameID, declaration, entryDigestLimit, saveContract, migrationFile }
