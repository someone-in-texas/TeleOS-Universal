'use strict'
const path = require('node:path')
const { separateProject } = require('../packages/files.cjs')

function check(value) {
  if (!value) throw new Error('Save Data needs a private, persistent user data directory outside TeleOS')
}

function absolute(value, platform) {
  const paths = platform === 'win32' ? path.win32 : path.posix
  check(typeof value === 'string' && paths.isAbsolute(value) && !/[\p{Cc}\p{Cf}]/u.test(value))
  if (platform === 'win32') check(/^[a-z]:\\/i.test(value) && !value.slice(2).includes(':'))
  else check(!value.startsWith('//'))
  const folder = paths.normalize(value)
  check(value === folder && paths.dirname(folder) !== folder)
  return folder.endsWith(paths.sep) ? folder.slice(0, -1) : folder
}

// Resolve in the launcher, before substituting a disposable Chromium home.
// The installed preview already has its real OS directories at startup.
function userDataParent(platform, env, home, appData) {
  if (platform === 'win32') return absolute(env.LOCALAPPDATA, platform)
  if (platform === 'darwin') {
    return appData === undefined ? path.posix.join(absolute(home, platform), 'Library', 'Application Support') :
      absolute(appData, platform)
  }
  check(platform === 'linux')
  return env.XDG_DATA_HOME ? absolute(env.XDG_DATA_HOME, platform) : path.posix.join(absolute(home, platform), '.local', 'share')
}

function catalogDirectory(parent) {
  return path.join(parent, 'TeleOS Universal', 'Progress-v1')
}

function persistentParent(value, installation, scratch) {
  const parent = absolute(value, process.platform)
  const catalog = catalogDirectory(parent)
  for (const root of [installation, scratch]) {
    separateProject(catalog, root)
    separateProject(root, catalog)
  }
  return parent
}

function consoleParent({ env, checkout, preview, home, appData, scratch, disposable }) {
  const source = env.TELEOS_PROGRESS_PARENT
  delete env.TELEOS_PROGRESS_PARENT
  if (disposable) return scratch
  const parent = preview ? userDataParent(process.platform, env, home, appData) : source
  return persistentParent(parent, preview || checkout, scratch)
}

module.exports = { catalogDirectory, userDataParent, persistentParent, consoleParent }
