'use strict'
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { isDeepStrictEqual: same } = require('node:util')
const { targets } = require('../../targets.json')
const { info, readDirect, separateProject } = require('../packages/files.cjs')
const { reviewRelease, requireUpgrade } = require('./system-release.cjs')
const { verifyDownload, verifyImage } = require('./system-image.cjs')
const { inspectDestination, selections, reserve, interrupted, keepSelection } = require('./system-store.cjs')
const { waitForStart, inspectStart } = require('./system-start.cjs')

const policies = { win32: 'authenticode', darwin: 'developer-id-notarized', linux: 'signed-linux-package' }
const running = library => path.join(library, 'running')

function check(ok) {
  if (!ok) throw new Error('Could not verify this installation. Preserve both copies and review again.')
}

function processLock(library, pid) {
  const bytes = readDirect(running(library), 128)
  const match = /^([1-9]\d{0,8}) ([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.exec(bytes.toString())
  check(match && Number(match[1]) === pid)
  return bytes
}

// Plain Node only. The installer supplies its own trusted, synchronous
// policy checks and process monitor. No defaults, CLI or renderer entry
// point. The calling application owns the native adapters and trust pins.
function systemInstaller({ key, source, target, signer, host, clock }) {
  check(!process.versions.electron && targets.some(t => t.platform === process.platform &&
    t.arch === process.arch && t.id === target))
  check(typeof signer === 'string' && signer.trim().length > 0 &&
    ['available', 'verifyNative', 'idle', 'extract', 'launch'].every(name => typeof host?.[name] === 'function'))
  const trust = Object.freeze({ key, source, target })
  const policy = Object.freeze({ target, kind: policies[process.platform], signer })
  const reviews = new WeakMap()
  const waiting = new WeakMap()
  const recoveries = new WeakMap()

  function available() {
    check(host.available(policy) === true)
  }

  function idle(root, library) {
    check(host.idle(root, library) === true && !info(running(library)))
  }

  function verify(copy) {
    const image = verifyImage(copy.release, copy.folder)
    const result = host.verifyNative(image, policy)
    check(same(result, { ...policy, verified: true, binary: image.binary, identity: copy.release.identity }))
    check(same(image, verifyImage(copy.release, copy.folder)))
    return image
  }

  function current({ root, library }) {
    available()
    const where = inspectDestination(root, library, false)
    const head = selections(where, trust)
    const selected = head.current && verify(head.current)
    check(same(head, selections(where, trust)))
    return Object.freeze({ selected, previous: head.previous, pending: head.pending })
  }

  function recoveryState({ root, library }) {
    available()
    const where = inspectDestination(root, library, false)
    idle(root, library)
    const saved = interrupted(where, trust)
    const candidate = verify(saved.candidate)
    const previous = saved.previous && verify(saved.previous)
    const selected = saved.committed ? candidate : previous
    const other = saved.committed ? previous : candidate
    const plan = Object.freeze({ action: 'keep', root, library, policy, selected, other, committed: saved.committed })
    check(same(saved, interrupted(where, trust)))
    idle(root, library)
    return { where, saved, plan }
  }

  function reviewRecovery(request) {
    const state = recoveryState(request)
    recoveries.set(state.plan, state)
    return state.plan
  }

  async function keepCurrent(plan, confirm) {
    const state = recoveries.get(plan)
    check(recoveries.delete(plan))
    check(same(recoveryState(plan), state))
    if (await confirm(plan) !== 'KEEP CURRENT') return Object.freeze({ status: 'canceled' })
    check(same(recoveryState(plan), state))
    keepSelection(state.where, trust, state.saved)
    return Object.freeze({ status: 'kept', image: plan.selected })
  }

  function inspect(input) {
    const { action, root, archive, library, bytes, signature, url } = input
    check(action === 'install' || action === 'update')
    const release = reviewRelease(bytes, signature, { ...trust, url })
    separateProject(archive, library)
    separateProject(archive, root)
    const where = inspectDestination(root, library, action === 'install')
    available()
    idle(root, library)
    const stamp = verifyDownload(release, archive)
    let head, previous
    if (action === 'update') {
      head = selections(where, trust)
      check(!head.pending && head.current)
      requireUpgrade(head.current.release, release)
      previous = verify(head.current)
    }
    const plan = Object.freeze({ action, root, archive, library, policy, release, previous })
    return { plan, where, head, stamp }
  }

  function review({ action, root, archive, library, bytes, signature, url }) {
    check(Buffer.isBuffer(bytes) && bytes.length <= 4096 && Buffer.isBuffer(signature) && signature.length === 64)
    const input = { action, root, archive, library, bytes: Buffer.from(bytes), signature: Buffer.from(signature), url }
    const state = inspect(input)
    reviews.set(state.plan, { state, input })
    return state.plan
  }

  function candidate(state, slot) {
    available()
    const { plan } = state
    const next = slot.staged()
    check(same(next.release, plan.release))
    if (plan.previous) check(same(verify(state.head.current), plan.previous))
    const image = verify(next)
    check(same(next, slot.staged()))
    return image
  }

  async function stage(state, slot) {
    const { plan, stamp } = state
    const { root, library, archive, release } = plan
    check(await host.extract(Object.freeze({ archive, folder: slot.application, release })) === true)
    check(verifyDownload(release, archive) === stamp)
    const image = candidate(state, slot)
    idle(root, library)
    const { application, target, version, build, identity } = release
    const proof = Object.freeze({ application, target, version, build, identity, library: slot.where.scope,
      entry: image.entry, binary: image.binary, challenge: randomUUID() })
    return { state, slot, image, proof }
  }

  // A slow or unidentifiable process is never killed. Keep its exclusive
  // reservation and return a one-use handle to check the same launch later.
  function hold(context, blocked) {
    const result = Object.freeze({ status: blocked ? 'blocked' : 'pending', image: context.image })
    waiting.set(result, { ...context, blocked })
    return result
  }

  async function settle(context) {
    const { state, slot, image, handle, proof, pid, blocked } = context
    const status = await waitForStart(handle, proof, clock, pid)
    if (status === 'exited') {
      slot.release()
      return Object.freeze({ status })
    }
    if (status === 'invalid') return Object.freeze({ status })
    if (blocked || status !== 'ready') return hold(context, blocked)
    try {
      const lock = processLock(state.plan.library, pid)
      check(same(candidate(state, slot), image))
      check(inspectStart(handle, proof, pid) === 'ready')
      check(lock.equals(processLock(state.plan.library, pid)))
      slot.select(proof.identity)
    } catch {
      // Never retry activation after a verification failure, even if a
      // later inspection looks good. Wait for a confirmed natural exit.
      return hold(context, true)
    }
    slot.release()
    return Object.freeze({ status: 'selected', image, previous: state.plan.previous })
  }

  async function resume(result) {
    const context = waiting.get(result)
    check(waiting.delete(result))
    return settle(context)
  }

  async function install(plan, confirm) {
    const record = reviews.get(plan)
    check(reviews.delete(plan))
    const { state, input } = record
    check(same(inspect(input), state))
    if (await confirm(plan) !== 'INSTALL') return Object.freeze({ status: 'canceled' })
    check(same(inspect(input), state))
    const slot = reserve(state.where, trust, input, state.head)
    let context
    try {
      context = await stage(state, slot)
    } catch (error) {
      slot.release()
      throw error
    }
    // From this point an app may own the candidate and its library.
    // A rejected launch promise or unusable monitor cannot prove exit.
    // Leave the reservation intact for an independent review.
    let handle, pid
    try {
      handle = await host.launch(context.proof, state.plan.library)
      pid = handle?.pid ?? null
    } catch (cause) {
      throw new Error('Could not confirm launch. Keep both copies and check the application before retrying.',
        { cause })
    }
    return settle({ ...context, handle, pid })
  }

  return Object.freeze({ review, current, install, resume, reviewRecovery, keepCurrent })
}

module.exports = { systemInstaller }
