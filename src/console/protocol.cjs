'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { scheme, denyCapabilities, limitNavigation } = require('../host/isolation.cjs')
const { respond } = require('../runtime/assets.cjs')
const { barURL } = require('./window.cjs')
const { githubSource } = require('../packages/identity.cjs')

const origin = scheme + '://home/'
const entry = origin + 'index.html'
const sources = ['index.html', 'home.css', 'panels.css', 'home.js', 'panels.js', 'sound.js', 'gallery.js', 'gallery.css',
  'shops.js', 'shops.css', 'pointer.js', 'settings.js', 'settings.css',
  'notice.html', 'notice.css', 'controllers.css', 'controllers.js', 'contrast.css', 'toolbar.html', 'toolbar.css']
const direct = new Set(['ready', 'left', 'right', 'up', 'down', 'back', 'previous', 'next', 'select',
  'wheelNext', 'wheelPrevious', 'openPhotos',
  'gameMenu', 'details', 'controllers', 'mute', 'power', 'close', 'sortBack', 'hideControls', 'refresh', 'motion'])
const policy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self'", "media-src 'self'",
  "connect-src 'none'", "object-src 'none'", "frame-src 'none'", "worker-src 'none'",
  "form-action 'none'", "frame-ancestors 'none'", "base-uri 'none'"
].join('; ')

function resources(media, previews = new Map()) {
  const bytes = new Map()
  for (const name of sources) bytes.set(origin + name, fs.readFileSync(path.join(__dirname, 'ui', name)))
  for (const [name, data] of media) {
    if (!/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp|m4a|mp3|wav)$/i.test(name)) {
      throw new Error('Invalid Home media name')
    }
    if (!/^(?:game|shop|music|listing)\//.test(name)) bytes.set(origin + name, data)
  }
  function get(url) {
    if (bytes.has(url)) return bytes.get(url)
    if (!url.startsWith(origin)) return
    const key = url.slice(origin.length)
    if (/^preview-\d+\.png$/.test(key)) return previews.get(key)
    if (/^(?:shop|game|listing)\/[a-f0-9]{64}\.(?:png|jpe?g|webp)$/.test(key)) return media.get(key)
    if (/^music\/[a-f0-9]{64}\.(?:mp3|wav)$/.test(key)) return media.get(key)
  }
  function allow({ method, url, resourceType }) {
    return (method === 'GET' || method === 'HEAD') && !!get(url) && resourceType !== 'subFrame' &&
      (resourceType !== 'mainFrame' || url === entry || url === origin + 'notice.html' || url === barURL)
  }
  function serve(request) {
    if (!allow(request)) return new Response(null, { status: 403 })
    const { method, url, headers } = request
    const response = respond(method, url, get(url), headers.get('range'))
    response.headers.set('Content-Security-Policy', policy)
    if (url === entry) {
      const permissions = response.headers.get('Permissions-Policy')
      response.headers.set('Permissions-Policy', permissions.replace('battery=()', 'battery=(self)'))
    }
    response.headers.delete('Access-Control-Allow-Origin')
    return response
  }
  return { allow, serve }
}

function install(partition, media, previews) {
  const assets = resources(media, previews)
  denyCapabilities(partition)
  partition.webRequest.onBeforeRequest((details, done) => done({ cancel: !assets.allow(details) }))
  partition.protocol.handle(scheme, assets.serve)
}

function fromHome(contents, event) {
  return !!contents && !contents.isDestroyed() && event.sender === contents && !!event.senderFrame &&
    event.senderFrame === contents.mainFrame && !event.senderFrame.detached &&
    event.senderFrame.url === entry && contents.getURL() === entry
}

function action(contents, event, args) {
  if (!fromHome(contents, event) || args.length !== 1) return null
  const [key] = args
  if (typeof key !== 'string' || key.length > 48 || (!direct.has(key) &&
      !/^(?:(?:click|hover)-[a-zA-Z][a-zA-Z0-9-]*|shelf-[0-9]{1,3}|gameMenu-[1-9]\d{0,2})$/.test(key) &&
      !/^(?:day-\d{1,2}|period-[012]|rank-\d{1,6}|pad(?:Ready|Cancel)-[1-9]\d{0,9})$/.test(key))) return null
  return key
}

// Only the privileged Home document can submit an address. Forward a
// canonical public slug or an invalid result, never the raw input.
function address(contents, event, args) {
  if (!fromHome(contents, event) || args.length !== 2) return
  const [id, input] = args
  if (!Number.isSafeInteger(id) || id < 1 || typeof input !== 'string' || input.length > 240) return
  let source
  if (!/[\p{C}]|github_pat_|gh[pousr]_/iu.test(input)) {
    try { source = githubSource(input).url } catch { /* Show a fixed format hint. */ }
  }
  return { id, source }
}

// Send only to Home, after its latest console:view. A frame may be shared
// by several shots but each wait has its own response and deadline.
let nextPaint = 0
function painted(contents, view, { timeout = 1500, hideReceipts = false } = {}) {
  if (contents.isDestroyed() || contents.getURL() !== entry ||
      !Number.isSafeInteger(view) || view < 1) return Promise.resolve(false)
  const id = ++nextPaint
  const ipc = contents.ipc
  return new Promise(resolve => {
    const finish = ready => {
      clearTimeout(alarm)
      ipc.off('console:painted', receive)
      resolve(ready)
    }
    const receive = (event, ...args) => {
      if (args.length === 2 && args[0] === id && typeof args[1] === 'boolean' && fromHome(contents, event)) {
        finish(args[1])
      }
    }
    const alarm = setTimeout(() => finish(false), timeout)
    ipc.on('console:painted', receive)
    try { contents.send('console:paint', id, view, hideReceipts) } catch { finish(false) }
  })
}

function listen(contents, callback, review, focus, workArea) {
  limitNavigation(contents)
  contents.ipc.on('console:action', (event, ...args) => {
    const key = action(contents, event, args)
    if (key) callback(key)
  })
  if (workArea) contents.ipc.on('console:area', (event, ...args) => {
    if (fromHome(contents, event) && args.length === 2 &&
        args.every(n => Number.isSafeInteger(n) && n > 0 && n <= 65536)) workArea(...args)
  })
  if (focus) contents.ipc.on('console:focus', (event, ...args) => {
    if (!fromHome(contents, event) || args.length !== 2) return
    const [view, id] = args
    if (Number.isSafeInteger(view) && view > 0 && typeof id === 'string' && /^[a-zA-Z][a-zA-Z0-9-]{0,41}$/.test(id)) {
      focus(view, id)
    }
  })
  let pending
  contents.ipc.on('console:activate', (event, ...args) => {
    const [view, value] = args
    if (args.length !== 2 || !pending || view !== pending) return
    const key = action(contents, event, [value])
    if (!key || key === 'ready' || key.startsWith('padReady-') || key.startsWith('padCancel-')) return
    pending = undefined
    callback(key, view)
  })
  if (review) contents.ipc.on('console:repository', (event, ...args) => {
    const result = address(contents, event, args)
    if (result) review(result.id, result.source)
  })
  // Only a keyboard request can arm this listener. The desktop also
  // compares the reply's view with the current one at dispatch time.
  return view => {
    if (!Number.isSafeInteger(view) || view < 1 || contents.isDestroyed()) return
    pending = view
    contents.send('console:activate', view)
  }
}

module.exports = { entry, origin, resources, install, action, address, painted, listen }
