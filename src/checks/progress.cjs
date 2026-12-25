'use strict'

// Only these labels and elapsed times can appear in a failure summary.
// Arbitrary child output can contain paths, URLs and game-supplied text.
const game = {
  load: 'Load game',
  first: 'First frame and boundaries',
  home: 'Home and media',
  log: 'Developer Log',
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
  home: 'Home, game and Gallery',
  input: 'Input reports',
  wireless: 'Wireless profiles',
  pads: 'Virtual controllers',
  installs: 'Example installs',
  local: 'Local games',
  stats: 'Play Stats',
  shops: 'Shop management',
  updates: 'Update checks',
  catalog: 'Catalog',
  repositories: 'Repositories',
  public: 'Public shops',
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

module.exports = { progress, lastStage }
