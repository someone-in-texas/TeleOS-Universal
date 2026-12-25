'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { scratch } = require('../tools/scratch.cjs')
const { effects, orders, ordered } = require('../src/photos/format.cjs')
const { PhotoStore } = require('../src/photos/store.cjs')
const { encode, decode } = require('../src/photos/pixels.cjs')

if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(process.arch) ||
    os.machine() !== (process.arch === 'x64' ? 'x86_64' : 'arm64') || process.argv.length !== 2) {
  throw new Error('Use node tests/mac-photos.cjs on a matching native Mac')
}

const { temp, local } = scratch()
const home = fs.mkdtempSync(path.join(temp, 'mac-photos-'))
const samples = path.join(home, 'samples')
const cache = path.join(home, 'cache')
const exe = path.join(home, 'photos')
const env = { PATH: '/usr/bin:/bin', HOME: home, CFFIXED_USER_HOME: home, TMPDIR: home,
  XDG_CACHE_HOME: cache, CLANG_MODULE_CACHE_PATH: cache, SWIFT_MODULE_CACHE_PATH: cache }

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: home, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 90000, killSignal: 'SIGKILL'
  })
  if (result.error) throw result.error
  assert.equal(result.status, 0, 'Photo comparison failed with ' + (result.signal ?? result.status))
  return result.stdout
}

function compile() {
  const pins = {
    'Photo.swift': '03b6c56393b23a147227e65a05ae82656b395ce14d9296653715b6b13b7ec12f',
    'PhotoStore.swift': 'c408e7e4efba338591ab1edaa978b920ea64a17c1ee188134a2cc2d10e67f8e3'
  }
  for (const [name, pin] of Object.entries(pins)) {
    const file = path.join(local, 'inputs/photos/Sources/CartridgeKit', name)
    const stat = fs.lstatSync(file)
    assert.ok(stat.isFile() && stat.nlink === 1 && stat.size < 65536 && fs.realpathSync(file) === file)
    const source = fs.readFileSync(file)
    assert.equal(createHash('sha256').update(source).digest('hex'), pin, 'Check the Mac source pin')
    fs.writeFileSync(path.join(home, name), source, { flag: 'wx' })
  }
  run('/usr/bin/xcrun', ['--sdk', 'macosx', 'swiftc', '-swift-version', '6', '-parse-as-library',
    '-module-cache-path', cache, ...Object.keys(pins), path.join(__dirname, 'PhotoCheck.swift'), '-o', exe])
}

function image(width, height, color) {
  const rgba = Buffer.alloc(4 * width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      rgba[i + 3] = 255
      rgba.set(color(x, y), i)
    }
  }
  return { width, height, rgba }
}

function fixtures() {
  return [
    image(256, 256, x => [x, x, x]),
    image(256, 256, (x, y) => [17 * (x % 16), y & 240, 17 * ((x >> 4) ^ (y % 16))]),
    image(1021, 573, (x, y) => {
      const u = x / 1021, v = y / 573
      if (x % 127 < 8 || y % 61 < 4) return [255, 255, 255]
      if (x > 550 && x < 795 && y > 160 && y < 440) return [31, 60, 224]
      if (Math.hypot((x - 255) / 188, (y - 130) / 98) < 1) return [223, 15, 130]
      return [Math.round(128 + 58 * (Math.sin(12 * u + 15 * v) + Math.cos(3 * u - 6 * v))),
        Math.round(220 * v), Math.round(246 * u)]
    }),
    image(1441, 217, (x, y) => x % 73 === 0 || y === x % 217
      ? [255, 255, 255] : [x % 256, y, Math.floor(x / 6)])
  ]
}

function translucent() {
  return [
    image(256, 192, x => [255, 63, 143, x]),
    image(256, 176, (x, y) => [x, y, 240, [0, 32, 64, 127, 128, 192, 254, 255][x >> 5]]),
    image(321, 161, (x, y) => {
      const d = Math.hypot(x - 166, y - 81)
      if (d >= 70) return x > 160 ? [255, 255, 255, 0] : [0, 0, 0, 0]
      return [254, 50, 16, Math.min(255, Math.round((70 - d) / 8 * 255))]
    }),
    image(243, 255, (x, y) => x % 31 === 0 || y % 17 === 0 ? [255, 255, 25, 235] : [80, 30, 220, 0])
  ]
}

function write(store, frames) {
  fs.writeFileSync(path.join(samples, 'invalid.png'), 'Synthetic invalid frame', { flag: 'wx' })
  return frames.map((frame, n) => {
    const at = Date.UTC(2024, 1, 28 + n, 23, 59, 59, 123)
    const index = n % 4
    const origin = index ? { source: 'Game', title: ['', 'Orbit 2', 'Orbit 10', '星 & Moon' + 'e\u0301👩‍👧'.repeat(36)][index],
      gameID: 'example.photo' + n, version: '1', screen: 'Game' }
      : { source: 'TeleOS', title: 'TeleOS', version: '0.0.0', screen: 'Home' }
    const original = store.capture(encode(frame), origin, '0.0.0', at, [0, 20700, -21600, 3600][index])
    const copies = effects.slice(1).map((effect, i) => store.copy(original.id, effect, at + (i + 1) * 1000))
    return { original, copies }
  })
}

// Compare visible sRGB values over black and white. Requiring identical
// unassociated RGB would count colors invisible through transparent pixels.
function measure(stats, a, b) {
  for (let i = 0; i < a.length; i += 4) {
    const alpha = a[i + 3], other = b[i + 3]
    stats.alpha = Math.max(stats.alpha, Math.abs(alpha - other))
    for (let k = i; k < i + 3; k++) {
      const black = (a[k] * alpha - b[k] * other) / 255
      const white = black + other - alpha
      const error = Math.max(Math.abs(black), Math.abs(white))
      stats.total += error
      stats.peak = Math.max(stats.peak, error)
      stats.channels++
    }
  }
}

function summary(frames, results) {
  const errors = {}
  for (const [effect, stats] of Object.entries(results)) {
    errors[effect] = { mean: +(stats.total / stats.channels).toFixed(4), peak: +stats.peak.toFixed(2), alpha: stats.alpha }
  }
  return { images: frames.length, pixels: frames.reduce((n, f) => n + f.width * f.height, 0), errors }
}

function compare() {
  compile()
  fs.mkdirSync(samples)
  const store = new PhotoStore(samples)
  const opaque = fixtures(), transparent = translucent()
  const frames = [...opaque, ...transparent]
  const inputs = write(store, frames)
  const expected = JSON.parse(run(exe, []))
  // Revalidate the original digests before refreshing the catalog.
  for (const { original, copies } of inputs) {
    for (const item of [original, ...copies]) store.source(item.id)
  }
  const { photos, skipped } = store.index()
  assert.equal(skipped, 1)
  assert.equal(photos.length, frames.length * (2 * effects.length - 1) + 1)
  for (const order of orders) {
    assert.deepEqual(ordered(photos, order).map(p => p.id), expected[order], order)
  }
  const nested = photos.find(p => p.originalID && p.parentID !== p.originalID)
  assert.equal(photos.find(p => p.id === nested.parentID).effect, 'Pixel')
  const copy = store.copy(nested.id, 'B&W', nested.savedAt + 1000)
  assert.equal(copy.originalID, nested.originalID)
  assert.equal(copy.parentID, nested.id)

  const solid = {}, mixed = {}
  for (const [i, { original, copies }] of inputs.entries()) {
    assert.ok(decode(store.source(original.id)).rgba.equals(frames[i].rgba))
    for (const sample of copies) {
      const { effect } = sample
      const other = photos.find(p => p.parentID === original.id && p.effect === effect && p.id !== sample.id)
      assert.equal(other.originalID, original.id)
      assert.deepEqual(other.origin, original.origin)
      assert.equal(other.capturedAt, original.capturedAt)
      assert.equal(other.offset, original.offset)
      const a = decode(store.source(sample.id)).rgba
      const b = decode(store.source(other.id)).rgba
      assert.equal(a.length, b.length)
      const results = i < opaque.length ? solid : mixed
      const stats = results[effect] ??= { total: 0, peak: 0, alpha: 0, channels: 0 }
      measure(stats, a, b)
    }
  }
  const report = { arch: process.arch, photos: photos.length, orders: orders.length,
    opaque: summary(opaque, solid), translucent: summary(transparent, mixed) }
  console.log(JSON.stringify(report))
  // Regression budgets for these samples, never a declaration of parity.
  for (const group of [report.opaque, report.translucent]) {
    for (const [effect, { mean, peak, alpha }] of Object.entries(group.errors)) {
      if (effect === 'Instant') assert.ok(peak <= 15, 'Instant peak channel difference exceeds 15')
      if (effect === 'Neon Glow') {
        const limit = group === report.translucent ? 8 : 20
        assert.ok(peak <= limit, 'Neon Glow peak channel difference exceeds ' + limit)
      }
      const budget = effect === 'Instant' ? 1.5 : effect === 'Neon Glow' ? .16 : .75
      assert.ok(mean <= budget, effect + ' mean channel difference exceeds ' + budget)
      const allowance = group === report.translucent && ['Neon Glow', 'Pixel'].includes(effect) ? 2 : 0
      assert.ok(alpha <= allowance, effect + ' alpha difference exceeds ' + allowance)
    }
  }
}

try {
  compare()
} finally {
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 4 })
}
