'use strict'
const { crc32, inflateSync } = require('node:zlib')
const { check, validate, dimensions, timestamp, label, maxFile, maxText, marker } = require('./format.cjs')

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const utf8 = new TextDecoder('utf-8', { fatal: true })
const commentKey = Buffer.from('Comment\0')
const appleKey = Buffer.from('XML:com.adobe.xmp\0\0\0\0\0')

function chunk(name, data) {
  const bytes = Buffer.alloc(12 + data.length)
  bytes.writeUInt32BE(data.length)
  bytes.write(name, 4, 4, 'ascii')
  data.copy(bytes, 8)
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
  return bytes
}

function textField(name, text) {
  const ascii = /^[\x20-\x7e\n]*$/.test(text)
  const prefix = name + (ascii ? '\0' : '\0\0\0\0\0')
  return chunk(ascii ? 'tEXt' : 'iTXt', Buffer.from(prefix + text, 'utf8'))
}

function commentData(type, bytes) {
  let data = bytes.subarray(commentKey.length)
  check(data.length <= maxText + 1024)
  let compressed = false
  if (type === 'iTXt') {
    check((data[0] === 0 || data[0] === 1) && data[1] === 0)
    compressed = data[0] === 1
    const language = data.indexOf(0, 2)
    const translated = data.indexOf(0, language + 1)
    check(language >= 2 && translated > language)
    data = data.subarray(translated + 1)
  }
  if (type === 'zTXt') {
    check(data[0] === 0)
    compressed = true
    data = data.subarray(1)
  }
  if (compressed) data = inflateSync(data, { maxOutputLength: maxText })
  const value = type === 'iTXt' ? utf8.decode(data) : data.toString('latin1')
  return decode(value)
}

function decode(value) {
  check(Buffer.byteLength(value) <= maxText && value.startsWith(marker))
  return validate(JSON.parse(value.slice(marker.length)))
}

// Apple ImageIO can put the PNG comment in an XMP EXIF language alternative.
// Accept only that scalar shape. Do not invoke an XML parser or resolve URLs,
// entity declarations, or references embedded in a photo.
function appleComment(data) {
  check(data.length <= 65536)
  const packet = utf8.decode(data.subarray(appleKey.length))
  check(!packet.includes('<!'))
  if (!packet.includes('<exif:UserComment>')) return
  check(packet.indexOf('<exif:UserComment>') === packet.lastIndexOf('<exif:UserComment>'))
  const field = /<exif:UserComment>\s*<rdf:Alt>\s*<rdf:li xml:lang="x-default">([^<>]*)<\/rdf:li>\s*<\/rdf:Alt>\s*<\/exif:UserComment>/.exec(packet)
  check(field)
  const entities = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"]])
  const clean = field[1].replace(/&(?:(amp|lt|gt|quot|apos|#x[0-9a-fA-F]{1,6}|#[0-9]{1,7});)?/g, (_, entity) => {
    check(entity)
    if (entities.has(entity)) return entities.get(entity)
    const code = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1))
    check(code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff))
    return String.fromCodePoint(code)
  })
  return decode(clean)
}

// Accept only the single-frame, non-interlaced, 8-bit RGB/RGBA format the
// desktop writes. Check dimensions before any pixel allocation or inflation.
function inspect(bytes, tagged = true) {
  check(Buffer.isBuffer(bytes) && bytes.length <= maxFile && bytes.subarray(0, 8).equals(signature))
  let pos = 8
  let header
  let metadata
  let count = 0
  let afterPixels = false
  const blocks = []
  while (pos + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(pos)
    const end = pos + 8 + length
    check(end + 4 <= bytes.length && ++count <= 65536)
    check(crc32(bytes.subarray(pos + 4, end)) === bytes.readUInt32BE(end))
    const type = bytes.toString('latin1', pos + 4, pos + 8)
    const data = bytes.subarray(pos + 8, end)
    check(/^[a-zA-Z]{2}[A-Z][a-zA-Z]$/.test(type))
    if (!header) {
      check(type === 'IHDR' && length === 13)
      const width = data.readUInt32BE(0)
      const height = data.readUInt32BE(4)
      dimensions(width, height)
      check(data[8] === 8 && (data[9] === 2 || data[9] === 6) && !data[10] && !data[11] && !data[12])
      header = { width, height, channels: data[9] === 6 ? 4 : 3 }
    } else if (type === 'IDAT') {
      check(!afterPixels)
      blocks.push(data)
    } else if (type === 'IEND') {
      check(length === 0 && end + 4 === bytes.length && blocks.some(b => b.length))
      check(tagged ? metadata?.width === header.width && metadata?.height === header.height : !metadata)
      return { ...header, blocks, metadata }
    } else {
      if (blocks.length) afterPixels = true
      check(/^[a-z]/.test(type) && !['acTL', 'fcTL', 'fdAT', 'tRNS'].includes(type))
      if (['iTXt', 'tEXt', 'zTXt'].includes(type) && data.subarray(0, commentKey.length).equals(commentKey)) {
        check(!metadata)
        metadata = commentData(type, data)
      } else if (type === 'iTXt' && data.subarray(0, appleKey.length).equals(appleKey)) {
        const record = appleComment(data)
        if (record) {
          check(!metadata)
          metadata = record
        }
      }
    }
    pos = end + 4
  }
  throw new Error('Incomplete screenshot')
}

function annotate(png, meta) {
  const { width, height } = inspect(png, false)
  validate(meta)
  check(meta.width === width && meta.height === height)
  const comment = marker + JSON.stringify(meta)
  check(Buffer.byteLength(comment) <= maxText)
  const title = label(meta.origin)
  const version = meta.origin.version ? ' v' + meta.origin.version : ''
  const at = timestamp(meta)
  const fields = [
    textField('Title', title),
    textField('Creation Time', at),
    textField('Software', 'TeleOS ' + meta.consoleVersion),
    textField('Description', title + version + ' · ' + at + ' · ' + meta.effect),
    textField('Comment', comment)
  ]
  check(png.length + fields.reduce((sum, field) => sum + field.length, 0) <= maxFile)
  return Buffer.concat([png.subarray(0, 33), ...fields, png.subarray(33)])
}

module.exports = { signature, chunk, inspect, annotate }
