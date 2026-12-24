'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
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

test('HOST-07 every new visible low warns until AC or desktop resets the threshold', () => {
  const queue = new Warnings()
  for (let n = 100; n >= 0; n--) {
    assert.equal(severity(battery(n)), n < 15 ? 'red' : n === 15 ? 'amber' : 'normal')
    const time = (100 - n) * 10000
    assert.equal(queue.update(true, battery(n), empty, time)?.percent, n < 15 ? n : undefined)
    assert.equal(queue.update(true, battery(n), empty, time + 4000), null)
  }
  assert.equal(queue.update(true, missing, empty, 1100000), null)
  assert.equal(queue.update(true, battery(5), empty, 1100001), null)
  let time = 1200000
  for (const reset of [external, { kind: 'desktop' }]) {
    assert.equal(queue.update(true, reset, empty, time++), null)
    assert.equal(queue.update(true, battery(14), empty, time++).percent, 14)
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
  const queue = new Warnings()
  const one = pad(8, 10), two = pad(9, 1)
  const live = [one, null, two, null]
  assert.equal(queue.update(false, battery(14), live, 0), null)
  const shown = queue.update(true, battery(14), live, 500)
  assert.deepEqual(shown, { kind: 'pad', token: 8, index: 0, until: 4500 })
  assert.equal(queue.update(true, battery(12), live, 4499), shown)
  const swapped = [two, null, one, null]
  assert.equal(queue.update(true, battery(11), swapped, 4500).token, 9)
  assert.equal(queue.update(true, battery(11), swapped, 8499).token, 9)
  assert.equal(queue.update(true, battery(10), swapped, 8500).percent, 10)
  assert.equal(queue.update(true, battery(8), swapped, 8501).percent, 10)
  assert.equal(queue.update(true, battery(9), swapped, 12500).percent, 9)
  assert.equal(queue.update(true, external, swapped, 12501), null)
  assert.equal(queue.update(true, missing, [pad(9, -1), null, one, null], 12502), null)
  assert.equal(queue.update(true, missing, swapped, 12503), null)
  assert.equal(queue.update(true, missing, [pad(9, 9, 3), null, one, null], 12504), null)
  assert.equal(queue.update(true, missing, swapped, 12505).token, 9)
})

test('HOST-08 charging, disconnection and backgrounding invalidate pending warnings', () => {
  const queue = new Warnings()
  const one = pad(1, 1), two = pad(2, 6)
  queue.update(true, battery(12), [one, two], 0)
  assert.equal(queue.update(true, external, [one, pad(2, 5, 3)], 4000), null)
  assert.equal(queue.update(true, battery(14), [one, two], 4010).token, 2)
  assert.equal(queue.update(true, battery(13), [one, null], 4100).percent, 13)
  assert.equal(queue.update(false, battery(11), [one, null], 4200), null)
  assert.equal(queue.update(true, battery(12), [one, null], 4300).percent, 12)
})
