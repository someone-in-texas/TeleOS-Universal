'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { directory, readDirect } = require('../packages/files.cjs')
const { exportName, exportFile, limit } = require('../host/transfers.cjs')

function check(ok) {
  if (!ok) throw new Error('Cannot verify this game export')
}

function source(access, item) {
  const url = item.getURL()
  const chain = item.getURLChain()
  if (item.hasUserGesture() !== true || item.getInitiatorOrigin() + '/' !== access.origin ||
      typeof url !== 'string' || url.length > 4096 || chain.length !== 1 || chain[0] !== url) return
  if (access.owns(url)) return { url }
  const prefix = 'blob:' + access.origin
  const length = item.getTotalBytes()
  if (!url.startsWith(prefix) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(url.slice(prefix.length)) ||
      !Number.isInteger(length) || length < 1 || length > limit) return
  return { url, length }
}

// Local downloads always use the approved snapshot, even if the page
// changes during the Save dialog. Chromium's own transfer is canceled.
async function localBytes(access, url) {
  const response = access.serve(new Request(url))
  const size = Number(response.headers.get('Content-Length'))
  check(response.status === 200 && size > 0 && size <= limit)
  const bytes = Buffer.from(await response.arrayBuffer())
  check(bytes.length === size)
  return bytes
}

// The game may revoke a blob URL as soon as the click returns. Preserve
// Chromium's original transfer into a fresh directory under launcher
// scratch, with no suggested name and a bounded, previously known size.
function blobBytes(item, scratch, length, current) {
  const root = directory(scratch)
  const folder = fs.mkdtempSync(path.join(scratch, 'transfer-'))
  const identity = directory(folder)
  const temp = path.join(folder, 'data.bin')
  function cleanup() {
    directory(scratch, root)
    directory(folder, identity)
    fs.rmSync(folder, { recursive: true, force: true })
  }
  try { item.setSavePath(temp) } catch (error) {
    cleanup()
    throw error
  }
  return new Promise((resolve, reject) => {
    const cancel = () => {
      try { item.cancel() } catch { /* already retired */ }
    }
    const limitTime = setTimeout(cancel, 15000)
    item.on('updated', () => {
      if (!current() || item.getReceivedBytes() > length || item.getTotalBytes() !== length) cancel()
    })
    item.once('done', (_, state) => {
      clearTimeout(limitTime)
      try {
        check(state === 'completed' && current() && item.getSavePath() === temp &&
          item.getReceivedBytes() === length && item.getTotalBytes() === length)
        directory(folder, identity)
        const bytes = readDirect(temp, length)
        check(bytes.length === length)
        resolve(bytes)
      } catch (error) { reject(error) }
    })
  }).finally(cleanup)
}

function download(gate, item, frame) {
  const { contents, access } = gate.guest
  if (contents.isDestroyed() || !frame || frame !== contents.mainFrame || frame.detached) return false
  const offer = source(access, item)
  if (!offer) return false
  const name = exportName(item.getFilename())
  const current = gate.begin()
  if (!current) return false
  const { dialogs } = gate
  const blob = offer.length !== undefined
  try {
    const load = blob ? blobBytes(item, dialogs.scratch, offer.length, current) : localBytes(access, offer.url)
    load.then(async bytes => {
      if (!current()) return
      const file = await dialogs.save(name)
      if (file && current()) exportFile(file, bytes, dialogs.excluded)
    }).catch(async () => {
      if (current()) await dialogs.failed()
    }).finally(() => { gate.busy = false }).catch(() => {})
    return blob
  } catch {
    gate.busy = false
    return false
  }
}

module.exports = { download, source }
