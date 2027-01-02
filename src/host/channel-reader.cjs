'use strict'
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads')
const { spawn } = require('node:child_process')

const idle = 0, waiting = 1, failed = -1
const error = () => new Error('Could not read the update channel on this volume')

// File identity is checked on both sides of each synchronous operation by
// channels.cjs. Only the pipe is reused. No marker or path is cached.
function reader(binary, scratch, prefix = []) {
  const state = new Int32Array(new SharedArrayBuffer(7 * Int32Array.BYTES_PER_ELEMENT))
  const worker = new Worker(__filename, {
    workerData: { channelReader: true, binary, scratch, prefix, state }, execArgv: [],
    env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}
  })
  worker.unref()
  let closed = false
  worker.on('error', () => { closed = true })
  function request(folders) {
    if (closed || Atomics.compareExchange(state, 0, idle, waiting) !== idle) throw error()
    worker.postMessage(folders)
    if (Atomics.wait(state, 0, waiting, 2500) === 'timed-out' || Atomics.load(state, 0) !== idle) {
      closed = true
      worker.terminate()
      throw error()
    }
  }
  return {
    read(folders) {
      if (!Array.isArray(folders) || !folders.length || folders.length > 6) throw error()
      for (const folder of folders) {
        if (typeof folder !== 'string' || folder.length < 4 || folder.length > 4000 || folder.includes('\0')) throw error()
      }
      request(folders)
      return String.fromCharCode(...state.slice(1, 1 + folders.length))
    },
    close() {
      if (closed) return
      request(null)
      closed = true
    }
  }
}

// A separate event loop drains the verified helper's anonymous pipes while
// the caller keeps the same deadline and rechecks its open transaction.
function serve({ binary, scratch, prefix, state }) {
  const child = spawn(binary, [...prefix, 'read-stream'], {
    env: process.env, cwd: scratch, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true
  })
  let expected = 0, received = 0, ending = false, broken = false
  function finish(status) {
    Atomics.store(state, 0, status)
    Atomics.notify(state, 0)
  }
  function fail() {
    if (broken) return
    broken = true
    finish(failed)
    parentPort.close()
    if (child.pid && child.exitCode === null) child.kill()
  }
  child.on('error', fail)
  child.stdin.on('error', fail)
  child.stdout.on('error', fail)
  child.once('close', code => {
    if (broken || !ending || code !== 0 || Atomics.load(state, 0) !== waiting) return fail()
    parentPort.close()
    finish(idle)
  })
  child.stdout.on('data', chunk => {
    if (broken || !expected || received + chunk.length > expected || /[^DPR?]/.test(chunk.toString('latin1'))) return fail()
    for (const byte of chunk) state[++received] = byte
    if (received === expected) {
      expected = received = 0
      finish(idle)
    }
  })
  parentPort.on('message', folders => {
    if (broken || expected || ending || Atomics.load(state, 0) !== waiting) return fail()
    if (!folders) {
      ending = true
      child.stdin.end()
      return
    }
    expected = folders.length
    const fields = [Buffer.from([expected])]
    for (const folder of folders) {
      const size = Buffer.alloc(2)
      size.writeUInt16LE(folder.length)
      fields.push(size, Buffer.from(folder, 'utf16le'))
    }
    child.stdin.write(Buffer.concat(fields))
  })
}

if (!isMainThread && workerData?.channelReader === true) serve(workerData)
module.exports = { reader }
