'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { spawnFixtureSync } = require('./fixture-input.cjs')
const { directory, readDirect } = require('../src/packages/files.cjs')
const { scratch } = require('../tools/scratch.cjs')

// Public Mac pin fc3e814f16f52e65c06a2c87944fab8f150630aa. Check the
// exact path set before opening files. Compile only verified private
// copies, with neither a package manager nor a reference app target.
const names = 'df8aeb246aaca6140297c259ed379d359157f29e0b1375a7af300f71bc066386'
const payload = '4283591a5a9c10be6c292c8258556f00d2515697a49bf5e75d1fbd102ec049eb'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

function snapshot(source, home) {
  const paths = []
  let remaining = 128
  function visit(parent, prefix) {
    directory(parent)
    const stream = fs.opendirSync(parent)
    try {
      for (let item; (item = stream.readSync());) {
        assert.ok(--remaining >= 0 && (item.isDirectory() || item.isFile()))
        const key = prefix + item.name
        if (item.isDirectory()) visit(path.join(parent, item.name), key + '/')
        else paths.push(key)
      }
    } finally { stream.closeSync() }
  }
  visit(source, '')
  paths.sort()
  assert.equal(digest(JSON.stringify(paths)), names, 'Check the exported Mac validation files')
  let budget = 8 * 1024 ** 2
  const files = paths.map(key => {
    const bytes = readDirect(path.join(source, key), Math.min(budget, 2 * 1024 ** 2), true)
    budget -= bytes.length
    const file = path.join(home, key)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, bytes, { flag: 'wx' })
    return [key, digest(bytes)]
  })
  assert.equal(digest(JSON.stringify(files)), payload, 'Check the Mac validation sources and content')
  return paths.filter(key => key.startsWith('Sources/CartridgeKit/') && key.endsWith('.swift'))
}

function readers(run) {
  if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(process.arch) ||
      os.machine() !== (process.arch === 'x64' ? 'x86_64' : 'arm64')) {
    throw new Error('Use a matching Mac and Node architecture')
  }
  const { temp, local } = scratch()
  const home = fs.mkdtempSync(path.join(temp, 'mac-readers-'))
  const cache = path.join(home, 'cache')
  const env = { HOME: home, CFFIXED_USER_HOME: home, TMPDIR: home, PATH: '/usr/bin:/bin',
    CLANG_MODULE_CACHE_PATH: cache, SWIFT_MODULE_CACHE_PATH: cache, XDG_CACHE_HOME: cache }
  try {
    const readers = snapshot(path.join(local, 'inputs/validators'), home)
    function compile(source) {
      const file = path.join(home, 'Read.swift')
      const exe = path.join(home, 'readers')
      fs.writeFileSync(file, source, { flag: 'wx' })
      const result = spawnSync('/usr/bin/xcrun', ['--sdk', 'macosx', 'swiftc', '-swift-version', '6',
        '-module-name', 'CartridgeKit', '-parse-as-library', '-whole-module-optimization', '-Onone',
        '-module-cache-path', cache, ...readers, file, '-o', exe], {
        env, cwd: home, stdio: ['ignore', 'ignore', 'inherit'], timeout: 120000, killSignal: 'SIGKILL'
      })
      if (result.error) throw result.error
      assert.equal(result.status, 0, 'Compiling the pinned readers failed')
      return exe
    }
    return run({ home, env, compile })
  } finally { fs.rmSync(home, { recursive: true, force: true }) }
}

// Feed the same synthetic data to a pure Swift check and its JS peer.
// Only run this with a checked-in harness and the verified source export.
function compare(name, data, prepare = source => source) {
  return readers(({ home, env, compile }) => {
    const source = fs.readFileSync(path.join(__dirname, name + 'Check.swift'), 'utf8')
    const exe = compile(prepare(source))
    const result = spawnFixtureSync(exe, [], {
      env, cwd: home, input: JSON.stringify(data), encoding: 'utf8',
      timeout: 30000, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'inherit']
    })
    if (result.error) throw result.error
    assert.equal(result.status, 0)
    return JSON.parse(result.stdout)
  })
}

module.exports = { readers, compare }
