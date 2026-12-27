'use strict'
const { spawn } = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')
const { Protocol, simulate, vibration } = require('./protocol.cjs')

function environment(profile, flag, platform = process.platform, stat = fs.lstatSync) {
  const env = {}
  for (const key of ['SystemRoot', 'WINDIR', 'LANG', 'LC_ALL']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'CFFIXED_USER_HOME',
    'TMPDIR', 'TEMP', 'TMP', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME']) env[key] = profile
  // Minimal Linux desktops can have libudev without a device manager.
  // Joystick and HIDAPI hotplug use different SDL discovery settings.
  const reader = flag === '--devices-reports' || flag === '--devices-switch'
  if (platform === 'linux' && (flag === '--devices' || reader)) {
    try {
      if (!stat('/run/udev', { throwIfNoEntry: false })) {
        if (reader) env.SDL_HIDAPI_UDEV = '0'
        else env.SDL_JOYSTICK_DISABLE_UDEV = '1'
      }
    } catch { /* Keep SDL defaults if the directory is inaccessible. */ }
  }
  return env
}

class HelperProcess {
  constructor(binary, flag, stream, onEvent, unavailable) {
    this.stream = stream
    const cwd = path.dirname(binary)
    const child = this.child = spawn(binary, [flag], {
      cwd, stdio: ['pipe', 'pipe', 'ignore'], env: environment(cwd, flag), windowsHide: true
    })
    const fail = () => {
      if (this.closing) return
      this.shutdownIssue ??= 'exit'
      this.close()
      unavailable()
    }
    this.fail = fail
    this.started = new Promise(resolve => { this.start = resolve })
    this.timeout = setTimeout(fail, 5000)
    this.done = new Promise(resolve => child.once('close', code => {
      fail()
      clearTimeout(this.kill)
      if (code !== 0) this.shutdownIssue ??= 'exit'
      if (this.stream.line) this.shutdownIssue ??= 'partial'
      resolve(!this.shutdownIssue)
    }))
    for (const emitter of [child, child.stdout, child.stdin]) emitter.on('error', fail)
    child.stdout.on('data', bytes => {
      // A final SDL message can straddle stdin.end(). Still validate the
      // rest of the pipe, but never route input after close. HID report
      // readers dispose their sources at close and cannot be read again.
      if (this.closing && !(stream instanceof Protocol)) return
      try {
        this.stream.read(bytes, event => {
          if (this.closing) return
          if (event.kind === 'ready') {
            clearTimeout(this.timeout)
            this.start(true)
          } else onEvent(event)
        })
      } catch {
        this.shutdownIssue ??= 'protocol'
        fail()
      }
    })
    child.stdin.write(this.stream.configuration)
  }

  write(line) {
    if (this.closing || this.stream.header || !this.child.stdin.writable ||
        this.child.stdin.writableLength >= 8192) return false
    this.child.stdin.write(line)
    return true
  }

  close() {
    if (!this.closing) {
      this.closing = true
      clearTimeout(this.timeout)
      this.start(false)
      this.child.stdin.end()
      this.kill = setTimeout(() => {
        if (this.child.kill('SIGKILL')) this.shutdownIssue ??= 'timeout'
      }, 1000).unref()
      this.stream.close?.()
    }
    return this.done
  }
}

class PadService extends HelperProcess {
  constructor({ binary, mode, version, profiles }, onEvent, unavailable) {
    const pending = new Map()
    super(binary, '--' + mode, new Protocol(mode, version, profiles), event => {
      if (event.kind === 'ack') {
        const reply = pending.get(event.serial)
        if (reply?.token === event.token) reply.finish(event.ok)
        return
      }
      if (event.kind === 'drop') {
        for (const reply of pending.values()) if (reply.token === event.token) reply.finish(false)
      }
      onEvent(event)
    }, unavailable)
    this.pending = pending
    this.next = 0
  }

  simulate(...args) {
    if (!this.stream.virtual || !this.write(simulate(...args))) throw new Error('Virtual service unavailable')
  }

  rumble(token, low, high, duration) {
    if (!this.stream.current.has(token) || this.closing) return Promise.resolve(false)
    if (this.next >= 0x7fffffff) {
      this.fail()
      return Promise.resolve(false)
    }
    const serial = ++this.next
    const line = vibration(token, serial, low, high, duration)
    if (this.pending.size >= 64) {
      // A burst of requests must never crowd a stop out of the queue.
      if (!duration && !this.write(line)) this.fail()
      return Promise.resolve(false)
    }
    return new Promise(resolve => {
      const finish = ok => {
        clearTimeout(timer)
        this.pending.delete(serial)
        resolve(ok)
      }
      const timer = setTimeout(() => finish(false), 500)
      this.pending.set(serial, { token, finish })
      if (!this.write(line)) {
        finish(false)
        if (!duration) this.fail()
      }
    })
  }

  close() {
    for (const reply of this.pending.values()) reply.finish(false)
    return super.close()
  }
}

module.exports = { HelperProcess, PadService, environment }
