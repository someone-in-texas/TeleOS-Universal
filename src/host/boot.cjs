'use strict'
const fs = require('node:fs')
const { spawn } = require('node:child_process')

// The Boot session owns the panel, its input devices and any credentials.
// The host can open one fixed program as the player and observe its exit.
// No executable, argument, environment or reply comes from a renderer.
const panel = '/usr/lib/teleos/system-settings'
function available(stat) {
  try {
    for (const path of ['/usr', '/usr/lib', '/usr/lib/teleos', panel]) {
      const entry = stat(path)
      if (entry.uid !== 0 || (entry.mode & 0o7022) || !(entry.mode & 1) ||
          (path === panel ? !entry.isFile() : !entry.isDirectory())) return false
    }
    return true
  } catch { return false }
}

function bootSettings(target, root, smoke, { env = process.env, stat = fs.lstatSync, launch = spawn } = {}) {
  const staged = /^\/home\/player\/\.teleos-console-[a-z0-9_]{8}\/TeleOS-Universal-linux-x64$/
  if (smoke || target !== 'linux-x64' || (root !== '/opt/teleos' && !staged.test(root)) ||
      env.TELEOS_BOOT_SESSION !== '1' || !available(stat)) return
  const session = { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }
  for (const key of ['DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR',
    'XDG_SESSION_TYPE', 'HOME', 'USER', 'LOGNAME']) {
    if (env[key]) session[key] = env[key]
  }
  return () => new Promise((resolve, reject) => {
    if (!available(stat)) return resolve(false)
    const child = launch(panel, [], { cwd: '/', env: session, stdio: 'ignore' })
    child.once('error', reject)
    child.once('close', code => resolve(code === 0))
  })
}

module.exports = { bootSettings }
