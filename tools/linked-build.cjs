'use strict'
// A local development record is never an authority for a path or a launch
// option. Derive the bytes independently at build time and again at startup.
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { directory, portable, info, readDirect, installManifest } = require('../src/packages/files.cjs')
const { profileScope } = require('../src/runtime/cartridge.cjs')
const { scratch } = require('./scratch.cjs')
const { host } = require('./targets.cjs')

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const objectID = text => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(text) && !/^0+$/.test(text) ? text : null

// This is a note about HEAD, not a clean-tree claim. Do not run a Git
// client, read configuration or follow a worktree pointer to another folder.
function revision(root) {
  try {
    const git = path.join(root, '.git')
    directory(git)
    const line = file => readDirect(file, 2048).toString('utf8').replace(/\r?\n$/, '')
    const head = line(path.join(git, 'HEAD'))
    if (!head.startsWith('ref: refs/heads/')) return objectID(head)
    const ref = head.slice(5)
    const parts = ref.split('/')
    if (!parts.every(portable) || /\s|~|\^|\[|\.\.|@\{|\.lock(?:\/|$)/.test(ref)) return null
    let current = git
    for (const [i, name] of parts.entries()) {
      current = path.join(current, name)
      if (!info(current)) break
      if (i === parts.length - 1) return objectID(line(current))
      directory(current)
    }
    const packed = readDirect(path.join(git, 'packed-refs'), 4 * 1024 ** 2).toString('utf8')
    const found = packed.split(/\r?\n/).filter(row => row.endsWith(' ' + ref))
    if (found.length === 1) return objectID(found[0].slice(0, -ref.length - 1))
  } catch {}
  return null
}

function describe(root, target, app) {
  const expected = path.join(root, 'out')
  if (target.id !== host().id || path.dirname(path.dirname(app)) !== expected) throw new Error('Expected a local build')
  const scope = profileScope(app, target.id)
  const index = readDirect(path.join(app, '..', 'build.json'), 2 * 1024 ** 2)
  const build = hash(index)
  if (app !== path.join(expected, target.id + '-' + build.slice(0, 16), 'app')) {
    throw new Error('Expected the local target and a verified checkout build')
  }
  const base = path.join(root, '.local', scope ? 'profile-' + scope : '')
  const cartridges = path.join(base, 'console-v1', 'MyCartridges')
  return Buffer.from(JSON.stringify({ format: 1, target: target.id, build, cartridges, revision: revision(root) }) + '\n')
}

function linkedBuild(target, app, create = false) {
  try {
    const root = path.resolve(__dirname, '..')
    const { local } = scratch(root)
    const bytes = describe(root, target, app)
    const name = 'linked-' + hash(bytes)
    const folder = path.join(local, name)
    const validate = () => {
      if (!describe(root, target, app).equals(bytes)) throw new Error('Checkout changed')
    }
    if (create && !info(folder)) installManifest(local, name, 'link.json', bytes, validate)
    const identity = directory(folder)
    if (!readDirect(path.join(folder, 'link.json'), bytes.length).equals(bytes) ||
        fs.readdirSync(folder).length !== 1) throw new Error('Unexpected local record')
    directory(folder, identity)
    validate()
  } catch {
    throw new Error('Cannot verify the linked build. Check this checkout and its options, then build with --linked again.')
  }
}

module.exports = { linkedBuild, revision }
