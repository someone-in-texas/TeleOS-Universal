'use strict'
const fs = require('node:fs')
const path = require('node:path')

const scheme = 'teleos-lab'
const origin = scheme + '://probe/'
const entry = origin + 'index.html'
const downloads = new WeakMap()

function handleDownloads(contents, handler) {
  downloads.set(contents, handler)
  contents.once('destroyed', () => downloads.delete(contents))
}
const assets = new Map([
  [entry, ['index.html', 'text/html; charset=utf-8']],
  [origin + 'probe.css', ['probe.css', 'text/css']],
  [origin + 'probe.js', ['probe.js', 'text/javascript']]
])
const csp = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'",
  "connect-src 'none'", "form-action 'none'", "base-uri 'none'", "frame-ancestors 'none'"
].join('; ')

function preferences(session, preload) {
  return {
    session, preload, sandbox: true, contextIsolation: true,
    nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false,
    webSecurity: true, allowRunningInsecureContent: false, webviewTag: false,
    navigateOnDragDrop: false, spellcheck: false, devTools: false, disableDialogs: true,
    disableBlinkFeatures: 'FileSystemAccessLocal'
  }
}

function denyCapabilities(session, profile) {
  if (profile === undefined ? session.isPersistent() :
    !session.isPersistent() || session.storagePath !== profile) throw new Error('Unexpected session storage')
  session.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
  session.setPermissionCheckHandler(() => false)
  session.setDevicePermissionHandler(() => false)
  session.setDisplayMediaRequestHandler((_request, respond) => respond(null))
  session.on('will-download', (event, item, contents, frame) => {
    // A permitted transfer must already have a host-owned temporary
    // destination. Never let Chromium choose a path or show a second dialog.
    try {
      if (downloads.get(contents)?.(item, frame) === true) return
    } catch { /* deny */ }
    event.preventDefault()
  })
}

function limitNavigation(contents) {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  for (const type of ['will-navigate', 'will-frame-navigate', 'will-redirect', 'will-attach-webview']) {
    contents.on(type, event => event.preventDefault())
  }
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
}

function allow({ url, method }) {
  return method === 'GET' && assets.has(url)
}

function serve(request) {
  if (!allow(request)) return new Response(null, { status: 403 })
  const [file, type] = assets.get(request.url)
  return new Response(fs.readFileSync(path.join(__dirname, '../probe', file)), {
    headers: {
      'Content-Type': type, 'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store'
    }
  })
}

function installProtocol(session) {
  denyCapabilities(session)
  session.webRequest.onBeforeRequest((details, done) => done({ cancel: !allow(details) }))
  session.protocol.handle(scheme, serve)
}

function authorize(contents, event, args) {
  if (args.length || !contents || contents.isDestroyed() || event.sender !== contents ||
      !event.senderFrame || event.senderFrame !== contents.mainFrame ||
      event.senderFrame.url !== entry || contents.getURL() !== entry) {
    throw new Error('Rejected probe request')
  }
}

module.exports = { scheme, entry, preferences, denyCapabilities, limitNavigation, handleDownloads,
  allow, serve, installProtocol, authorize }
