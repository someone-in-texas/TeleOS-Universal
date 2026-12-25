'use strict'
const { build, takeProfile } = require('./build.cjs')
const { host } = require('./targets.cjs')
const { scratch } = require('./scratch.cjs')
const { openHome } = require('../src/runtime/cartridge.cjs')
const { GameLibrary } = require('../src/runtime/library.cjs')
const { gameID } = require('../src/packages/cartridge.cjs')
const { History } = require('../src/console/history.cjs')
const { existingBase, openStorage, requestMark } = require('../src/console/storage.cjs')
const { mark } = require('../src/console/unread.cjs')

function selection([flag, id, ...args]) {
  if (flag !== '--mark-unread' || !gameID(id)) return
  let profile
  try { profile = takeProfile(args) } catch { return }
  if (!args.length) return { id, profile }
  if (!profile && args.length === 2 && args[0] === '--bundle' &&
    /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(args[1])) return { id, bundle: args[1] }
}

async function markInstalled(app, target, local, id) {
  const home = openHome(app, target)
  const base = existingBase(local, home.profilePreview)
  if (!base) return { status: 64, ids: [] }
  let storage
  try {
    storage = openStorage(base)
  } catch (error) {
    if (error.code === 'CONSOLE_RUNNING') return requestMark(base, id)
    throw error
  }
  try {
    // Use the console's rules for installed, missing, pending and bundled
    // games. Discovery alone never installs anything or launches the game.
    new GameLibrary(app, target, storage, home)
    return mark(new History(storage), home.games, id)
  } finally {
    storage.close()
  }
}

async function main(args) {
  const input = selection(args)
  if (!input) {
    console.error('Usage: node tools/mark-unread.cjs --mark-unread ID [--bundle LABEL | --profile NAME [--root NAME=PATH]...]')
    return 64
  }
  const { id, bundle, profile } = input
  const target = host()
  const app = build(target, bundle, false, false, profile, true)
  const result = await markInstalled(app, target.id, scratch().local, id)
  if (result.status === 0) console.log('Marked ' + id + ' as unread.')
  else if (result.status === 64) {
    const games = result.ids.length ? result.ids.join(', ') : 'none in this console'
    console.error('Use --mark-unread with an installed cartridge ID (' + games + ').')
  } else throw new Error('Mark failed')
  return result.status
}

if (require.main === module) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }, () => {
    console.error('Could not confirm the badge. Check the selected build and library or use Mark as Unread in Game Details.')
    process.exitCode = 74
  })
}

module.exports = { markInstalled, selection }
