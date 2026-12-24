'use strict'
const test = require('node:test')
const path = require('node:path')
const fs = require('node:fs')
const { fork } = require('node:child_process')
const { once } = require('node:events')
const assert = require('node:assert/strict')
const { trial } = require('./installer.cjs')
const { systemInstaller } = require('../src/updates/system-install.cjs')

// Use a real process and IPC channel with the normal storage ownership
// rules. Policy and package bytes remain fixtures. No downloaded code runs.
test('UPD-12 observe a child holding the selected library, then one leaving before readiness', async t => {
  const { options, host, base, input, lock, update } = trial(t)
  let child, early, exit
  host.launch = async proof => {
    const env = { TMPDIR: base, TEMP: base, TMP: base, HOME: base, USERPROFILE: base }
    if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot
    child = fork(path.join(__dirname, 'system-child.cjs'), [], {
      cwd: base, env, execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc']
    })
    let report
    child.once('message', value => { report = value })
    exit = once(child, 'exit')
    await once(child, 'spawn')
    child.send({ proof, early })
    return {
      pid: child.pid,
      inspect() {
        const state = child.exitCode !== null || child.signalCode ? 'exited' : report ? 'ready' : 'starting'
        return { pid: child.pid, state, proof: report }
      }
    }
  }
  const service = systemInstaller({ ...options, clock: undefined })
  const run = request => service.install(service.review(request), () => 'INSTALL')
  const first = input()
  try {
    const ready = await run(first)
    assert.equal(ready.status, 'selected')
    assert.equal(fs.readFileSync(lock, 'utf8').split(' ')[0], String(child.pid))
    const replacement = update()
    assert.throws(() => service.review(replacement))
    child.disconnect()
    assert.deepEqual(await exit, [0, null])
    assert.equal(fs.existsSync(lock), false)
    early = true
    const failed = await run(replacement)
    assert.equal(failed.status, 'exited')
    assert.deepEqual(await exit, [0, null])
    assert.equal(fs.existsSync(lock), false)
    assert.deepEqual(service.current(first), { selected: ready.image, previous: undefined, pending: false })
  } finally {
    if (child?.connected) child.disconnect()
    if (exit) await exit
  }
})
