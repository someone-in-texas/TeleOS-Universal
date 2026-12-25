'use strict'
const { execFile } = require('node:child_process')
const { nativeHelper } = require('./native-helper.cjs')
const { hostPower } = require('./power.cjs')

const { verify: verifyPower, prepare } = nativeHelper('power')

function requireReading(ok) {
  if (!ok) throw new Error('Power reading unavailable')
}

function parsePower(text) {
  requireReading(typeof text === 'string' && text.length <= 80)
  const fields = /^P1 (ac|dc|unknown) (absent|unavailable|internal) (-1|0|[1-9]\d{0,9}) (-1|0|[1-9]\d{0,9}) ([01])\r?\n$/.exec(text)
  requireReading(fields && fields[0] === text)
  const [, source, type, now, max, flag] = fields
  const current = Number(now), maximum = Number(max), charging = flag === '1'
  requireReading(current <= 2147483647 && maximum <= 2147483647 &&
    (type === 'internal' || (current === -1 && maximum === -1 && !charging)))
  const external = source === 'unknown' ? undefined : source === 'ac'
  return hostPower(external, type === 'absent' ? [] : [{ type, current, maximum, charging }])
}

// Keep commands, environment, paths and output private to the host. One
// short invocation per sample, coalescing a burst of simultaneous requests.
function nativePower(root, id, scratch) {
  return powerReader(prepare(root, id, scratch), scratch)
}

function powerReader(executable, scratch) {
  const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}
  const options = { env, cwd: scratch, windowsHide: true, timeout: 1200, maxBuffer: 80, encoding: 'utf8' }
  let pending
  return function sample() {
    if (!pending) {
      pending = new Promise((resolve, reject) => {
        execFile(executable(), [], options, (error, stdout, stderr) => {
          try {
            requireReading(!error && !stderr)
            resolve(Object.freeze(parsePower(stdout)))
          } catch (error) { reject(error) }
        })
      }).finally(() => { pending = undefined })
    }
    return pending
  }
}

module.exports = { nativePower, powerReader, parsePower, verifyPower }
