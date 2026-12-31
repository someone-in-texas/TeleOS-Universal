'use strict'
const path = require('node:path')
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads')
const { check } = require('../packages/xml.cjs')
const { tree, recheck } = require('../packages/tree.cjs')
const { project } = require('../packages/project.cjs')
const { stageGame, fillExport, discard } = require('../packages/install.cjs')
const { readDirect } = require('../packages/files.cjs')
const { personalProfile } = require('../input/manifest.cjs')
const comet = require('../packages/comet.cjs')
const { registration } = require('./local-games.cjs')
const { reviewedGame } = require('./package.cjs')

function runtime(folder, id, manifest, canceled, stagedManifest, records, managed = false) {
  const snapshot = project(folder, { stagedManifest, canceled, records })
  // Only the verified public installer and checks of an owned copy can
  // inspect a reserved game. Local imports keep the normal identity rules.
  if (id === comet.id && managed) {
    comet.manifest(snapshot.game)
    check(snapshot.game.manifest === manifest)
    return snapshot.fingerprint
  }
  const record = registration(snapshot)
  check(record.id === id && record.manifest === manifest)
  check(reviewedGame(snapshot.files, { reviewNetwork: true }).metadata.id === id)
  return record.fingerprint
}

// Receive only an already reserved, marked destination and a verified
// set of in-memory game files. Reopen it as the running host would.
function inspectExport({ stage, files, hashes, id, manifest }, canceled) {
  try {
    for (const [name, data] of files) files.set(name, Buffer.from(data))
    fillExport(stage, files, hashes, canceled)
    const copy = tree(stage.target, { strict: true, manifest: stage.staged, canceled })
    const fingerprint = runtime(stage.target, id, manifest, canceled, stage.staged, undefined, true)
    recheck(copy.records)
    stage.records = copy.records
    return { stage, runtime: fingerprint, digest: copy.digest }
  } catch (error) {
    discard(stage)
    throw error
  }
}

// Never execute or return source code from the worker. The review covers
// all visible files, even when importing only a controller manifest.
function inspect({ folder, id, kind, manifest, review, root, origin, pinned, reference, observe }, canceled) {
  check(kind === 'game' || kind === 'controller')
  if (observe) {
    // Bind a listing-only decision to the assets already exposed by the
    // library. Neither registration nor an installation grant is needed.
    check(kind === 'game' && !review && !reference && !pinned)
    const records = []
    const snapshot = project(folder, { canceled, records })
    check(snapshot.game.id === id && snapshot.game.manifest === manifest)
    return { records }
  }
  if (reference) {
    // An external game grants access only to its reviewed assets. Keep
    // unrelated author files outside the scan and the worker response.
    check(kind === 'game' && !review && !pinned)
    const records = []
    return { runtime: runtime(folder, id, manifest, canceled, undefined, records), records }
  }
  if (kind === 'game' && review) {
    check(root && origin && review.runtime)
    const stage = stageGame(folder, root, id, review.digest, origin, canceled)
    try {
      check(runtime(stage.target, id, manifest, canceled, stage.staged) === review.runtime)
      recheck(stage.records)
      return { stage }
    } catch (error) {
      discard(stage)
      throw error
    }
  }
  const { digest, count, size, records } = tree(folder, pinned ?
    { canceled, strict: true, byteLimit: 48 * 1024 ** 2 } : { canceled })
  const result = { digest, count, size }
  if (pinned) result.records = records
  if (kind === 'game') result.runtime = runtime(folder, id, manifest, canceled, undefined, undefined, pinned)
  else {
    const profile = personalProfile(readDirect(path.join(folder, 'Controller.xml'), 65536))
    check(profile.id === id && profile.manifest === manifest)
    if (review) {
      check(review.digest === digest)
      result.records = records
    }
  }
  recheck(records)
  return result
}

if (!isMainThread && workerData?.shopCopy) {
  const canceled = () => Atomics.load(workerData.flag, 0) !== 0
  let result
  try {
    const request = workerData.shopCopy
    result = request.stage ? inspectExport(request, canceled) : inspect(request, canceled)
    check(!canceled())
    parentPort.postMessage(result)
  } catch {
    discard(result?.stage)
    parentPort.postMessage(null)
  }
}

// Do not kill a writer. A shared cancellation flag also works during
// synchronous filesystem operations, between chunks and before handoff.
// The caller receives custody of an inactive stage only on success.
function packageJob(request, signal) {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Check the package and review it again.'))
    if (signal?.aborted) return fail()
    const flag = new Int32Array(new SharedArrayBuffer(4))
    const stop = () => Atomics.store(flag, 0, 1)
    const worker = new Worker(__filename, { workerData: { shopCopy: request, flag } })
    const timer = setTimeout(stop, 120000)
    signal?.addEventListener('abort', stop, { once: true })
    let response
    worker.once('message', result => { response = result })
    worker.once('error', stop)
    worker.once('exit', code => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      if (code || !response || Atomics.load(flag, 0)) {
        discard(response?.stage)
        return fail()
      }
      resolve(response)
    })
  })
}

module.exports = { packageJob }
