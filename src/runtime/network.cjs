'use strict'
const { BlockList, isIP } = require('node:net')

// Public host names on the regular TLS port only. A name may resolve to a
// special address even when it looks public, so check all returned answers.
const localNames = new Set(['alt', 'arpa', 'corp', 'example', 'home', 'internal', 'invalid', 'intranet',
  'lan', 'local', 'localdomain', 'localhost', 'onion', 'private', 'test'])
const resources = new Set(['stylesheet', 'script', 'image', 'font', 'xhr', 'media'])
const special = new BlockList()
for (const subnet of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.31.196.0/24', '192.52.193.0/24',
  '192.88.99.0/24', '192.168.0.0/16', '192.175.48.0/24', '198.18.0.0/15', '198.51.100.0/24',
  '203.0.113.0/24', '224.0.0.0/3', '2001::/23', '2001:db8::/32', '2002::/16', '2620:4f:8000::/48',
  '3fff::/20']) {
  const [address, prefix] = subnet.split('/')
  special.addSubnet(address, Number(prefix), isIP(address) === 4 ? 'ipv4' : 'ipv6')
}

function publicEndpoint({ address, family }) {
  if (typeof address !== 'string' || address.includes('%')) return false
  if (family === 'ipv4' && isIP(address) === 4) return !special.check(address)
  // Limit IPv6 to global unicast space. In particular, exclude mapped
  // addresses, translations, local networks, multicast and loopback.
  return family === 'ipv6' && /^[23][a-f\d]{3}:/i.test(address) && isIP(address) === 6 &&
    !special.check(address, 'ipv6')
}

function remoteHost({ url, resourceType, method, uploadData }) {
  if (typeof url !== 'string' || url.length > 8192 || !URL.canParse(url)) return
  const parsed = new URL(url)
  const { hostname } = parsed
  const labels = hostname.split('.')
  if (parsed.href !== url || parsed.username || parsed.password || parsed.port ||
      !hostname || hostname.length > 253 || isIP(hostname) || labels.length < 2 ||
      localNames.has(labels.at(-1)) || !/^[a-z]{2,63}$/.test(labels.at(-1)) ||
      labels.some(part => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) return
  if (uploadData?.length && (method !== 'POST' || !Array.isArray(uploadData) ||
      !uploadData.every(item => Buffer.isBuffer(item?.bytes) && !('file' in item) && !('blobUUID' in item)))) return
  if (resourceType === 'webSocket') {
    if (parsed.protocol === 'wss:' && method === 'GET') return hostname
  } else if (parsed.protocol === 'https:' && resources.has(resourceType) &&
    (['GET', 'HEAD'].includes(method) || (resourceType === 'xhr' && ['POST', 'OPTIONS'].includes(method)))) {
    return hostname
  }
}

const privateRequest = new Set(['authorization', 'cookie', 'cookie2', 'proxy-authorization', 'referer'])
const privateReply = new Set(['alt-svc', 'clear-site-data', 'link', 'nel', 'proxy-authenticate',
  'report-to', 'reporting-endpoints', 'set-cookie', 'set-cookie2', 'www-authenticate'])
const omit = (headers, blocked) => Object.fromEntries(Object.entries(headers)
  .filter(([key]) => !blocked.has(key.toLowerCase())))

// Electron keeps one listener per event per session. Install all of these
// on the game partition, before lifting offline emulation for this launch.
// Chromium remains responsible for TLS, CORS and local-network permissions.
// A resolver check is an additional filter. It cannot pin Chromium's socket.
function connect(partition, contents, access, local, resolve) {
  const traffic = partition.webRequest
  const pending = new Map()
  const allowed = new Map()
  let closed = false

  function current(details) {
    try {
      const { frame, webContents, webContentsId, initiatorOrigin } = details
      return !closed && !contents.isDestroyed() && webContentsId === contents.id &&
        webContents === contents && !!frame && frame === contents.mainFrame && !frame.detached &&
        frame.url === contents.getURL() && access.document(frame.url) && initiatorOrigin + '/' === access.origin
    } catch { return false }
  }

  async function authorize(details) {
    const host = remoteHost(details)
    if (!host || !current(details) || allowed.size + pending.size >= 128) return false
    const { id, url } = details
    if (pending.has(id) || allowed.has(id)) return false
    let abort, timer
    const cancelled = new Promise(done => {
      abort = () => done({})
      timer = setTimeout(abort, 10000)
    })
    pending.set(id, abort)
    try {
      const { endpoints } = await Promise.race([resolve(host), cancelled])
      if (pending.get(id) !== abort || !Array.isArray(endpoints) || !endpoints.length || !endpoints.every(publicEndpoint) ||
          !current(details)) return false
      allowed.set(id, url)
      return true
    } finally {
      clearTimeout(timer)
      if (pending.get(id) === abort) pending.delete(id)
    }
  }

  traffic.onBeforeRequest((details, done) => {
    if (!closed && local(details)) return done({})
    authorize(details).then(ok => done({ cancel: !ok }), () => done({ cancel: true }))
  })
  const authorized = details => allowed.get(details.id) === details.url && current(details)
  traffic.onBeforeSendHeaders((details, done) => {
    if (!closed && local(details)) return done({})
    if (!authorized(details) || !details.requestHeaders) return done({ cancel: true })
    done({ requestHeaders: omit(details.requestHeaders, privateRequest) })
  })
  traffic.onHeadersReceived((details, done) => {
    if (!closed && local(details)) return done({})
    const status = details.statusCode
    if (!authorized(details) || !details.responseHeaders || !Number.isInteger(status) ||
        (status >= 300 && status < 400) || [401, 407].includes(status)) return done({ cancel: true })
    done({ responseHeaders: omit(details.responseHeaders, privateReply) })
  })
  const release = ({ id }) => {
    pending.get(id)?.()
    pending.delete(id)
    allowed.delete(id)
  }
  traffic.onErrorOccurred(release)
  traffic.onCompleted(release)

  return () => {
    closed = true
    for (const abort of pending.values()) abort()
    pending.clear()
    allowed.clear()
    traffic.onBeforeRequest((_details, done) => done({ cancel: true }))
    traffic.onBeforeSendHeaders(null)
    traffic.onHeadersReceived(null)
    traffic.onErrorOccurred(null)
    traffic.onCompleted(null)
  }
}

module.exports = { publicEndpoint, remoteHost, connect }
