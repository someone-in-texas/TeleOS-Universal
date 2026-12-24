'use strict'

// Behavior reference: Mac CartridgeKit/Asset.swift. Requests only index the
// captured byte map, never a directory, URL helper, or host network client.
const types = new Map(Object.entries({
  js: 'text/javascript', mjs: 'text/javascript', css: 'text/css',
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
  wasm: 'application/wasm', json: 'application/json', svg: 'image/svg+xml',
  glb: 'model/gltf-binary', gltf: 'model/gltf+json', webp: 'image/webp',
  woff2: 'font/woff2', woff: 'font/woff', vtt: 'text/vtt', ttf: 'font/ttf', otf: 'font/otf',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', wav: 'audio/wav',
  mp4: 'video/mp4', webm: 'video/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', png: 'image/png', avif: 'image/avif', ico: 'image/vnd.microsoft.icon', txt: 'text/plain',
  // Common media types inferred by the Mac reader. Keep Chromium's
  // audio/wav spelling for WAVE. Never infer an active document from
  // an OS file association or from the file contents.
  bmp: 'image/bmp', tiff: 'image/tiff', tif: 'image/tiff', heic: 'image/heic', heif: 'image/heif',
  flac: 'audio/flac', mpeg: 'video/mpeg', mpg: 'video/mpeg', mov: 'video/quicktime', m4v: 'video/x-m4v',
  aac: 'audio/aac', ogv: 'video/ogg', opus: 'audio/ogg', oga: 'audio/ogg', aiff: 'audio/aiff',
  mid: 'audio/midi', midi: 'audio/midi', obj: 'model/obj', csv: 'text/csv', md: 'text/markdown'
}))
const offlinePolicy = [
  "default-src 'self' teleos: data: blob: 'unsafe-inline' 'wasm-unsafe-eval'",
  "object-src 'none'", "frame-src 'none'", "base-uri 'self'", "form-action 'none'", "frame-ancestors 'none'"
].join('; ')
// A game can opt in for its current document. Keep workers on the local
// scheme with their own offline policy, even while the game is online.
const connectedPolicy = offlinePolicy.replace('blob:', 'blob: https: wss:') + "; worker-src 'self'"
const permissions = ['camera', 'microphone', 'geolocation', 'gamepad', 'usb', 'serial', 'hid',
  'display-capture', 'payment', 'midi', 'battery'].map(feature => feature + '=()').join(', ')

function relative(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 1024 &&
    !/[\\:\x00-\x1f\x7f]/.test(name) && name.split('/').every(component =>
      component && !component.startsWith('.') && !component.endsWith('.') && component.trim() === component)
}

function resourceName(url, origin, entry) {
  if (typeof url !== 'string' || !url.startsWith(origin)) return null
  const path = url.slice(origin.length).split(/[?#]/, 1)[0]
  if (!path) return entry
  try {
    const decoded = decodeURIComponent(path)
    return relative(decoded) ? decoded : null
  } catch {
    return null
  }
}

function byteRange(value, size) {
  const pair = /^bytes=([0-9]*)-([0-9]*)$/.exec(value)
  if (!size || !pair) return null
  // The Mac limit applies to the value. Discard only redundant leading
  // zeros before bounding the two conversions to signed 64-bit integers.
  const start = pair[1].replace(/^0+(?=\d)/, '')
  const end = pair[2].replace(/^0+(?=\d)/, '')
  if (start.length > 19 || end.length > 19) return null
  const max = 9223372036854775807n
  if ((start && BigInt(start) > max) || (end && BigInt(end) > max)) return null
  if (!start) return Number(end) > 0 ? [Math.max(0, size - Number(end)), size] : null
  const first = Number(start)
  if (first >= size || (end && Number(end) < first)) return null
  return [first, end ? Math.min(size, Number(end) + 1) : size]
}

function respond(method, name, bytes, range, online = false) {
  const dot = name.lastIndexOf('.')
  const extension = dot > name.lastIndexOf('/') ? name.slice(dot + 1).toLowerCase() : ''
  const type = types.get(extension) || 'application/octet-stream'
  const headers = {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
    'X-Content-Type-Options': 'nosniff',
    'X-DNS-Prefetch-Control': 'off',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': permissions
  }
  // Give worker scripts their own policy too. They have a separate
  // execution context from the page that requested them.
  if (type.startsWith('text/html') || type === 'text/javascript' || type === 'image/svg+xml') {
    headers['Content-Security-Policy'] = online === true && type.startsWith('text/html') ? connectedPolicy : offlinePolicy
  }
  const size = bytes.length
  const selection = range === null ? [0, size] : byteRange(range, size)
  if (!selection) {
    headers['Content-Length'] = '0'
    headers['Content-Range'] = 'bytes */' + size
    return new Response(null, { status: 416, headers })
  }
  const [first, limit] = selection
  headers['Content-Length'] = String(limit - first)
  if (range !== null) headers['Content-Range'] = 'bytes ' + first + '-' + (limit - 1) + '/' + size
  const body = method === 'HEAD' || first === limit ? null : bytes.subarray(first, limit)
  return new Response(body, { status: range === null ? 200 : 206, headers })
}

function grant(game, assets, redirects = new Map()) {
  const origin = 'teleos://' + game.id + '/'
  const lookup = url => resourceName(url, origin, game.entry)
  const urlFor = name => origin + name.split('/').map(encodeURIComponent).join('/')
  function owns(url) {
    const name = lookup(url)
    return name !== null && (assets.has(name) || redirects.has(name))
  }
  function document(url) {
    return owns(url) && !redirects.has(lookup(url)) && /\.html?$/i.test(lookup(url))
  }
  function allow({ url, method, resourceType }) {
    if (method !== 'GET' && method !== 'HEAD') return false
    if (resourceType === 'subFrame') return false
    if (resourceType === 'mainFrame') return document(url)
    if (url.startsWith('data:') || url.startsWith('blob:' + origin)) return true
    return lookup(url) !== null
  }
  function serve(request, online = false) {
    const name = lookup(request.url)
    if (!name || !allow(request)) return new Response(null, { status: 403 })
    const alias = redirects.get(name)
    if (alias) return respond(request.method, alias.target, alias.bytes, request.headers.get('range'))
    if (!assets.has(name)) return new Response(null, { status: 404 })
    return respond(request.method, name, assets.get(name), request.headers.get('range'),
      game.network === 'https' && online)
  }
  return Object.freeze({
    origin, entry: urlFor(game.entry), log: game.log ? urlFor(game.log) : null,
    lookup, owns, document, allow, serve
  })
}

module.exports = { relative, resourceName, byteRange, grant, respond }
