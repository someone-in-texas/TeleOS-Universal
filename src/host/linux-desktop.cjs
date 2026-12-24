'use strict'
const fs = require('node:fs')
const { execFile, spawnSync } = require('node:child_process')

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

// Electron needs the switch before ready. Read just the screen reader
// preference, without changing the desktop or starting a separate bus.
function screenReaderEnabled({ env = process.env, available = systemTool, query = spawnSync } = {}) {
  const file = '/usr/bin/gdbus'
  const address = env.DBUS_SESSION_BUS_ADDRESS
  if (typeof address !== 'string' || address.length > 512 ||
      !/^unix:(?:path|abstract)=\/[A-Za-z0-9_./-]+(?:,guid=[a-fA-F0-9]{32})?$/.test(address) ||
      !available(file)) return false
  try {
    const result = query(file, [
      'call', '--session', '--dest', 'org.a11y.Bus', '--object-path', '/org/a11y/bus',
      '--method', 'org.freedesktop.DBus.Properties.Get', 'org.a11y.Status', 'ScreenReaderEnabled'
    ], { env: { DBUS_SESSION_BUS_ADDRESS: address, LC_ALL: 'C' }, cwd: '/', encoding: 'utf8',
      timeout: 350, killSignal: 'SIGKILL', maxBuffer: 256, stdio: ['ignore', 'pipe', 'ignore'] })
    return !result.error && !result.signal && result.status === 0 && result.stdout === '(<true>,)\n'
  } catch { return false }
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

module.exports = { systemTool, localX11, activeX11, wayland, screenReaderEnabled }
