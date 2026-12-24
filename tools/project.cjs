'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { directory, info, portable, readDirect } = require('../src/packages/files.cjs')
const { client, verifyRoot } = require('../src/updates/local-git.cjs')
const { validate } = require('./validate.cjs')

const types = new Map([
  ['game', ['MyCartridges', '--validate-cartridge']],
  ['controller', ['MyControllers', '--validate-controller']],
  ['shop', [path.join('MyShops', 'Projects'), '--validate-shop']]
])

function check(value) {
  if (!value) throw new Error('Check the exact project folder and its workspace.')
}

// An author works in a separate workspace. The console's owned library
// includes receipts and progress. No auto-discovery, no path expansion.
function location(kind, folder) {
  check(types.has(kind) && typeof folder === 'string' && path.isAbsolute(folder) &&
    path.resolve(folder) === folder && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(folder))
  const [relative, mode] = types.get(kind)
  const name = path.basename(folder)
  check(portable(name) && [...name].length <= 64 && !/\.asar$/i.test(name))
  const parent = path.dirname(folder)
  const initial = directory(parent)
  const workspace = kind === 'shop' ? path.dirname(path.dirname(parent)) : path.dirname(parent)
  check(path.join(workspace, relative) === parent && path.dirname(workspace) !== workspace)
  function current() {
    directory(parent, initial)
    check(!info(path.join(parent, '.git')) && !info(path.join(workspace, 'owner')) &&
      !info(path.join(workspace, 'running')) && !info(path.join(parent, 'owner')))
  }
  current()
  return { folder, name, parent, mode, current }
}

function validateProject(kind, folder) {
  const { mode, current } = location(kind, folder)
  const original = directory(folder)
  const result = validate(mode, [folder])
  current()
  directory(folder, original)
  return result
}

// Keep this separate from validation. A caller preparing a local checkpoint
// supplies a trusted absolute Git executable and an existing empty scratch
// folder. No init, status refresh, staging, commits or changes to the parent.
function checkpoint(kind, options) {
  const scope = location(kind, options.root)
  const root = directory(scope.folder)
  const dot = directory(path.join(scope.folder, '.git'))
  const git = client(options)
  const before = verifyRoot(git)
  const instructions = []
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    const file = path.join(scope.folder, name)
    if (info(file)) {
      readDirect(file, 256 * 1024, true)
      instructions.push(name)
    }
  }
  scope.current()
  directory(scope.folder, root)
  directory(path.join(scope.folder, '.git'), dot)
  check(verifyRoot(git) === before)
  return Object.freeze({ independent: true, instructions: Object.freeze(instructions) })
}

// Check names without calling a discovered executable, recursing through
// home directories or returning local paths. A match still needs review.
function available({ search = process.env.PATH, platform = process.platform, home } = {}) {
  const windows = platform === 'win32'
  const folders = (search || '').split(windows ? ';' : ':')
    .filter(folder => path.isAbsolute(folder) && path.normalize(folder) === folder && !folder.startsWith('\\\\'))
  function found(file) {
    try {
      fs.accessSync(file, windows ? fs.constants.F_OK : fs.constants.X_OK)
      return fs.statSync(file).isFile()
    } catch { return false }
  }
  const tools = ['git', 'node', 'ffmpeg', 'cwebp', 'blender']
  const result = Object.fromEntries(tools.map(name => [name,
    folders.some(folder => found(path.join(folder, name + (windows ? '.exe' : ''))))]))
  if (platform === 'darwin' && !result.blender) {
    const apps = ['/Applications']
    if (home && path.isAbsolute(home)) apps.push(path.join(home, 'Applications'))
    result.blender = apps.some(dir => found(path.join(dir, 'Blender.app/Contents/MacOS/Blender')))
  }
  return result
}

function run([action, kind, folder, binary, scratch, ...rest]) {
  check(rest.length === 0)
  if (action === '--tools' && kind === undefined) {
    const found = available({ home: process.env.HOME })
    return Object.entries(found).map(([name, yes]) => name + (yes ? ' found' : ' not detected'))
  }
  if (action === '--check' && binary === undefined) return validateProject(kind, folder)
  check(action === '--checkpoint' && binary && scratch)
  const report = checkpoint(kind, { root: folder, binary, scratch })
  return ['Independent Git root verified.', ...report.instructions.map(name => 'Read ' + name + ' before editing.'),
    'Inspect changes and staged paths separately. No commit or publication was made.']
}

if (require.main === module) {
  try { console.log(run(process.argv.slice(2)).join('\n')) } catch {
    console.error('Check the operation, project type, absolute paths and files. No changes made.')
    process.exitCode = 64
  }
}

module.exports = { location, validateProject, checkpoint, available }
