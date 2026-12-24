'use strict'
const { execFile, spawn } = require('node:child_process')
const fs = require('node:fs')
const { nativeHelper } = require('./native-helper.cjs')
const { classic } = require('../input/paired.cjs')

const { verify: verifyBluetooth, prepare } = nativeHelper('bluetooth')
const unavailable = 'Bluetooth service unavailable'
const maximum = 72 * 1024
const decoder = new TextDecoder('utf-8', { fatal: true })

function check(ok) {
  if (!ok) throw new Error(unavailable)
}

function keyValid(platform, key) {
  return typeof key === 'string' && (platform === 'linux' ?
    /^\/org\/bluez\/hci\d{1,5}\/dev_(?:[0-9A-F]{2}_){5}[0-9A-F]{2}$/.test(key) :
    /^[0-9A-F]{12}$/.test(key))
}

function response(data) {
  check(Buffer.isBuffer(data) && data.length <= maximum)
  const text = data.toString('latin1')
  const lines = text.split(text.includes('\r') ? '\r\n' : '\n')
  check(lines.shift() === 'B1' && lines.pop() === '' && lines.pop() === 'END' && lines.length <= 32)
  return lines
}

function parseList(data, platform) {
  const keys = new Set()
  return response(data).map(line => {
    const fields = /^P ([A-F0-9a-z/_]{1,64}) ([0-9A-F]{6}) ([01]) ((?:[0-9A-F]{2}){0,1024})$/.exec(line)
    check(fields && fields[0] === line)
    const [, key, code, connected, name] = fields
    check(keyValid(platform, key) && !keys.has(key))
    keys.add(key)
    const pad = { key, paired: true, connected: connected === '1', classOfDevice: parseInt(code, 16),
      name: decoder.decode(Buffer.from(name, 'hex')) }
    check(classic(pad))
    return pad
  })
}

function bridge(platform, invoke) {
  check(['darwin', 'linux', 'win32'].includes(platform))
  const adapter = {
    async list(signal) {
      return parseList(await invoke('B1 list\n', signal), platform)
    }
  }
  if (platform !== 'win32') {
    adapter.change = async ({ key, classOfDevice, connected }, signal) => {
      check(keyValid(platform, key) && classic({ classOfDevice, connected, paired: true }))
      const code = classOfDevice.toString(16).toUpperCase().padStart(6, '0')
      const lines = response(await invoke('B1 set ' + key + ' ' + code + ' ' + Number(connected) + '\n', signal))
      check(lines.length === 1 && ['OK', 'UNCHANGED'].includes(lines[0]))
      return lines[0] === 'OK'
    }
  }
  if (platform === 'darwin') {
    adapter.search = async signal => {
      const lines = response(await invoke('B1 find\n', signal))
      check(lines.length === 1 && lines[0] === 'DONE')
    }
  }
  return Object.freeze(adapter)
}

// Use a single bounded, private pipe per request. Keep names and device
// addresses out of arguments, errors, storage and the game process.
function exchange(executable, scratch, run = execFile) {
  const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}
  return (command, signal) => new Promise((resolve, reject) => {
    check(signal && !signal.aborted)
    const search = command === 'B1 find\n'
    const options = { cwd: scratch, env, windowsHide: true, encoding: 'buffer', maxBuffer: maximum,
      timeout: search ? 25500 : 18000, killSignal: 'SIGKILL' }
    let forced
    const child = run(executable(), [], options, (error, stdout) => {
      clearTimeout(forced)
      signal.removeEventListener('abort', stop)
      if (signal.aborted || error) reject(new Error(unavailable))
      else resolve(stdout)
    })
    function stop() {
      if (search) {
        // EOF asks GameController to stop discovery before closing the helper.
        child.stdin.end()
        forced = setTimeout(() => child.kill('SIGKILL'), 400)
      } else child.kill('SIGKILL')
    }
    signal.addEventListener('abort', stop, { once: true })
    child.stdin.on('error', () => child.kill('SIGKILL'))
    if (search) child.stdin.write(command)
    else child.stdin.end(command)
  })
}

function nativeBluetooth(root, id, scratch) {
  return bridge(process.platform, exchange(prepare(root, id, scratch), scratch))
}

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

function linuxSettings(desktop, available) {
  const gnome = ['/usr/bin/gnome-control-center', 'bluetooth']
  const kde = ['/usr/bin/systemsettings', 'kcm_bluetooth']
  const choices = /kde/i.test(desktop || '') ? [kde, gnome] : [gnome, kde]
  choices.push(['/usr/bin/blueman-manager'])
  return choices.find(([file]) => available(file))
}

// Settings is always a specific panel. No path, command line or URL is
// accepted from a renderer, device or controller profile.
function bluetoothSettings(platform, open, launch = spawn, available = systemTool) {
  const url = { darwin: 'x-apple.systempreferences:com.apple.BluetoothSettings',
    win32: 'ms-settings:bluetooth' }[platform]
  return async signal => {
    if (signal.aborted) return false
    if (url) {
      await open(url)
      return true
    }
    if (platform !== 'linux') return false
    const [file, ...args] = linuxSettings(process.env.XDG_CURRENT_DESKTOP, available) || []
    if (!file) return false
    return new Promise(resolve => {
      const env = { PATH: '/usr/bin:/bin' }
      for (const key of ['HOME', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS',
        'XDG_CURRENT_DESKTOP', 'XDG_RUNTIME_DIR', 'XDG_SESSION_TYPE', 'LANG', 'LC_ALL']) {
        if (process.env[key]) env[key] = process.env[key]
      }
      const child = launch(file, args, { env, cwd: '/', detached: true, stdio: 'ignore' })
      child.once('error', () => resolve(false))
      child.once('spawn', () => {
        child.unref()
        resolve(true)
      })
    })
  }
}

module.exports = { nativeBluetooth, verifyBluetooth, bluetoothSettings, linuxSettings, bridge, exchange }
