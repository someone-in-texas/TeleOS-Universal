'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')
const { byteRange, relative, grant } = require('../src/runtime/assets.cjs')
const { capture } = require('../src/runtime/cartridge.cjs')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const game = { id: 'example.game', entry: 'start.html', log: 'notes.html' }
const content = new Map([['start.html', Buffer.from('welcome')], ['notes.html', Buffer.from('notes')],
  ['images/A B.png', Buffer.from('picture')], ['movie.mp4', Buffer.from('0123456789')]])
const access = grant(game, content)
const request = (url, method = 'GET', headers = {}) => access.serve({ url, method, headers: new Headers(headers) })

test('CART-04 and CART-06 only serve the exact origin and one decoded in-root path', async () => {
  const { origin } = access
  assert.match(request(origin).headers.get('permissions-policy'), /battery=\(\)/)
  assert.match(request(access.log).headers.get('permissions-policy'), /battery=\(\)/)
  assert.equal(await request(origin + '?test').text(), 'welcome')
  assert.equal(await request(origin + 'images/A%20B.png?x=1#cover').text(), 'picture')
  assert.equal(access.lookup(origin + 'images/A%2520B.png'), 'images/A%20B.png')
  assert.equal(request(origin + 'images/A%2520B.png').status, 404)
  assert.equal(request(origin + 'START.html').status, 404)
  assert.equal(request(origin + 'cartridge.xml').status, 404)
  for (const url of ['https://example.game/', 'file:///game/start.html', 'teleos://user:@example.game/',
    'teleos://example.game:8000/', 'teleos://other.game/', 'teleos://example.game.evil/']) {
    assert.equal(request(url).status, 403)
    assert.equal(access.document(url), false)
  }
  for (const name of ['.', '../index.html', 'a//b', 'a/.git/config', 'a/.GiT', '.x', 'a/../b',
    'a%2f..%2Fb', '%2E%2E/b', 'a%5Cb', '%00a', 'C:/data', 'a/%', 'a/%GG', 'a/./b', '/a']) {
    assert.equal(request(origin + name).status, 403, name)
  }
  assert.equal(relative('x\\y'), false)
  for (const method of ['POST', 'OPTIONS', 'DELETE', 'PUT']) assert.equal(request(origin, method).status, 403)
  const allow = (url, resourceType) => access.allow({ url, method: 'GET', resourceType })
  assert.equal(allow(access.entry, 'mainFrame'), true)
  assert.equal(allow(access.entry, 'subFrame'), false)
  assert.equal(allow(origin + 'movie.mp4', 'mainFrame'), false)
  assert.equal(allow('data:text/html,blank', 'mainFrame'), false)
  assert.equal(allow('https://example.org/', 'xhr'), false)
  assert.equal(allow('blob:' + origin + 'id', 'image'), true)
  assert.equal(allow('blob:teleos://other.game/id', 'image'), false)
})

test('CART-05 MIME, cache, CSP and exact single-range semantics for GET and HEAD', async () => {
  const html = request(access.entry)
  assert.equal(html.headers.get('content-type'), 'text/html; charset=utf-8')
  assert.equal(html.headers.get('cache-control'), 'no-store')
  assert.equal(html.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(html.headers.get('x-dns-prefetch-control'), 'off')
  assert.equal(html.headers.get('access-control-allow-origin'), '*')
  assert.match(html.headers.get('content-security-policy'), /frame-src 'none'/)
  assert.doesNotMatch(html.headers.get('content-security-policy'), /https:|wss:/)
  for (const [ext, mime] of Object.entries({
    wasm: 'application/wasm', mjs: 'text/javascript', js: 'text/javascript', svg: 'image/svg+xml',
    vtt: 'text/vtt', glb: 'model/gltf-binary',
    gltf: 'model/gltf+json', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm'
  })) {
    const entry = 'sample.' + ext
    const demo = grant({ ...game, entry }, new Map([[entry, Buffer.from('x')]]))
    const value = demo.serve({ url: demo.entry, headers: new Headers(), method: 'GET' })
    assert.equal(value.headers.get('content-type'), mime)
    const active = ['js', 'mjs', 'svg'].includes(ext)
    assert.equal(value.headers.get('content-security-policy'), active ? html.headers.get('content-security-policy') : null)
  }
  const url = access.origin + 'movie.mp4'
  for (const [range, expected, text] of [
    ['bytes=0-0', '0-0', '0'], ['bytes=7-', '7-9', '789'], ['bytes=-2', '8-9', '89'],
    ['bytes=-100', '0-9', '0123456789'], ['bytes=3-5', '3-5', '345'], ['bytes=8-50', '8-9', '89']
  ]) {
    for (const method of ['GET', 'HEAD']) {
      const part = request(url, method, { Range: range })
      assert.equal(part.status, 206)
      assert.equal(part.headers.get('content-range'), 'bytes ' + expected + '/10')
      assert.equal(part.headers.get('content-length'), String(text.length))
      assert.equal(await part.text(), method === 'HEAD' ? '' : text)
    }
  }
  assert.equal(request(url, 'HEAD').body, null)
  assert.equal(request(url, 'HEAD').headers.get('content-length'), '10')
  for (const bad of ['bytes=1-2,3-4', 'bytes=7-6', 'bytes=-0', 'bytes=10-', 'bits=1-2', '',
    'bytes=--', 'bytes=-', 'bytes=1-9999999999999999999', 'bytes= 0-3']) {
    const part = request(url, 'GET', { Range: bad })
    assert.equal(part.status, 416, bad)
    assert.equal(part.headers.get('content-range'), 'bytes */10')
    assert.equal(part.body, null)
  }
  assert.equal(byteRange('bytes=0-', 0), null)
})

test('CART-05 an extensionless name never assigns an active document or script type', async () => {
  const names = ['html', 'js', 'mjs', 'svg', 'folder.name/html', 'folder/js', 'audio/Mp3']
  const files = new Map(names.map(name => [name, Buffer.from('data')]))
  const site = grant(game, files)
  for (const name of names) {
    const url = site.origin + name
    const value = site.serve({ url, headers: new Headers(), method: 'GET' }, true)
    assert.equal(site.document(url), false)
    assert.equal(value.headers.get('content-type'), 'application/octet-stream')
    assert.equal(value.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(value.headers.get('content-security-policy'), null)
    assert.equal(await value.text(), 'data')
  }
})

test('CART-05 inferred media types use a portable allowlist independent of the host', () => {
  for (const [mime, extensions] of [
    ['image/vnd.microsoft.icon', 'ICO'], ['audio/wav', 'wav'], ['image/tiff', 'tiff tif'],
    ['image/bmp', 'bmp'], ['image/heic', 'heic'], ['image/heif', 'heif'], ['audio/flac', 'FLAC'],
    ['video/mpeg', 'mpeg mpg'], ['video/quicktime', 'mov'], ['video/x-m4v', 'm4v'], ['audio/aac', 'aac'],
    ['video/ogg', 'ogv'], ['audio/ogg', 'opus oga'], ['audio/aiff', 'aiff'], ['audio/midi', 'mid midi'],
    ['model/obj', 'obj'], ['text/csv', 'csv'], ['text/markdown', 'md'], ['application/octet-stream', 'xhtml xyz']
  ]) {
    for (const ext of extensions.split(' ')) {
      const name = 'folder.with.dots/clip.' + ext
      const site = grant(game, new Map([[name, Buffer.from('data')]]))
      const url = site.origin + name
      assert.equal(site.serve({ url, headers: new Headers(), method: 'HEAD' }).headers.get('content-type'), mime)
      assert.equal(site.document(url), false)
    }
  }
})

test('CART-05 ignore leading zeros while retaining numeric bounds and strict range syntax', () => {
  const prefix = '0'.repeat(4096)
  assert.deepEqual(byteRange('bytes=' + prefix + '1-' + prefix + '4', 10), [1, 5])
  assert.deepEqual(byteRange('bytes=-' + prefix + '9223372036854775807', 10), [0, 10])
  assert.deepEqual(byteRange('bytes=' + prefix + '-', 10), [0, 10])
  for (const bad of ['+1-2', '-+5', '1-+2', '-', '-' + prefix, '-' + prefix + '9223372036854775808',
    '1-' + prefix + '1'.repeat(4096)]) assert.equal(byteRange('bytes=' + bad, 10), null)
})

test('CART-04 and CART-07 validate now, retain immutable bytes, revalidate before another launch', async t => {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'payload-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const directory = 'Cartridges/Sample'
  const site = directory + '/site'
  fs.mkdirSync(path.join(root, site), { recursive: true })
  const xml = path.join(root, directory, 'cartridge.xml')
  const file = path.join(root, site, game.entry)
  const manifest = '<cartridge schema="1" id="' + game.id + '"><title>Sample</title>' +
    '<runtime type="web" root="site" entry="' + game.entry + '"/></cartridge>'
  fs.writeFileSync(xml, manifest)
  fs.writeFileSync(file, 'observed')
  const input = { ...game, log: null, directory, root: site, entryBytes: 8,
    manifest: hash(manifest), assets: { [game.entry]: hash('observed') } }
  const existing = capture(root, input)
  assert.throws(() => capture(root, { ...input, entryBytes: 9 }))
  assert.throws(() => capture(root, { ...input, root: 'Cartridges/Other' }))
  assert.throws(() => capture(root, { ...input, root: directory + '/../Sample/site' }))
  fs.writeFileSync(file, 'replaced')
  assert.throws(() => capture(root, input))
  const page = existing.serve({ url: existing.origin, headers: new Headers(), method: 'GET' })
  assert.equal(await page.text(), 'observed')
  fs.writeFileSync(file, 'observed')
  fs.writeFileSync(xml, 'another identity')
  assert.throws(() => capture(root, input))
  fs.writeFileSync(xml, manifest)
  const other = path.join(root, 'other')
  fs.renameSync(path.join(root, site), other)
  assert.throws(() => capture(root, input))
  try {
    fs.symlinkSync(other, path.join(root, site), 'junction')
  } catch (error) {
    if (error.code !== 'EPERM') throw error
    return t.diagnostic('No directory link permission')
  }
  assert.throws(() => capture(root, input))
})
