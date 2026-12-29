'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { directory, info, readDirect } = require('../src/packages/files.cjs')
const { reviewedGame } = require('../src/runtime/package.cjs')
const { personalProfile } = require('../src/input/manifest.cjs')
const { readShop } = require('../src/packages/shop.cjs')
const { location, validateProject } = require('./project.cjs')
const { cover } = require('./harbor-cover.cjs')

const root = path.resolve(__dirname, '..')
const description = {
  game: 'Open site/index.html or review this cartridge in Add Game. Change the walks in site/circuit.js to make new rounds.',
  controller: 'The synthetic vendor match is unique to this example. Replace it with one exact verified name before testing your device.',
  shop: 'This empty format 1 shop is ready for a collection. Use only local packages and previews that you have permission to share.'
}
const instructions = [
  'Work only inside this project. Check its own instructions and Git root before making a local checkpoint.',
  'Keep the project ID stable across versions. Keep private material and test results outside the game site.',
  'The included license covers the starter. Review rights to additions independently. Ask before publishing.'
]
const ignore = ['.local/', '.env', '.env.*', '*.key', '*.pem', '*.log', '.DS_Store', 'node_modules/',
  'playwright-report/', 'test-results/', 'coverage/', 'saves/', 'exports/', '']
const tag = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  .replaceAll("'", '&apos;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const xml = lines => Buffer.from(['<?xml version="1.0" encoding="UTF-8"?>', ...lines, ''].join('\n'))

function game(files, title, id) {
  for (const name of ['index.html', 'harbor.css', 'circuit.js', 'harbor.js']) {
    const input = readDirect(path.join(root, 'player', 'harbor', name), 65536)
    files.set('site/' + name, name !== 'index.html' ? input :
      Buffer.from(input.toString().replaceAll('Harbor Lights', () => title)))
  }
  files.set('cover.png', cover())
  const page = 'cartridge.xml'
  files.set(page, xml([
    '<cartridge schema="1" id="' + id + '">',
    '  <title>' + title + '</title>',
    '  <version>0.1.0</version>',
    '  <updatePolicy>version</updatePolicy>',
    '  <genre>Puzzle</genre>',
    '  <players min="1" max="1"/>',
    '  <description>Turn the tiles to guide sunlight across the harbor. Light three beacons.</description>',
    '  <controls>Arrows or D-pad to move. Enter or the bottom button turns. P or Start pauses. R or the top button resets.</controls>',
    '  <icon src="cover.png"/>',
    '  <runtime type="web" root="site" entry="index.html" network="offline" suspension="managed"/>',
    '</cartridge>'
  ]))
  reviewedGame(files)
  return page
}

function mapping(files, title, id) {
  const page = 'Controller.xml'
  files.set(page, xml([
    '<controller schema="1" id="' + id + '" name="' + title + '" version="0.1.0"',
    '            driver="gamecontroller" layout="standard" updatePolicy="version">',
    '  <match vendor="Workshop ' + id + '"/>',
    '  <buttons south="east" east="south"/>',
    '</controller>'
  ]))
  personalProfile(files.get(page))
  return page
}

function shop(files, title, id) {
  const page = 'TeleOS-Shop.xml'
  files.set(page, xml([
    '<shop format="1">',
    '  <id>' + id + '</id>',
    '  <name>' + title + '</name>',
    '  <publisher>Local studio</publisher>',
    '  <version>0.1.0</version>',
    '  <updatePolicy>version</updatePolicy>',
    '  <description>A shelf for personal projects.</description>',
    '</shop>'
  ]))
  readShop(files)
  return page
}

function available(parent, name) {
  const fold = value => value.normalize().toLowerCase()
  const wanted = fold(name)
  const stream = fs.opendirSync(parent)
  try {
    let remaining = 4096
    for (let item; (item = stream.readSync());) {
      if (--remaining < 0 || fold(item.name) === wanted) throw new Error('Choose a fresh project name.')
    }
  } finally { stream.closeSync() }
}

function create(kind, folder) {
  const { name, parent, current } = location(kind, folder)
  available(parent, name)
  // Generate a fresh identity without opening other projects, subscriptions
  // or settings. Keep it when editing or renaming the project later.
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20).replace(/^-+|-+$/g, '')
  const id = 'personal.' + kind + '.p' + (slug ? '-' + slug : '') + '-' + randomUUID().replaceAll('-', '')
  const files = new Map()
  const manifest = ({ game, controller: mapping, shop })[kind](files, tag(name.normalize()), id)
  files.set('LICENSE', readDirect(path.join(root, 'LICENSE'), 16384))
  const notes = ['# Personal ' + kind, '', description[kind], '', ...instructions]
  if (kind === 'game') notes.push(
    '', '## Saving progress', '',
    'This starter keeps no long-term progress. If you add scores, unlocks or checkpoints, ' +
      '**use Universal Saves spec 1 by default**. Keep device preferences local.',
    '',
    'Authors and coding agents can find working examples in `docs/game-saves.md` in TeleOS Universal. ' +
      'Choose independent files or one shared book. Add `portableSaves`, its validator and the save code together.',
    '',
    'When updating the game, preserve its ID and keep older saves readable. ' +
      'Test relaunch, transfer, cancellation and recovery with fictional progress before offering a migration.',
    '', '## Optional playtesting', '',
    'Use the quick pass in TeleOS Universal’s `docs/agent-game-testing.md` or the installed `GAME-TESTING.md`. ' +
      'Check menu directions and held buttons across transitions. Save the full checklist for a planned playtest.'
  )
  files.set('README.md', Buffer.from(notes.join('\n') + '\n'))
  files.set('.gitignore', Buffer.from(ignore.join('\n')))

  current()
  if (info(folder)) throw new Error('Choose a new project.')
  fs.mkdirSync(folder, { mode: 0o700 })
  const target = directory(folder)
  const site = path.join(folder, 'site')
  if (kind === 'game') fs.mkdirSync(site, { mode: 0o700 })
  const assets = kind === 'game' && directory(site)
  function ensure() {
    current()
    directory(folder, target)
    if (assets) directory(site, assets)
  }
  function write(name, bytes) {
    ensure()
    const file = path.join(folder, name)
    fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 })
    ensure()
    if (!readDirect(file, bytes.length).equals(bytes)) throw new Error('Unexpected project change.')
  }
  // Publish the definition last. On failure leave the new folder for
  // inspection. Never clean recursively, adopt an older folder or retry
  // over a partially written project.
  for (const [file, bytes] of files) if (file !== manifest) write(file, bytes)
  write(manifest, files.get(manifest))
  ensure()
  const summary = validateProject(kind, folder)
  return { id, summary }
}

if (require.main === module) {
  try {
    if (process.argv.length !== 4) throw new Error('Choose one project.')
    const { summary } = create(process.argv[2], process.argv[3])
    console.log(summary.join('\n'))
    console.log('Read README.md and review the files before making a local checkpoint.')
  } catch {
    console.error('Could not finish. Check the type, personal workspace and unused project name. Preserve any partial folder.')
    process.exitCode = 64
  }
}

module.exports = { create }
