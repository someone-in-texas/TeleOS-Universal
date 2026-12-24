'use strict'
const fs = require('node:fs')
const { execFile } = require('node:child_process')

function systemTool(file) {
  try {
    for (const parent of ['/usr', '/usr/bin', file]) {
      const entry = fs.lstatSync(parent)
      if (entry.uid !== 0 || (entry.mode & 0o022) !== 0) return false
      if (parent === file ? !entry.isFile() || !(entry.mode & 0o001) : !entry.isDirectory()) return false
    }
    return true
  } catch { return false }
}

function wayland(platform = process.platform, env = process.env) {
  return platform === 'linux' && (!!env.WAYLAND_DISPLAY || env.XDG_SESSION_TYPE === 'wayland')
}

function localX11(platform = process.platform, env = process.env) {
  return platform === 'linux' && !env.WAYLAND_DISPLAY && (!env.XDG_SESSION_TYPE || env.XDG_SESSION_TYPE === 'x11') &&
    /^(?:unix)?:[0-9]{1,5}(?:\.[0-9]{1,3})?$/.test(env.DISPLAY || '')
}

// Electron can miss the focus event on X11 when a minimized window
// returns. Ask the window manager about the active ID only. Never query
// other application properties or keep any IDs.
async function activeX11(handle, { env = process.env, available = systemTool, query = execFile } = {}) {
  const file = '/usr/bin/xprop'
  if (!localX11('linux', env) || !Buffer.isBuffer(handle) || handle.length !== 4 ||
      !handle.readUInt32LE() || !available(file)) return false
  const expected = handle.readUInt32LE()
  const childEnv = { LC_ALL: 'C', DISPLAY: env.DISPLAY }
  for (const key of ['HOME', 'XAUTHORITY']) if (env[key]) childEnv[key] = env[key]
  return new Promise(resolve => {
    query(file, ['-root', '_NET_ACTIVE_WINDOW'], {
      env: childEnv, cwd: '/', timeout: 350, killSignal: 'SIGKILL', maxBuffer: 256, encoding: 'utf8'
    }, (error, output) => {
      const match = !error && /^_NET_ACTIVE_WINDOW\(WINDOW\): window id # 0x([0-9a-fA-F]{1,8})\n?$/.exec(output)
      resolve(!!match && Number.parseInt(match[1], 16) === expected)
    })
  }).catch(() => false)
}

module.exports = { systemTool, localX11, activeX11, wayland }
