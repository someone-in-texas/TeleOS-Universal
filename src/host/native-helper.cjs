'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { directory, readDirect } = require('../packages/files.cjs')
const { host, matchesCPU } = require('../../tools/targets.cjs')

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const maximum = 2 * 1024 * 1024
const sources = Object.freeze({ channel: 'channels.c', power: 'power.c', bluetooth: 'bluetooth.c' })

function check(ok) {
  if (!ok) throw new Error('Check the selected desktop helper, source and target')
}

// Require the exact local build of a known helper. Never look for
// executable code on PATH, in a user library or in downloaded packages.
function nativeHelper(kind) {
  check(Object.hasOwn(sources, kind))
  const name = 'teleos-' + kind + (process.platform === 'win32' ? '.exe' : '')
  function verify(root, id) {
    check(typeof id === 'string' && /^[a-f0-9]{64}$/.test(id))
    const folder = path.join(root, 'out', kind + '-' + id)
    directory(folder)
    check(isDeepStrictEqual(fs.readdirSync(folder).sort(), ['helper.json', name]))
    const manifest = readDirect(path.join(folder, 'helper.json'), 1024)
    check(hash(manifest) === id)
    const bytes = readDirect(path.join(folder, name), maximum)
    const source = hash(readDirect(path.join(root, 'native', sources[kind]), 65536))
    check(isDeepStrictEqual(JSON.parse(manifest), {
      format: 1, target: host().id, source, binary: hash(bytes)
    }))
    if (kind === 'channel') check(matchesCPU(bytes, host()))
    return bytes
  }

  function prepare(root, id, scratch) {
    return stage(scratch, name, verify(root, id))
  }
  return Object.freeze({ verify, prepare })
}

function stage(scratch, name, bytes) {
  const expected = hash(bytes)
  const base = directory(scratch)
  const binary = path.join(scratch, name)
  fs.writeFileSync(binary, bytes, { flag: 'wx', mode: 0o500 })
  return () => {
    directory(scratch, base)
    check(hash(readDirect(binary, maximum)) === expected)
    return binary
  }
}

const flags = { channel: '--managed-installs', power: '--battery' }
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

// Only consider bytes in the verified package. These services have no
// path or digest switches in a standalone preview. Check even idle copies.
function previewServices(build, files, target, argv, env = process.env) {
  const services = Object.hasOwn(build, 'services') ? build.services : undefined
  if (services !== undefined) {
    check(services && Object.getPrototypeOf(services) === Object.prototype &&
      Object.keys(services).length && Object.keys(services).every(key => Object.hasOwn(flags, key)))
  }
  const expected = []
  const active = {}
  const smoke = argv.includes('--smoke')
  const badge = argv.some(arg => /^--mark-unread(?:=|$)/i.test(arg))
  for (const [kind, flag] of Object.entries(flags)) {
    const options = argv.filter(arg => arg.toLowerCase().split('=', 1)[0] === flag)
    const requested = options.length > 0
    if (requested) check(!smoke && !badge && options.length === 1 && options[0] === flag &&
      services && Object.hasOwn(services, kind))
    if (!services || !Object.hasOwn(services, kind)) continue
    const prefix = 'host/' + kind + '/'
    const name = 'teleos-' + kind + (target.platform === 'win32' ? '.exe' : '')
    const manifest = files.get(prefix + 'helper.json')
    const bytes = files.get(prefix + name)
    expected.push(prefix + 'helper.json', prefix + name)
    check(digest(services[kind]) && manifest && manifest.length <= 1024 &&
      hash(manifest) === services[kind] && bytes && bytes.length <= maximum && matchesCPU(bytes, target))
    const { source } = JSON.parse(manifest)
    const info = { binary: hash(bytes), format: 1, source, target: target.id }
    check(digest(source) && manifest.equals(Buffer.from(JSON.stringify(info, null, 2) + '\n')))
    // Boot selects its pinned service explicitly. A desktop archive can
    // use only its own checked channel helper, including on ordinary launch.
    const standard = target.support === 'primary' && env.TELEOS_BOOT_SESSION !== '1'
    if (requested || ((smoke || standard) && !badge && kind === 'channel')) {
      active[kind] = scratch => {
        check(target.id === host().id)
        return stage(scratch, name, bytes)
      }
    }
  }
  const names = [...files.keys()].filter(key => key.startsWith('host/') && !key.startsWith('host/pads/'))
  check(isDeepStrictEqual(names.sort(), expected.sort()))
  return Object.freeze(active)
}

module.exports = { nativeHelper, previewServices }
