'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { combinedConsole } = require('../tools/combined-console.cjs')

const target = 'windows-x64'
const ready = 'Console check +0.0s  Home'
const output = row => 'TELEOS_SESSION ' + JSON.stringify(row)
const accept = line => {
  assert.ok(line.startsWith('TELEOS_CONSOLE '))
  const row = JSON.parse(line.slice('TELEOS_CONSOLE '.length))
  return row.shutdown === true && row.saveData === true && row.coreAccess === true
}

function observation(part) {
  const runtime = { arch: 'x64', electron: 'example' }
  const state = { nativePower: 'hidden', softwareOutput: true }
  const result = part === 'play' ? {
    runtime, ...state, virtualControllers: true, liveFlight: true, orbit: true, saveData: true
  } : { shutdown: true, padInstalls: true, channelMarkers: true }
  return { part, target, access: true, ...runtime, ...state, result }
}

test('SETUP-04 stagger startup but overlap the checks within one wall clock limit', async () => {
  const done = Promise.withResolvers()
  const order = []
  let time = 120
  const result = await combinedConsole(target, async (part, deadline, receive) => {
    order.push(part)
    assert.equal(deadline, 90120)
    assert.equal(receive('ordinary progress'), false)
    if (part === 'library') {
      await new Promise(resolve => setImmediate(resolve))
      assert.deepEqual(order, ['library'])
      time += 2300
      assert.equal(receive(ready), false)
    } else done.resolve()
    assert.equal(receive(output(observation(part))), true)
    await done.promise
    order.push('exit')
    return true
  }, accept, () => time)
  assert.deepEqual(order, ['library', 'play', 'exit', 'exit'])
  const row = JSON.parse(result.slice('TELEOS_CONSOLE '.length))
  assert.deepEqual(row.sessions, ['play', 'library'])
  assert.ok(row.virtualControllers && row.shutdown && row.channelMarkers && row.coreAccess)
})

test('SETUP-04 failed, missing or late Home cannot start a second process', async () => {
  for (const mode of ['error', 'missing', 'late']) {
    const order = []
    let time = 0
    await assert.rejects(combinedConsole(target, async (part, _, receive) => {
      order.push(part)
      if (mode === 'error') throw new Error('failed before Home')
      if (mode === 'late') time += 90000
      receive(mode === 'late' ? ready : ready + ' layout')
      receive(output(observation(part)))
      return true
    }, accept, () => time), /Library did not open/)
    assert.deepEqual(order, ['library'])
  }
})

test('SETUP-04 reject absent, repeated, contradictory, malformed and mismatched child results', async () => {
  for (const part of ['play', 'library']) {
    for (const invalid of [() => [], row => [output(row), output(row)],
      row => ['TELEOS_CONSOLE {}', output(row)], () => ['TELEOS_SESSION broken'],
      row => [output(row).replace('{"part"', '{"part":"play","part"')],
      row => [output({ ...row, target: 'windows-arm64' })],
      row => [output({ ...row, part: 'unknown' })], row => [output({ ...row, access: false })],
      row => [output({ ...row, softwareOutput: false })], row => [output({ ...row, arch: 'arm64' })],
      row => [output({ ...row, nativePower: 'off' })], row => [output({ ...row, electron: 'other' })],
      row => [output({ ...row, result: { ...row.result, coreAccess: true } })],
      row => [output({ ...row, result: { ...row.result, [part === 'play' ? 'shutdown' : 'liveFlight']: true } })],
      row => [output({ ...row, result: { ...row.result, [part === 'play' ? 'saveData' : 'padInstalls']: false } })]
    ]) {
      let accepted = false
      await assert.rejects(combinedConsole(target, async (name, _, receive) => {
        receive(ready)
        const row = observation(name)
        for (const line of part === name ? invalid(row) : [output(row)]) receive(line)
        return true
      }, line => { accepted = accept(line); return accepted }))
      assert.equal(accepted, false)
    }
  }
})

test('SETUP-04 drain the other session after an error, reject late or nonzero exits and enforce full validation', async () => {
  for (const reason of ['error', 'status', 'late', 'validation']) {
    const drained = []
    let time = 9
    await assert.rejects(combinedConsole(target, async (part, _, receive) => {
      if (part === 'play' && reason === 'error') throw new Error('failed to launch')
      receive(ready)
      receive(output(observation(part)))
      await new Promise(resolve => setImmediate(resolve))
      drained.push(part)
      if (part === 'library' && reason === 'late') time += 90001
      return !(part === 'play' && reason === 'status')
    }, line => reason !== 'validation' && accept(line), () => time))
    assert.ok(drained.includes('library'))
  }
})

test('SETUP-04 split sessions never overlap and both must exit within their own 90 seconds', async () => {
  for (const invalid of ['', 'missing', 'late', 'nonzero', 'duplicate', 'no-access', 'extra', 'power', 'invalid']) {
    let time = 0, active = false, accepted = false
    const order = []
    const result = combinedConsole(target, async (part, deadline, receive) => {
      assert.equal(active, false)
      active = true
      order.push(part)
      assert.equal(deadline, time + 90000)
      const row = observation(part)
      if (part === 'library') {
        if (invalid !== 'missing') receive(ready)
        if (invalid === 'extra') row.result.schedule = 'split'
        if (invalid === 'no-access') row.access = false
      } else {
        if (invalid === 'power') row.nativePower = 'off'
        if (invalid === 'invalid') row.result.saveData = false
        if (invalid === 'duplicate') receive(output(row))
      }
      receive(output(row))
      await new Promise(resolve => setImmediate(resolve))
      time += invalid === 'late' && part === 'play' ? 90001 : 85000
      active = false
      return !(invalid === 'nonzero' && part === 'library')
    }, line => { accepted = accept(line); return accepted }, () => time, 'split')
    if (invalid) {
      await assert.rejects(result)
      assert.equal(accepted, false)
    } else {
      const row = JSON.parse((await result).slice('TELEOS_CONSOLE '.length))
      assert.equal(row.schedule, 'split')
      assert.equal(row.shutdown && row.saveData && row.virtualControllers && row.channelMarkers, true)
      assert.deepEqual(order, ['library', 'play'])
      assert.ok(accepted)
    }
    assert.equal(active, false)
  }
})

test('Comet Run verifies moving HUD and countdown even if the host missed the first label', async () => {
  const { firstSecondFlown } = require('../src/checks/comet.cjs')
  function observe(frames, timeout) {
    let callback, expire, ended = false
    const clock = t => Math.floor(t / 60) + '∶' + String(t % 60).padStart(2, '0')
    const bar = { style: {} }, timer = {}, page = { dataset: {} }
    const run = require('node:vm').runInNewContext('(' + firstSecondFlown.toString() + ')', {
      document: { body: page, getElementById: id => id === 'timer' ? timer : { firstChild: bar } },
      Circuit: { tour: [{ seconds: 90 }], time: clock },
      setTimeout(fn, ms) { assert.equal(ms, timeout ?? 4500); expire = fn },
      clearTimeout() { ended = true },
      requestAnimationFrame(fn) { callback = fn },
      cancelAnimationFrame() { callback = null }
    })
    let pending
    for (const [elapsed, shown = Math.floor(elapsed), screen = 'flight'] of frames) {
      page.dataset.page = screen
      timer.textContent = clock(90 - shown)
      bar.style.transform = 'scaleX(' + (elapsed / 90).toPrecision(6) + ')'
      if (!pending) pending = run(timeout)
      else if (callback) callback()
    }
    if (!ended) expire()
    assert.equal(callback, null)
    return pending
  }
  assert.equal(await observe([[0], [0.92], [1.02]]), 'advanced')
  assert.equal(await observe([[0.96], [2.1]]), 'advanced')
  assert.equal(await observe([[2.1], [2.1]]), 'stalled')
  assert.equal(await observe([[0], [0.55], [0.999]]), 'stalled')
  assert.equal(await observe([[0.5], [2.1, 1]]), 'clock')
  assert.equal(await observe([[0], [1.2, 1, 'paused']]), 'view')
  assert.equal(await observe([[1.5], [1.1]]), 'view')

  const guest = { platform: 'linux', arch: 'x64', env: {} }
  const budget = require('node:vm').runInNewContext(
    '(' + require('../src/checks/renderer.cjs').driverWait.toString() + ')', { process: guest })
  assert.equal(budget(4500), 4500)
  guest.env.TELEOS_BOOT_GUEST_TEST = '1'
  assert.equal(budget(4500), 4500)
  guest.env.TELEOS_PREVIEW_CHECK = '1'
  assert.equal(budget(4500), 22500)
  assert.equal(await observe([[0], [0.4], [1.5]], budget(4500)), 'advanced')
  assert.equal(await observe([[0], [0.6], [0.6]], budget(4500)), 'stalled')
  assert.equal(await observe([[0], [1.2, 0]], budget(4500)), 'clock')
  assert.equal(await observe([[0], [1.5, 1, 'paused']], budget(4500)), 'view')
  guest.platform = 'darwin'
  assert.equal(budget(4500), 4500)
})
