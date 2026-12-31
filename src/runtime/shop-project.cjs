'use strict'
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads')
const { createHash } = require('node:crypto')
const path = require('node:path')
const { check } = require('../packages/xml.cjs')
const { selection, separateProject } = require('../packages/files.cjs')
const { identity, recheck } = require('../packages/tree.cjs')
const { subscription } = require('../packages/subscription.cjs')
const { readShop } = require('../packages/shop.cjs')
const { projectShop } = require('./shop-view.cjs')

const name = 'TeleOS-Shop.xml'
const hash = data => createHash('sha256').update(data).digest('hex')

// On reopen only the accepted XML may substitute for an edited or
// unavailable manifest. Revalidate every image, package and track at its
// source. A fresh review or install always requires the live manifest.
function snapshot({ library, value, previous, reopen = false, observe = false }) {
  const seen = observe ? new Map() : null
  const input = selection(value, name, undefined, seen && ((file, stat, bytes) => {
    const stamp = identity(stat), digest = hash(bytes)
    const prior = seen.get(file)
    check(!prior || (prior[1] === stamp && prior[2] === digest))
    seen.set(file, [file, stamp, digest])
  }))
  const folder = path.resolve(input.folder)
  separateProject(folder, library)
  check(!previous || folder === previous.folder)
  let live
  try { live = input.get(name, 256 * 1024) } catch (error) {
    if (!reopen) throw error
  }
  const xml = reopen ? Buffer.from(previous.xml, 'base64') : live
  const saved = !live || !live.equals(xml)
  const resources = new Map(), media = new Map()
  const catalog = readShop({
    // An accepted local manifest is only for browsing. Never let a newly
    // added file in the working folder create a verified source transition.
    has(file) { return !(reopen && file === 'TeleOS-Source-Moves.xml') && input.has(file) },
    get(file, max) {
      const bytes = file === name ? xml : input.get(file, max)
      const digest = hash(bytes)
      check(!resources.has(file) || resources.get(file) === digest)
      resources.set(file, digest)
      return bytes
    }
  })
  check(!catalog.moves, 'Use the verified GitHub shop to review source moves')
  const shop = projectShop(catalog, media, 'local', previous)
  const record = subscription(folder, shop, xml, previous)
  shop.key = record.key
  shop.saved = saved
  const fingerprint = hash(JSON.stringify([...resources]))
  if (seen) {
    check(!saved)
    const records = [...seen.values()]
    recheck(records)
    return { shop, record, fingerprint, records }
  }
  return { shop, record, media, fingerprint }
}

// A slow folder or a large authoring project must not block keyboard
// routing or Home. Each worker receives one host-selected source and
// returns only validated presentation data and a private registration.
if (!isMainThread && workerData?.shopProject) {
  try {
    const result = snapshot(workerData.shopProject)
    parentPort.postMessage(result)
  } catch { parentPort.postMessage(null) }
}

function loadProject(request, signal) {
  return new Promise((resolve, reject) => {
    const unavailable = () => new Error('Review the local shop and its files again.')
    if (signal?.aborted) return reject(unavailable())
    const worker = new Worker(__filename, { workerData: { shopProject: request } })
    let response
    function stop() {
      response = null
      worker.terminate().catch(() => {})
      reject(unavailable())
    }
    const timer = setTimeout(stop, 30000)
    signal?.addEventListener('abort', stop, { once: true })
    worker.once('error', stop)
    worker.once('message', result => { response = result })
    worker.once('exit', code => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      if (code || !response || signal?.aborted) return reject(unavailable())
      for (const [key, data] of response.media ?? []) {
        response.media.set(key, Buffer.from(data.buffer, data.byteOffset, data.byteLength))
      }
      resolve(response)
    })
  })
}

module.exports = { snapshot, loadProject }
