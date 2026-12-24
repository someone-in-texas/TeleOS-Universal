'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const assert = require('node:assert/strict')
const { installHome } = require('./system-fixture.cjs')
const { systemInstaller } = require('../src/updates/system-install.cjs')

function trial(t) {
  t.after(() => assert.deepEqual(fs.readFileSync(preferences), untouched))
  const fixture = installHome(t)
  const { root, library, trust, initial, make, input } = fixture
  const lock = path.join(library, 'running')
  const preferences = path.join(library, 'state.json')
  const untouched = fs.readFileSync(preferences)
  const all = new Map([[initial.archive, initial]])
  const commands = []
  const state = { available: true, idle: true, now: 0, result: 'ready' }
  const clock = { now: () => state.now, wait(ms) { state.now += ms } }
  const pid = process.pid === 45001 ? 45010 : 45001
  const host = {
    available() { return state.available },
    idle() { return state.idle },
    extract(candidate) {
      const { archive, folder } = candidate
      assert.deepEqual(fs.readdirSync(folder), [])
      commands.push('extract')
      all.get(archive).extract(folder)
      state.afterExtract?.(candidate)
      return true
    },
    verifyNative(image, policy) {
      commands.push('verify ' + image.release.build)
      const response = { ...policy, verified: true, identity: image.release.identity, binary: image.binary }
      return state.native ? state.native(response, image) : response
    },
    launch(proof, selectedLibrary) {
      commands.push('launch')
      assert.equal(selectedLibrary, library)
      assert.equal(fs.existsSync(lock), false)
      state.proof = proof
      state.ownership = pid + ' ' + randomUUID()
      fs.writeFileSync(lock, state.ownership, { flag: 'wx' })
      state.afterLaunch?.(proof)
      state.handle = Object.freeze({
        pid,
        inspect: () => state.inspect ? state.inspect(proof, pid) : { pid, state: state.result, proof: { ...proof } },
        terminate() { assert.fail('No forced quit') }
      })
      return state.handle
    }
  }
  const options = { ...trust, signer: 'Example Publisher', host, clock }
  const service = systemInstaller(options)
  const current = () => service.current({ root, library })
  function update(build = 2, args) {
    const pkg = make(build, args)
    all.set(pkg.archive, pkg)
    return input(pkg, 'update')
  }
  const end = () => {
    assert.equal(fs.readFileSync(lock, 'utf8'), state.ownership)
    fs.unlinkSync(lock)
    state.result = 'exited'
    state.inspect = undefined
  }
  const install = (values = input()) => service.install(service.review(values), () => 'INSTALL')
  async function start() {
    const result = await install()
    assert.equal(result.status, 'selected')
    end()
    state.result = 'ready'
    commands.length = 0
    return result.image
  }
  return { ...fixture, commands, state, lock, host, service, options, current, update, start, install, end }
}

module.exports = { trial }
