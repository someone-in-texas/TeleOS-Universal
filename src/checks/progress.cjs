'use strict'

// Only these labels and elapsed times can appear in a failure summary.
// Arbitrary child output can contain paths, URLs and game-supplied text.
const game = {
  load: 'Load game',
  first: 'First frame and boundaries',
  home: 'Home and media',
  log: 'Developer Log',
  source: 'Source log',
  compiled: 'Compiled log',
  api: 'Game API and scheduling',
  close: 'Close and recovery',
  input: 'Input and reload',
  render: 'Graphics and video',
  files: 'Network rules and files',
  race: 'Quick Race',
  timing: 'Frame timing',
  pressure: 'High resolution resize',
  campaign: 'Campaign',
  replay: 'Reopen and replay',
  exit: 'Close windows'
}

const home = {
  home: 'Home',
  layout: 'Home layout',
  receipts: 'Notifications and captures',
  settings: 'Settings',
  keys: 'Keyboard shortcuts',
  music: 'Menu music and shops',
  launch: 'Game launch',
  displays: 'Display recovery',
  capture: 'Game capture',
  checkpoint: 'Save checkpoint',
  saveTimeout: 'Checkpoint callback timeout',
  saveRejected: 'Checkpoint callback rejection',
  saveEmpty: 'Missing checkpoint payload',
  saveUnconfirmed: 'Unconfirmed checkpoint save',
  saveCompare: 'Suspended flight comparison',
  suspended: 'Suspended Home',
  log: 'Developer Log',
  gallery: 'Gallery',
  resume: 'Resume game',
  input: 'Input reports',
  wireless: 'Wireless profiles',
  pads: 'Virtual controllers',
  guestCard: 'Guest controller hint',
  guestMotor: 'Guest controller and rumble',
  guestHome: 'Guest controller Home',
  installs: 'Example installs',
  local: 'Local games',
  stats: 'Play Stats',
  shops: 'Shop management',
  shopImport: 'Shop import',
  shopAudio: 'Shop audio',
  shopNavigation: 'Shop navigation',
  shopLinks: 'Shop links',
  shopRefresh: 'Shop refresh',
  shopInstall: 'Shop install',
  shopOffline: 'Shop offline launch',
  shopStop: 'Shop game close',
  updates: 'Update checks',
  catalog: 'Catalog',
  repositories: 'Repositories',
  public: 'Public shops',
  shutdownGame: 'Shutdown game',
  shutdownPrompt: 'Shutdown prompt',
  shutdownRequest: 'Shutdown request',
  shutdownClose: 'Shutdown close',
  shutdownVerified: 'Shutdown verified',
  exit: 'Shutdown'
}

function group(key) {
  if (key === 'game') return ['Game', game]
  if (key === 'home') return ['Console', home]
}

function progress(key) {
  const [title, labels] = group(key)
  const start = performance.now()
  return stage => {
    if (!Object.hasOwn(labels, stage)) throw new Error('Unknown desktop check stage')
    const seconds = ((performance.now() - start) / 1000).toFixed(1)
    console.log(title + ' check +' + seconds + 's  ' + labels[stage])
  }
}

function lastStage(key, stdout) {
  const type = group(key)
  if (!type || typeof stdout !== 'string') return ''
  const [title, labels] = type
  for (const line of stdout.split(/\r?\n/).reverse()) {
    const match = /^(Game|Console) check \+(\d{1,3}\.\d)s  (.+)$/.exec(line)
    if (match && match[1] === title && Object.values(labels).includes(match[3])) {
      return 'Last stage at +' + match[2] + 's was ' + match[3] + '. '
    }
  }
  return ''
}

const graphicsWarning = 'Graphics process exited unexpectedly during a desktop check.'

// Smoke checks can still finish after Chromium restarts its GPU process.
// Retain that fact without printing child details or local device names.
function watchGraphics(app) {
  app.on('child-process-gone', (_event, details) => {
    if (details.type === 'GPU' && details.reason !== 'clean-exit') console.log(graphicsWarning)
  })
}

// The same 15-second deadline covers all three concurrent Home signals.
// Only fixed component names can be attached to a verification failure.
async function checkHomeStart(tasks) {
  const { deadline } = require('../runtime/session.cjs')
  const names = ['page', 'toolbar', 'renderer']
  const pending = new Set(names)
  const opened = tasks.map((task, index) => task.then(() => pending.delete(names[index])))
  try {
    await deadline(Promise.all(opened), 15000, 'Home did not start')
  } catch (error) {
    if (error?.message === 'Home did not start') {
      for (const name of pending) error.message += ' [waiting for ' + name + ']'
    }
    throw error
  }
}

// A cleanup error must fail an otherwise successful check. If both fail,
// keep the first failure's stack instead of losing the test location.
async function checkAndClose(check, close) {
  let failed = false
  try {
    return await check()
  } catch (error) {
    failed = true
    throw error
  } finally {
    try { await close() } catch (error) {
      if (!failed) throw error
      console.error('Desktop cleanup also failed')
    }
  }
}

module.exports = { progress, lastStage, graphicsWarning, watchGraphics, checkHomeStart, checkAndClose }
