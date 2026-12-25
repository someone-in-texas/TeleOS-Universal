'use strict'
const { openHome } = require('../runtime/cartridge.cjs')
const { GameLibrary } = require('../runtime/library.cjs')
const { gameID } = require('../packages/cartridge.cjs')
const { History } = require('./history.cjs')
const { existingBase, openStorage, previewBase, requestMark } = require('./storage.cjs')
const { mark } = require('./unread.cjs')

// The raw Mac archive launches Electron with the verified app path. The
// other previews embed their application and pass only the two arguments.
function previewRequest(app, argv) {
  const args = argv.slice(argv[1] === app ? 2 : 1)
  if (!args.some(arg => /^--mark-unread(?:=|$)/i.test(arg))) return
  if (args.length !== 2 || args[0] !== '--mark-unread' || !gameID(args[1])) return {}
  return { id: args[1] }
}

async function markInstalled(app, target, local, id, options) {
  if (!gameID(id)) throw new Error('Invalid cartridge ID')
  const home = openHome(app, target)
  const base = local && existingBase(local, home.profilePreview)
  if (!base) return { status: 64, ids: [] }
  let storage
  try {
    storage = openStorage(base)
  } catch (error) {
    if (error.code === 'CONSOLE_RUNNING') return requestMark(base, id, options)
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

function report(result, id) {
  if (result.status === 0) console.log('Marked ' + id + ' as unread.')
  else if (result.status === 64) {
    const games = result.ids.length ? result.ids.join(', ') : 'none in this console'
    console.error('Use --mark-unread with an installed cartridge ID (' + games + ').')
  } else return failed()
  return result.status
}

function failed() {
  console.error('Could not confirm the badge. Check the selected build and library or use Mark as Unread in Game Details.')
  return 74
}

async function previewMark(app, target, root, appData, request) {
  if (!request.id || !appData) {
    console.error('Use --mark-unread with exactly one cartridge ID.')
    return 64
  }
  try {
    const base = previewBase(appData, root, true)
    return report(await markInstalled(app, target, base, request.id, { beforeReady: true }), request.id)
  } catch { return failed() }
}

module.exports = { markInstalled, report, failed, previewRequest, previewMark }
