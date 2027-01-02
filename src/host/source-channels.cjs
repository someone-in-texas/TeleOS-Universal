'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { directory, local, readDirect, separateProject } = require('../packages/files.cjs')
const { host, matchesCPU } = require('../../tools/targets.cjs')
const { channelService } = require('./channels.cjs')

const hash = value => createHash('sha256').update(value).digest('hex')
const descriptor = 'channel-reader.json'

function check(ok) {
  if (!ok) throw new Error('Could not verify the local update source reader')
}

// The checkout launcher has already used this interpreter to build the app.
// Bind its resolved file and the fixed local script to this one session.
// Never resolve Python from the host process's PATH or the game library.
function inspect(root, interpreter, source, target) {
  check(target.support === 'primary' && typeof interpreter === 'string' && !/[\p{C}]/u.test(interpreter))
  separateProject(interpreter, root)
  const name = path.basename(interpreter)
  check(target.platform === 'win32' ? /^python(?:3(?:\.\d+)?)?\.exe$/i.test(name) : /^python3(?:\.\d+)?$/.test(name))
  const current = () => {
    const file = local(interpreter)
    check(file.isFile() && file.nlink === 1n)
    if (process.platform !== 'win32') {
      check((file.uid === 0n || file.uid === BigInt(process.getuid())) && !(file.mode & 0o022n))
      fs.accessSync(interpreter, fs.constants.X_OK)
    }
    return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join('/')
  }
  const stamp = current()
  const executable = readDirect(interpreter, 64 * 1024 * 1024)
  check(matchesCPU(executable, target) && current() === stamp)
  const script = readDirect(path.join(root, 'native', 'read_channels.py'), 16384)
  check(hash(script) === source)
  const record = { format: 1, target: target.id, interpreter, source, binary: hash(executable) }
  const resolve = () => {
    check(current() === stamp)
    return interpreter
  }
  return { record, resolve, script: script.toString('utf8') }
}

function prepareReader(root, scratch, plan, target = host()) {
  const { interpreter, source } = plan
  check(isDeepStrictEqual(plan, { target: target.id, interpreter, source }))
  const { record } = inspect(root, interpreter, source, target)
  const encoded = JSON.stringify(record)
  directory(scratch)
  fs.writeFileSync(path.join(scratch, descriptor), encoded, { flag: 'wx', mode: 0o600 })
  return hash(encoded)
}

function sourceReader(root, scratch, id) {
  const bytes = readDirect(path.join(scratch, descriptor), 8192)
  check(hash(bytes) === id)
  const { interpreter, source } = JSON.parse(bytes)
  const { record, resolve, script } = inspect(root, interpreter, source, host())
  check(bytes.equals(Buffer.from(JSON.stringify(record))))
  return channelService(resolve, scratch, { desktop: true, readScript: script })
}

module.exports = { prepareReader, sourceReader }
