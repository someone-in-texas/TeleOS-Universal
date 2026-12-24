'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { readers } = require('./mac-readers.cjs')
const { grant } = require('../src/runtime/assets.cjs')

// Use the same bytes on each side. The Mac implementation reads regular
// files. Universal can only serve a grant from the captured byte map.
const fixed = 'js mjs css html htm wasm json svg glb gltf webp woff2 woff vtt mp3 m4a ogg mp4 webm'
const inferred = 'jpg jpeg gif png avif ico ttf otf txt wav bmp tiff tif heic heif flac mpeg mpg mov m4v aac ogv opus oga aiff mid midi obj csv md'
const site = new Map([['index.html', Buffer.from('hello')], ['empty.txt', Buffer.alloc(0)],
  ['clip.mp4', Buffer.from('0123456789')], ['nested/A B.txt', Buffer.from('space')],
  ['nested/A%20B.txt', Buffer.from('percent')], ['html', Buffer.from('no extension')],
  ['js', Buffer.from('data')], ['mixed.MjS', Buffer.from('module')]])
for (const ext of (fixed + ' ' + inferred).split(' ')) site.set('asset.' + ext, Buffer.from([0, 128, 255]))

const tree = { id: 'example.assets', entry: 'index.html', network: 'https' }
const access = grant(tree, site)
const checks = []
function add(name, range = null, method = 'GET', origin = access.origin) {
  checks.push({ url: origin + name, method, range })
}

for (const name of site.keys()) add(name.split('/').map(encodeURIComponent).join('/'))
for (const method of ['GET', 'HEAD']) {
  for (const name of ['', '?q=1', 'index.html#here', 'nested%2FA%20B.txt?x=2',
    'nested/A%2520B.txt', 'empty.txt', 'absent.js']) add(name, null, method)
  for (const range of ['bytes=0-0', 'bytes=2-5', 'bytes=3-', 'bytes=-2', 'bytes=8-99', 'bytes=-90',
    'bytes=0-9223372036854775807', 'bytes=-9223372036854775807', 'bytes=00000000000000000000005-7',
    'bytes=10-', 'bytes=4-2', 'bytes=-0', 'bytes=1-2,5-6', 'bytes=-', 'bytes=0--',
    'bytes=1-9223372036854775808', 'bytes=-9223372036854775808', 'bits=1-2', 'bytes= 1-2']) {
    add('clip.mp4', range, method)
    add('empty.txt', range, method)
  }
}
for (const origin of ['teleos://other.game/', 'teleos://user:@example.assets/',
  'teleos://example.assets:77/', 'https://example.assets/']) add('', null, 'GET', origin)
add('index.html', null, 'POST')

const reference = readers(({ home, env, compile }) => {
  const exe = compile(`import Foundation

@main enum Compare {
    struct Check: Decodable {
        let url: URL
        let method: String
        let range: String?
    }
    struct Result: Encodable {
        let status: Int
        let headers: [String: String]
        let data: Data
    }
    static func main() throws {
        let game = try Cartridge(at: URL(fileURLWithPath: "game/cartridge.xml"))
        let input = FileHandle.standardInput.readDataToEndOfFile()
        let cases = try JSONDecoder().decode([Check].self, from: input)
        let results: [Result?] = cases.map { check in
            var request = URLRequest(url: check.url)
            request.httpMethod = check.method
            request.setValue(check.range, forHTTPHeaderField: "Range")
            guard let asset = try? Asset.load(request, game: game) else { return nil }
            return Result(status: asset.status, headers: asset.headers, data: asset.data)
        }
        FileHandle.standardOutput.write(try JSONEncoder().encode(results))
    }
}`)
  const game = path.join(home, 'game')
  for (const [name, bytes] of site) {
    const file = path.join(game, 'site', name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, bytes, { flag: 'wx' })
  }
  fs.writeFileSync(path.join(game, 'cartridge.xml'),
    '<cartridge schema="1" id="example.assets"><title>Assets</title>' +
    '<runtime type="web" root="site" entry="index.html" network="https"/></cartridge>')
  const result = spawnSync(exe, [], { env, cwd: home, timeout: 15000,
    killSignal: 'SIGKILL', input: JSON.stringify(checks), encoding: 'utf8' })
  if (result.error) throw result.error
  assert.equal(result.status, 0, 'Mac asset checks did not finish')
  return JSON.parse(result.stdout)
})

async function compare() {
  assert.equal(reference.length, checks.length)
  const counts = {}
  for (const [i, check] of checks.entries()) {
    const label = JSON.stringify(check)
    const mac = reference[i]
    const headers = new Headers(check.range === null ? {} : { Range: check.range })
    const current = access.serve({ ...check, headers }, true)
    counts[current.status] = (counts[current.status] || 0) + 1
    if (!mac) {
      assert.equal(current.status, check.url.endsWith('/absent.js') ? 404 : 403, label)
      assert.equal(current.body, null)
      continue
    }
    assert.equal(current.status, mac.status, label)
    assert.equal(Buffer.from(await current.arrayBuffer()).toString('base64'), mac.data, label)
    for (const [key, value] of Object.entries(mac.headers)) {
      const observed = current.headers.get(key)
      if (key === 'Content-Security-Policy') {
        assert.equal(observed, value + "; frame-ancestors 'none'; worker-src 'self'", label)
      } else if (key === 'Content-Type' && check.url.endsWith('.wav')) {
        assert.ok(['audio/wav', 'audio/vnd.wave', 'audio/x-wav'].includes(value), label)
        assert.equal(observed, 'audio/wav')
      } else {
        assert.equal(observed, value, label + ' ' + key)
      }
    }
    assert.equal(current.headers.has('content-range'), Object.hasOwn(mac.headers, 'Content-Range'), label)
  }
  console.log(JSON.stringify({ checks: checks.length, counts }))
}

compare().catch(error => {
  console.error(error)
  process.exitCode = 1
})
