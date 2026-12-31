'use strict'
const path = require('node:path')
const { selection: projectFiles } = require('../src/packages/files.cjs')
const { check } = require('../src/packages/xml.cjs')
const { readShop } = require('../src/packages/shop.cjs')
const { project } = require('../src/packages/project.cjs')
const { personalProfile } = require('../src/input/manifest.cjs')
const { Profiles } = require('../src/input/profiles.cjs')
const { supportsUSB } = require('../src/input/usb.cjs')

const root = path.resolve(__dirname, '..')
const count = (n, label) => String(n) + ' ' + label + (n === 1 ? '' : 's')

function selection(value, filename, expected) {
  check(value && !value.startsWith('-'))
  return projectFiles(path.resolve(value), filename, expected)
}

function shopSource(value) {
  const name = 'TeleOS-Shop.xml'
  if (value === '--example') {
    const { files } = require('../reference/mac/orbit.json')
    const prefix = 'Shops/Orbit Arcade/'
    const expected = Object.fromEntries(Object.entries(files).filter(([k]) => k.startsWith(prefix))
      .map(([k, v]) => [k.slice(prefix.length), v]))
    return selection(path.join(root, '.local/inputs/orbit', prefix), name, expected)
  }
  if (value === '--gallery' || value === '--reference-gallery') {
    const { resources } = require('../vendor/contract/profiles/official.json')
    const gallery = resources.find(item => item.kind === 'shop' && item.id === 'org.teleos.game-gallery')
    if (value === '--reference-gallery') {
      return selection(path.join(root, 'out/official', gallery.destination), name, gallery.files)
    }
    const { seed } = require('../src/packages/gallery.cjs')
    const { filename } = require('../src/packages/source-moves.cjs')
    const base = selection(path.join(root, 'reference/mac/bundle', gallery.destination), name, gallery.files)
    const current = selection(path.join(root, 'reference/gallery-v1'), name,
      { [name]: seed.manifest, [filename]: seed.moves })
    check(current.has(filename))
    const file = key => key === name || key === filename ? current : base
    return { has: key => file(key).has(key), get: (key, max) => file(key).get(key, max) }
  }
  return selection(value, name)
}

function shopSummary(args) {
  check(args.length === 1)
  const shop = readShop(shopSource(args[0]))
  if (args[0] === '--gallery') require('../src/packages/gallery.cjs').included(shop)
  const lines = [
    [shop.name, shop.id, 'v' + shop.version, shop.policy + ' policy'].join(' · '),
    count(shop.shelves.length, 'collection') + ' · ' + count(shop.entries.length, 'distinct source')
  ]
  for (const shelf of shop.shelves) lines.push('  ' + shelf.name + ' · ' + count(shelf.members.length, 'listing'))
  if (shop.moves) lines.push('Source Moves 1 · declarations checked')
  let pending = 0
  for (const item of shop.entries) {
    const pkg = item.package
    if (!pkg) {
      pending++
      lines.push(['Unchecked ' + item.kind, item.repository, item.commit ?? 'unpinned'].join(' · '))
      continue
    }
    const row = [item.kind === 'game' ? 'Game' : 'Controller', pkg.info.title, pkg.id]
    if (pkg.info.version) row.push('v' + pkg.info.version)
    if (pkg.minimumAge !== undefined) row.push('ages ' + pkg.minimumAge + '+')
    row.push(count(item.pictures.length, 'screenshot'))
    lines.push(row.join(' · '))
  }
  lines.push('Valid shop format 1 · offline · ' + count(pending, 'GitHub source') + ' unchecked')
  return lines
}

function profileSummary(args) {
  check(args.length === 1 || (args.length === 3 && args[1] === '--report'))
  const name = 'Controller.xml'
  const profile = personalProfile(selection(args[0], name).get(name, 65536))
  const lines = [[profile.name, profile.id, profile.driver, 'v' + profile.version].join(' · ')]
  if (args.length === 3) {
    const { reader } = new Profiles().addPersonal(profile)
    // The offline Mac validator removes whitespace (including NEXT LINE,
    // excluding a byte order mark), then parses each pair as UInt8.
    const hex = args[2].replace(/\p{White_Space}+/gu, '')
    check(reader && hex.length === reader.bytes * 2)
    const bytes = Buffer.alloc(reader.bytes)
    for (let i = 0; i < bytes.length; i++) {
      const pair = hex.slice(i * 2, i * 2 + 2)
      check(/^(?:[0-9a-fA-F]{2}|\+[0-9a-fA-F]|-0)$/.test(pair))
      bytes[i] = Number.parseInt(pair, 16)
    }
    const state = reader.decode(reader.id, bytes)
    check(state)
    lines.push('Buttons ' + JSON.stringify(state.buttons), 'Axes ' + JSON.stringify(state.axes),
      'Home ' + state.home + ' · Capture ' + state.capture)
  }
  if (supportsUSB(profile)) lines.push('USB profile SHA-256 ' + profile.manifest)
  return lines
}

function gameSummary(args) {
  check(args.length === 1 && args[0] && !args[0].startsWith('-'))
  const { game, files, total, fingerprint } = project(path.resolve(args[0]))
  const { id, info, metadata, log, network, minimum, policy } = game
  const { title, version, minPlayers, maxPlayers } = info
  const players = minPlayers === maxPlayers ? count(maxPlayers, 'player') : minPlayers + '–' + maxPlayers + ' players'
  return [
    [title, id, version && 'v' + version].filter(Boolean).join(' · '),
    [players, network, metadata.managed ? 'managed' : 'cooperative', log ? 'developer log' : 'no log'].join(' · '),
    [minimum && 'Requires TeleOS ' + minimum, policy && policy + ' policy'].filter(Boolean).join(' · '),
    count(files.size, 'file') + ' · ' + total + ' bytes',
    'Snapshot SHA-256 ' + fingerprint,
    'Valid cartridge schema 1 · no game code executed'
  ].filter(Boolean)
}

function validate(mode, args) {
  if (mode === '--validate-cartridge') return gameSummary(args)
  if (mode === '--validate-shop') return shopSummary(args)
  if (mode === '--validate-controller') return profileSummary(args)
  throw new Error('Unknown validation mode')
}

if (require.main === module) {
  try {
    console.log(validate(process.argv[2], process.argv.slice(3)).join('\n'))
  } catch {
    console.error('Validation failed. Check the selection, format, local files and arguments.')
    process.exitCode = 64
  }
}

module.exports = { validate }
