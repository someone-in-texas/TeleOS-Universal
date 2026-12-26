'use strict'
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads')
const { PhotoStore } = require('./store.cjs')

if (!isMainThread) {
  const store = new PhotoStore(workerData.directory)
  parentPort.on('message', ({ sequence, kind, data }) => {
    try {
      let result
      if (kind === 'index') result = store.index()
      else if (kind === 'usage') result = require('../saves/inventory.cjs').scan(store)
      else if (kind === 'capture') {
        const bytes = source => Buffer.from(source.buffer, source.byteOffset, source.byteLength)
        result = store.capture(bytes(data.bytes), data.origin, data.version, data.at, data.offset,
          data.header && bytes(data.header))
      }
      else if (kind === 'copy') result = store.copy(data.id, data.effect)
      else if (kind === 'preview') result = store.preview(data.id, data.effect, data.limit)
      else throw new Error('Unknown photo request')
      parentPort.postMessage({ sequence, result })
    } catch {
      parentPort.postMessage({ sequence, failed: true })
    }
  })
}

class Photos {
  constructor(storage) {
    this.storage = storage
    this.serial = 0
    this.pending = new Map()
    this.writes = new Set()
  }

  open() {
    const directory = this.storage.photoFolder()
    if (this.worker) return
    const worker = new Worker(__filename, { workerData: { directory } })
    this.worker = worker
    worker.on('message', ({ sequence, result, failed }) => {
      const entry = this.pending.get(sequence)
      if (!entry) return
      this.pending.delete(sequence)
      if (failed) entry.reject(new Error('Photo unavailable'))
      else entry.resolve(entry.preview ? Buffer.from(result) : result)
    })
    const stop = () => {
      if (this.worker !== worker) return
      this.worker = null
      for (const item of this.pending.values()) item.reject(new Error('Photo worker stopped'))
      this.pending.clear()
    }
    worker.once('exit', stop)
    worker.once('error', stop)
  }

  async request(kind, data = {}) {
    if (this.closing || this.pending.size >= 16) throw new Error('Gallery is busy')
    this.open()
    const sequence = ++this.serial
    const promise = new Promise((resolve, reject) => {
      this.pending.set(sequence, { resolve, reject, preview: kind === 'preview' })
      try {
        this.worker.postMessage({ sequence, kind, data })
      } catch (error) {
        this.pending.delete(sequence)
        reject(error)
      }
    })
    const writing = kind === 'capture' || kind === 'copy'
    if (writing) this.writes.add(promise)
    try { return await promise } finally { this.writes.delete(promise) }
  }

  async close() {
    this.closing = true
    await Promise.allSettled(this.writes)
    if (this.worker) await this.worker.terminate()
  }
}

module.exports = { Photos }
