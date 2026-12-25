'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { setImmediate: turn } = require('node:timers/promises')
const { PowerReadings, Warnings, severity, indicator, lowPad, hostPower } = require('../src/host/power.cjs')

const battery = percent => ({ kind: 'battery', percent })
const external = { kind: 'external', percent: 11, charging: false }
const missing = { kind: 'unknown' }
const empty = [null, null, null, null]
const pad = (token, percent, status = 1) => ({ token, power: { status, percent } })

test('HOME-03 unknown supplies, external power and charging stay distinct with or without a level', () => {
  for (const percent of [-1, 101, null, 0.5, undefined, '75']) {
    assert.equal(indicator(battery(percent)), null)
    assert.equal(indicator({ ...external, percent }).percent, null)
  }
  assert.equal(indicator(missing), null)
  const plug = { source: 'external', severity: 'normal', percent: null, fill: null }
  assert.deepEqual(indicator({ kind: 'desktop', percent: 100 }), plug)
  assert.deepEqual(indicator(external), { ...plug, percent: 11 })
  assert.deepEqual(indicator({ ...external, percent: null, charging: true }), { ...plug, source: 'charging' })
  assert.deepEqual(indicator({ ...external, percent: 0, charging: true }), { ...plug, source: 'charging', percent: 0 })
  for (let percent = 0; percent <= 100; percent++) {
    const fill = Math.floor((percent + 12) / 25) * 25
    assert.deepEqual(indicator(battery(percent)), { source: 'battery', percent, severity: severity(battery(percent)), fill })
  }
})

test('HOST-07 the active supply, first internal pack, UPS and failed inventory remain distinct', () => {
  const ups = { type: 'ups' }
  const unavailable = { type: 'unavailable' }
  const idle = { type: 'internal', current: 700, maximum: 5000, charging: false }
  const charging = { ...idle, charging: true }
  assert.deepEqual(hostPower(true, []), { kind: 'desktop' })
  assert.deepEqual(hostPower(true, [ups]), { kind: 'desktop' })
  assert.deepEqual(hostPower(false, [ups]), missing)
  assert.deepEqual(hostPower(true, [ups, unavailable]), { kind: 'external', percent: null, charging: false })
  assert.deepEqual(hostPower(false, [unavailable]), missing)
  assert.deepEqual(hostPower(false, [unavailable, ups, idle, charging]), battery(14))
  assert.deepEqual(hostPower(true, [idle]), { kind: 'external', percent: 14, charging: false })
  assert.deepEqual(hostPower(true, [charging]), { kind: 'external', percent: 14, charging: true })
  assert.deepEqual(hostPower(false, [charging, idle]), missing)
  assert.deepEqual(hostPower(null, [idle]), missing)
  for (const [current, maximum] of [[null, 100], [10, null], [0, 0], [0, -1], [-1, 100], [101, 100], [0.5, 1]]) {
    const invalid = { ...idle, current, maximum }
    assert.deepEqual(hostPower(false, [invalid, idle]), missing)
    assert.deepEqual(hostPower(true, [invalid, idle]), { kind: 'external', percent: null, charging: false })
  }
  for (const [current, percent] of [[0, 0], [144, 14], [145, 15], [155, 16], [999, 100], [1000, 100]]) {
    assert.deepEqual(hostPower(false, [{ ...idle, current, maximum: 1000 }]), battery(percent))
  }
  assert.equal(severity(battery(-1)), 'normal')
})

test('HOST-07 hide unknowable values and distinguish charging, external and discharging', () => {
  const readings = new PowerReadings()
  assert.deepEqual(readings.sample({ charging: false, level: .14 }, undefined), missing)
  assert.deepEqual(readings.sample(null, true), missing)
  assert.deepEqual(readings.sample(null, false), { kind: 'external', percent: null, charging: false })
  assert.deepEqual(readings.sample({ charging: true, level: 1 }, false), { kind: 'desktop' })
  assert.deepEqual(readings.sample({ charging: false, level: .11 }, false), external)
  assert.deepEqual(readings.sample({ charging: true, level: .11 }, false), { ...external, charging: true })
  assert.deepEqual(readings.sample({ charging: true, level: 1 }, false),
    { kind: 'external', percent: 100, charging: false })
  assert.deepEqual(readings.sample({ charging: false, level: .144 }, true), battery(14))
  assert.deepEqual(readings.sample({ charging: false, level: .145 }, true), battery(15))
  for (const level of [-1, 2, NaN, null]) assert.deepEqual(readings.sample({ charging: false, level }, true), missing)
  assert.deepEqual(readings.sample({ charging: true, level: .5 }, true), missing)
  assert.equal(severity(external), 'normal')
})

test('HOST-07 count four seconds from display and ignore a canceled first appearance', () => {
  const queue = new Warnings()
  const first = queue.update(true, battery(14), empty, 0)
  assert.equal(queue.update(false, battery(14), empty, 25), null)
  const retry = queue.update(true, battery(14), empty, 100)
  assert.equal(retry?.percent, 14)
  assert.notEqual(first, retry)
  assert.equal(queue.shown(first, 120), false)
  assert.equal(queue.update(true, battery(14), empty, 300), retry)
  assert.ok(queue.shown(retry, 500))
  assert.equal(queue.shown(retry, 1000), false)
  assert.equal(queue.update(true, battery(13), empty, 4499), retry)
  const next = queue.update(true, battery(13), empty, 4500)
  assert.equal(next?.percent, 13)
  assert.equal(queue.update(false, battery(13), empty, 4501), null)
  assert.equal(queue.update(true, battery(14), empty, 5000), null)
  assert.equal(queue.update(true, battery(13), empty, 5001)?.percent, 13)
})

test('HOST-08 recheck the seat and the charge if a warning changes before it appears', () => {
  const queue = new Warnings()
  const low = pad(8, 9)
  const host = queue.update(true, battery(14), empty, 0)
  const first = queue.update(true, battery(14), [low], 1)
  assert.equal(first?.index, 0)
  assert.equal(queue.shown(host, 10), false)
  const swapped = [null, low]
  const second = queue.update(true, battery(14), swapped, 20)
  assert.equal(second?.index, 1)
  assert.equal(queue.shown(first, 30), false)
  assert.equal(queue.update(true, external, [null, pad(8, 9, 3)], 40), null)
  assert.equal(queue.shown(second, 50), false)
  const third = queue.update(true, battery(14), swapped, 60)
  assert.equal(third?.index, 1)
  assert.ok(queue.shown(third, 70))
  assert.equal(queue.update(false, battery(14), swapped, 100), null)
  assert.equal(queue.update(true, battery(14), swapped, 200)?.percent, 14)
})

function testPower(players, messages = []) {
  const { EventEmitter } = require('node:events')
  const { Power } = require('../src/console/power.cjs')
  const window = Object.assign(new EventEmitter(), {
    contentView: new EventEmitter(), isDestroyed: () => false,
    getContentBounds: () => ({ x: 0, y: 0, width: 1440, height: 810 })
  })
  const power = new Power({
    window, active: true, controllers: { hub: { players } }, menu: { phase: 'home' },
    toast: text => messages.push(text), present() { power.update() }
  })
  return power
}

test('HOST-07 and HOST-08 return to an interrupted popup without displaying a stale warning', async t => {
  for (const source of ['host', 'pad']) {
    const power = testPower(source === 'pad' ? [pad(8, 9)] : [])
    const { desktop } = power
    t.after(() => power.close())
    const ready = Promise.withResolvers()
    const shown = []
    const popup = power.notice
    popup.inline = false
    popup.ready = ready.promise
    popup.surface = {
      webContents: {
        isDestroyed: () => false, getURL: () => 'teleos-lab://home/notice.html',
        send(name, info) { if (info) shown.push(info.text) }
      },
      setBounds() {}, hide() {}, showInactive() {}, destroy() {}, isDestroyed: () => false
    }
    if (source === 'host') power.host = battery(14)
    power.update()
    assert.equal(power.warnings.current?.kind, source)
    desktop.active = false
    power.update()
    desktop.active = true
    power.update()
    ready.resolve()
    await turn()
    assert.equal(shown.length, 1, source)
    assert.ok(popup.visible && Number.isFinite(power.warnings.current.until))
    desktop.active = false
    power.update()
    desktop.active = true
    power.update()
    await turn()
    assert.equal(shown.length, 1, source)
    assert.equal(popup.visible, false)
  }
})

test('HOST-07 a failed popup falls back once, but a closed warning stays silent', async t => {
  for (const close of [true, false]) {
    const messages = []
    const power = testPower([], messages)
    const response = Promise.withResolvers()
    power.notice.show = () => response.promise
    power.host = battery(9)
    power.update()
    if (close) power.close()
    else t.after(() => power.close())
    response.reject(new Error('Window unavailable'))
    await turn()
    power.update()
    await turn()
    assert.deepEqual(messages, close ? [] : ['Battery low · 9%  ·  Connect your computer to power.'])
  }
})

// These sequences use an immediate display, like the reference host.
function immediateDisplay() {
  const queue = new Warnings()
  return (active, host, players, now) => {
    const warning = queue.update(active, host, players, now)
    if (warning) queue.shown(warning, now)
    return warning
  }
}

test('HOST-07 every new visible low warns until AC or desktop resets the threshold', () => {
  const display = immediateDisplay()
  for (let n = 100; n >= 0; n--) {
    assert.equal(severity(battery(n)), n < 15 ? 'red' : n === 15 ? 'amber' : 'normal')
    const time = (100 - n) * 10000
    assert.equal(display(true, battery(n), empty, time)?.percent, n < 15 ? n : undefined)
    assert.equal(display(true, battery(n), empty, time + 4000), null)
  }
  assert.equal(display(true, missing, empty, 1100000), null)
  assert.equal(display(true, battery(5), empty, 1100001), null)
  let time = 1200000
  for (const reset of [external, { kind: 'desktop' }]) {
    assert.equal(display(true, reset, empty, time++), null)
    assert.equal(display(true, battery(14), empty, time++).percent, 14)
  }
})

test('HOST-08 charge bands, absent levels and just-above thresholds stay distinct', () => {
  for (let bars = 0; bars < 5; bars++) {
    assert.equal(lowPad({ status: 1, bars }), bars < 2)
    assert.equal(lowPad({ status: 3, bars }), false)
  }
  for (const percent of [-1, 0, 1, 9, 10, 11, 65, 100]) {
    assert.equal(lowPad({ status: 1, percent }), percent >= 0 && percent <= 10)
    assert.equal(lowPad({ status: 0, percent }), false)
    assert.equal(lowPad({ status: 3, percent }), false)
  }
})

test('HOST-08 controller priority, seat swaps and rechecked lower readings during a four-second hint', () => {
  const display = immediateDisplay()
  const one = pad(8, 10), two = pad(9, 1)
  const live = [one, null, two, null]
  assert.equal(display(false, battery(14), live, 0), null)
  const shown = display(true, battery(14), live, 500)
  assert.deepEqual(shown, { kind: 'pad', token: 8, index: 0, until: 4500 })
  assert.equal(display(true, battery(12), live, 4499), shown)
  const swapped = [two, null, one, null]
  assert.equal(display(true, battery(11), swapped, 4500).token, 9)
  assert.equal(display(true, battery(11), swapped, 8499).token, 9)
  assert.equal(display(true, battery(10), swapped, 8500).percent, 10)
  assert.equal(display(true, battery(8), swapped, 8501).percent, 10)
  assert.equal(display(true, battery(9), swapped, 12500).percent, 9)
  assert.equal(display(true, external, swapped, 12501), null)
  assert.equal(display(true, missing, [pad(9, -1), null, one, null], 12502), null)
  assert.equal(display(true, missing, swapped, 12503), null)
  assert.equal(display(true, missing, [pad(9, 9, 3), null, one, null], 12504), null)
  assert.equal(display(true, missing, swapped, 12505).token, 9)
})

test('HOST-08 charging, disconnection and backgrounding invalidate pending warnings', () => {
  const display = immediateDisplay()
  const one = pad(1, 1), two = pad(2, 6)
  display(true, battery(12), [one, two], 0)
  assert.equal(display(true, external, [one, pad(2, 5, 3)], 4000), null)
  assert.equal(display(true, battery(14), [one, two], 4010).token, 2)
  assert.equal(display(true, battery(13), [one, null], 4100).percent, 13)
  assert.equal(display(false, battery(11), [one, null], 4200), null)
  assert.equal(display(true, battery(12), [one, null], 4300).percent, 12)
})
