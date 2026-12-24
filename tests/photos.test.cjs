'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { deflateSync } = require('node:zlib')
const { marker, original, copy, validate, timestamp, dimensions, ordered, orders } = require('../src/photos/format.cjs')
const { annotate, inspect, chunk, signature } = require('../src/photos/png.cjs')
const { decode, encode, fit } = require('../src/photos/pixels.cjs')

const home = { source: 'TeleOS', title: 'TeleOS', screen: 'Home', version: '0.0.0' }
const flight = { source: 'Game', title: '星 & <Sky> ✨', screen: 'Game', gameID: 'example.sky', version: '1' }
const time = Date.UTC(2026, 4, 1, 1, 20, 1, 34)
const frame = { width: 2, height: 1, rgba: Buffer.from([255, 0, 13, 255, 17, 97, 124, 130]) }
const testPhoto = () => original(flight, '0.0.0', 2, 1, time, -21600)
const extend = (png, ...fields) => Buffer.concat([png.subarray(0, 33), ...fields, png.subarray(33)])

test('PHOTO-03 Home and game records, offsets, Unicode and copy lineage', () => {
  const first = testPhoto()
  assert.equal(timestamp(first), '2026-04-30T19:20:01.034-06:00')
  assert.equal(timestamp({ capturedAt: time, offset: 20700 }), '2026-05-01T07:05:01.034+05:45')
  assert.equal(timestamp({ capturedAt: time, offset: 0 }), '2026-05-01T01:20:01.034Z')
  const second = copy(first, 'B&W', time + 1)
  const third = copy(second, 'Twilight', time + 2)
  assert.equal(third.originalID, first.id)
  assert.equal(third.parentID, second.id)
  assert.notEqual(first.id, second.id)
  assert.equal(first.capturedAt, third.capturedAt)
  const png = encode(frame)
  const originalBytes = Buffer.from(png)
  for (const meta of [original(home, '0.0.0', 2, 1), first, second, third]) {
    const tagged = annotate(png, meta)
    assert.deepEqual(inspect(tagged).metadata, meta)
    assert.deepEqual(decode(inspect(tagged)), frame)
    assert.throws(() => annotate(tagged, meta))
  }
  assert.ok(png.equals(originalBytes))
  assert.throws(() => copy(first, 'Original'))
  assert.throws(() => copy(first, 'Unknown'))
  for (const item of [{ schema: 0 }, { id: 'x' }, { offset: 64801 }, { savedAt: -1 },
    { capturedAt: Infinity }, { origin: { ...home, gameID: 'game' } }, { origin: { ...flight, gameID: '' } },
    { origin: { ...flight, title: 'A'.repeat(129) } }, { originalID: first.id }, { effect: 'B&W' }]) {
    assert.throws(() => validate({ ...first, ...item }))
  }
  dimensions(8000, 6000)
  for (const size of [[8000, 6001], [0, 1], [1, 16385], [1.2, 100]]) assert.throws(() => dimensions(...size))
})

test('PHOTO-03 preserve extended characters in PNG metadata within the character and byte limits', () => {
  const title = 'e\u0301👩‍👧'.repeat(64)
  const origin = { ...flight, title, screen: '🇨🇦'.repeat(80) }
  const meta = original(origin, '0.0.0', 2, 1, time)
  const png = annotate(encode(frame), meta)
  assert.deepEqual(inspect(png).metadata.origin, origin)
  for (const invalid of [title + 'a', 'e' + '\u0301'.repeat(2048), 'A\0B', 'a\uD800']) {
    assert.throws(() => original({ ...flight, title: invalid }, '0.0.0', 2, 1, time))
  }
})

test('read Apple ImageIO EXIF language alternatives and compressed comments with strict bounds', () => {
  const png = encode(frame)
  const meta = testPhoto()
  const json = JSON.stringify(meta)
  const apple = text => chunk('iTXt', Buffer.from('XML:com.adobe.xmp\0\0\0\0\0' +
    '<exif:UserComment>\n<rdf:Alt><rdf:li xml:lang="x-default">' + text +
    '</rdf:li></rdf:Alt>\n</exif:UserComment>'))
  const value = 'TeleOS Photo 1&#xA;' + json.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
  const field = apple(value)
  assert.deepEqual(inspect(extend(png, field)).metadata, meta)
  const compressed = chunk('iTXt', Buffer.concat([Buffer.from('Comment\0\x01\0\0\0'), deflateSync(marker + json)]))
  assert.deepEqual(inspect(extend(png, compressed)).metadata, meta)
  for (const item of [value.replace('&amp;', '&file;'), value + '<!DOCTYPE>', value + ' '.repeat(16384),
    value.replace('&#xA;', '&#6464646;'), value.replace('&amp;', '&#xD800;')]) {
    assert.throws(() => inspect(extend(png, apple(item))))
  }
  assert.throws(() => inspect(extend(png, field, compressed)))
  const big = chunk('zTXt', Buffer.concat([Buffer.from('Comment\0\0'), deflateSync('x'.repeat(16385))]))
  assert.throws(() => inspect(extend(png, big)))
})

test('PNG structure, checksums and decompression fail closed', () => {
  const png = encode(frame)
  const meta = testPhoto()
  const tagged = annotate(png, meta)
  const corrupt = Buffer.from(tagged)
  corrupt[42] ^= 1
  for (const bytes of [png, corrupt, tagged.subarray(0, -1), Buffer.concat([tagged, signature]),
    extend(tagged, chunk('acTL', Buffer.alloc(8))), extend(tagged, chunk('IHDR', Buffer.alloc(13))),
    extend(tagged, chunk('tEXt', Buffer.from('Comment\0unrelated')))]) assert.throws(() => inspect(bytes))
  const oversized = Buffer.from(tagged)
  oversized.writeUInt32BE(0xffffffff, 8)
  assert.throws(() => inspect(oversized))
  assert.throws(() => annotate(png, { ...meta, height: 2 }))
  for (const raster of [Buffer.alloc(8), Buffer.alloc(9, 6), Buffer.alloc(10), Buffer.alloc(65536)]) {
    assert.throws(() => decode({ ...inspect(tagged), blocks: [deflateSync(raster)] }))
  }
})

test('reconstruct all five PNG row filters and bound thumbnails', () => {
  const raster = Buffer.from([
    0, 10, 20, 30, 11, 21, 31,
    1, 10, 20, 30, 1, 1, 1,
    2, 0, 0, 0, 0, 0, 0,
    3, 5, 10, 15, 1, 1, 1,
    4, 0, 0, 0, 0, 0, 0
  ])
  const image = decode({ width: 2, height: 5, channels: 3, blocks: [deflateSync(raster)] })
  assert.deepEqual([...image.rgba], Array(5).fill([10, 20, 30, 255, 11, 21, 31, 255]).flat())
  assert.deepEqual(decode(inspect(encode(image), false)), image)
  const preview = fit({ width: 64, height: 8, rgba: Buffer.alloc(64 * 8 * 4, 48) }, 5)
  assert.deepEqual(preview, { width: 32, height: 4, rgba: Buffer.alloc(32 * 4 * 4, 48) })
})

test('PHOTO-05 thumbnails weight colors by coverage and discard invisible color', () => {
  const rgba = Buffer.alloc(64 * 4)
  rgba.set([255, 0, 0, 255, 0, 0, 255, 0, 255, 255, 0, 0, 0, 255, 255, 0])
  rgba.set([255, 0, 0, 60, 0, 0, 255, 120], 16)
  const before = Buffer.from(rgba)
  const result = fit({ rgba, width: 64, height: 1 }, 32)
  assert.deepEqual([...result.rgba.subarray(0, 12)], [
    255, 0, 0, 128, 0, 0, 0, 0, 85, 0, 170, 90
  ])
  assert.deepEqual(rgba, before)
})

test('PHOTO-04 all orders use stored local capture time, stable UUIDs and save times', () => {
  const a = testPhoto()
  const b = original(home, '0.0.0', 2, 1, time + 60000, 7200)
  const c = copy(a, 'B&W', time + 90000)
  const source = [b, a, c]
  assert.equal(orders.length, 6)
  assert.deepEqual(ordered(source, 'Newest first'), [b, c, a])
  assert.deepEqual(ordered(source, 'Oldest first'), [a, c, b])
  assert.deepEqual(ordered(source, 'Time of day'), [b, c, a])
  assert.deepEqual(ordered(source, 'Last saved'), [c, b, a])
  assert.deepEqual(ordered(source, 'Filter'), [c, b, a])
  assert.deepEqual(ordered(source, 'Game'), ordered([...source].reverse(), 'Game'))
  assert.deepEqual(source, [b, a, c])
})
