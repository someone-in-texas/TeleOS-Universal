'use strict'
const assert = require('node:assert/strict')
const { spawnFixtureSync } = require('./fixture-input.cjs')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')
const { cases, html, observe, check } = require('../src/checks/api.cjs')
const { options } = require('../src/runtime/session.cjs')
const { flyTour, verifyTour } = require('../src/checks/comet-tour.cjs')

const official = process.argv.length === 4 && process.argv[2] === '--bundle' && process.argv[3] === 'official'
if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(process.arch) ||
    os.machine() !== (process.arch === 'x64' ? 'x86_64' : 'arm64') || (!official && process.argv.length !== 2)) {
  throw new Error('Use node tests/webkit.cjs [--bundle official] on a matching native Mac')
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
  const result = spawnFixtureSync(command, args, { env, cwd: home, encoding: 'utf8', input,
    stdio: ['pipe', 'pipe', 'inherit'], timeout: input ? 15000 : 90000, killSignal: 'SIGKILL' })
  if (result.error) throw result.error
  assert.equal(result.status, 0, 'WebKit check failed with ' + (result.signal ?? result.status))
  return result.stdout
}

function execute(metadata, test, prelude = '') {
  const bridge = prelude + source.replace('__TELEOS_OPTIONS__', () => JSON.stringify(options(metadata, false)))
  const data = JSON.parse(run(exe, ['-ApplePersistenceEnabled', 'NO'], JSON.stringify({ bridge, ...test })))
  return { ...data, trace: JSON.parse(data.trace) }
}

// The game never sees this clock. Only a detached scheduling fixture
// needs it. Inject before the pinned bridge captures native frame methods.
function frameQueue() {
  const queue = new Map()
  const now = performance.now.bind(performance)
  let serial = 0, time = 0
  window.requestAnimationFrame = callback => {
    queue.set(++serial, callback)
    return serial
  }
  window.cancelAnimationFrame = id => queue.delete(id)
  window.driveFrames = () => {
    time = Math.max(time + 16, now())
    for (const id of Array.from(queue.keys())) {
      const callback = queue.get(id)
      if (queue.delete(id)) callback(time)
    }
  }
}

async function schedules() {
  const { fixture, observe, workerSource, check } = require('../src/checks/scheduling.cjs')
  const hashes = []
  for (const managed of [true, false]) {
    const { metadata, access, files } = fixture(managed)
    const assets = {}
    for (const name of files.keys()) {
      const url = new URL(name, access.origin).href
      const response = access.serve(new Request(url))
      assert.equal(response.status, 200)
      assets[url] = { headers: Object.fromEntries(response.headers),
        data: Buffer.from(await response.arrayBuffer()).toString('base64') }
    }
    const code = 'async function test() { return (' + observe + ')(' + managed + ',' +
      JSON.stringify(workerSource) + ') }'
    const data = execute(metadata, { assets, observe: code }, '(' + frameQueue + ')();\n')
    assert.deepEqual(data.messages, [])
    hashes.push(check(managed, data.trace))
  }
  return hashes
}

async function campaign() {
  const target = require('../tools/targets.cjs').host()
  const app = require('../tools/build.cjs').build(target, 'official')
  const { access, metadata } = require('../src/runtime/cartridge.cjs').openCartridge(app, target.id)
  // The historical Mac profile remains available for comparison. The
  // packaged starter now has its own release and per-file inventory.
  const { files, id, release: { version } } = require('../reference/comet-starter.json')
  assert.equal(metadata.id, id)
  assert.equal(metadata.version, version)
  // Send verified bytes through stdin. WebKit gets no path to the project.
  const assets = {}
  for (const [name, hash] of Object.entries(files)) {
    if (!name.startsWith('site/')) continue
    const url = new URL(name.slice(5), access.origin).href
    const response = access.serve(new Request(url))
    assert.equal(response.status, 200)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(createHash('sha256').update(bytes).digest('hex'), hash)
    assets[url] = { headers: Object.fromEntries(response.headers), data: bytes.toString('base64') }
  }
  const observe = 'async function simulate() { return [document.body.dataset.page, TeleOS.playerCount, await (' + flyTour + ')()] }'
  const { trace, messages } = execute(metadata, { assets, observe })
  assert.deepEqual(messages, ['players:1'])
  assert.deepEqual(trace.slice(0, 2), ['title', 1])
  const { scores, samples, tourDigest } = verifyTour(trace[2])
  return { version, courses: scores.length, samples, tourDigest }
}

async function compare() {
  run('/usr/bin/xcrun', ['--sdk', 'macosx', 'swiftc', '-parse-as-library', '-module-cache-path', cache,
    path.join(root, 'tests/BridgeCheck.swift'), '-o', exe])
  const hashes = []
  let webkit
  for (const metadata of cases) {
    const data = execute(metadata, { html, observe: observe.toString() })
    webkit = data.build
    hashes.push(check(metadata, data.trace, data.messages))
  }
  const scheduling = await schedules()
  const { installSounds, checkSounds } = require('../src/checks/media.cjs')
  const sounds = execute({ id: 'example.managed', maxPlayers: 1, managed: true }, {
    media: true, html: '<!doctype html><title>Silent playback</title>', observe: installSounds.toString()
  })
  checkSounds(sounds.trace)
  assert.deepEqual(sounds.messages, [])
  const comet = official ? await campaign() : undefined
  console.log(JSON.stringify({ arch: process.arch, webkit, bridge: hashes, scheduling, media: 'verified', frames: 'synthetic', comet }))
}

compare().finally(() => {
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 4 })
})
