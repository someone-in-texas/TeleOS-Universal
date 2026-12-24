'use strict'
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')
const { cases, html, observe, check } = require('../src/checks/api.cjs')
const { options } = require('../src/runtime/session.cjs')

if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(process.arch) ||
    os.machine() !== (process.arch === 'x64' ? 'x86_64' : 'arm64') || process.argv.length !== 2) {
  throw new Error('Use node tests/webkit.cjs on a matching native Mac')
}
const root = path.resolve(__dirname, '..')
const source = fs.readFileSync(path.join(root, 'reference/mac/Bridge.js'), 'utf8')
const pin = createHash('sha256').update(source).digest('hex')
assert.ok(fs.readFileSync(path.join(root, 'tools/bridge.py'), 'utf8').includes('BRIDGE = "' + pin + '"'))
assert.equal(source.split('__TELEOS_OPTIONS__').length, 2)

const home = fs.mkdtempSync(path.join(scratch().temp, 'webkit-'))
const cache = path.join(home, 'cache')
const exe = path.join(home, 'probe')
const env = { PATH: '/usr/bin:/bin', HOME: home, CFFIXED_USER_HOME: home, TMPDIR: home,
  XDG_CACHE_HOME: cache, SWIFT_MODULE_CACHE_PATH: cache, CLANG_MODULE_CACHE_PATH: cache }

function run(command, args, input) {
  const result = spawnSync(command, args, { env, cwd: home, encoding: 'utf8', input,
    stdio: ['pipe', 'pipe', 'inherit'], timeout: input ? 15000 : 90000, killSignal: 'SIGKILL' })
  if (result.error) throw result.error
  assert.equal(result.status, 0, 'WebKit check failed with ' + (result.signal ?? result.status))
  return result.stdout
}

try {
  run('/usr/bin/xcrun', ['--sdk', 'macosx', 'swiftc', '-parse-as-library', '-module-cache-path', cache,
    path.join(root, 'tests/BridgeCheck.swift'), '-o', exe])
  const hashes = []
  let webkit
  for (const metadata of cases) {
    const bridge = source.replace('__TELEOS_OPTIONS__', () => JSON.stringify(options(metadata, false)))
    const data = JSON.parse(run(exe, ['-ApplePersistenceEnabled', 'NO'],
      JSON.stringify({ bridge, html, observe: observe.toString() })))
    webkit = data.build
    hashes.push(check(metadata, JSON.parse(data.trace), data.messages))
  }
  console.log(JSON.stringify({ arch: process.arch, webkit, bridge: hashes }))
} finally {
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 4 })
}
