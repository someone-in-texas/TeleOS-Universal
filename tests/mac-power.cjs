'use strict'
const assert = require('node:assert/strict')
const { compare } = require('./mac-readers.cjs')
const { Warnings, hostPower, severity, lowPad } = require('../src/host/power.cjs')
const { sample, full } = require('../src/checks/switch.cjs')

const steps = []
const ups = { type: 'ups' }
const missing = { type: 'unavailable' }
const pack = (current, maximum = 100, charging = false) => ({ type: 'internal', current, maximum, charging })
function step(external, sources, active = true) { steps.push({ external, sources, active }) }

for (const external of [true, false, null]) {
  for (const sources of [[], [ups], [ups, missing], [missing, pack(10)], [pack(null), pack(5)]]) {
    step(external, sources)
  }
  for (const maximum of [null, 0, -1, 1, 8, 100, 200, 65535]) {
    for (const current of [null, -1, 0, 1, 2, 7, 14, 15, 16, 29, 30, 31, 100, 65534, 65535, 65536]) {
      for (const charging of [false, true]) step(external, [ups, pack(current, maximum, charging), pack(99)])
    }
  }
}

// Each display opportunity is after any previous banner has expired.
// Exercise skipped readings on either side of changes to the supply.
for (const source of [[], [missing], [pack(16)], [pack(14, 100, true)]]) {
  step(true, source, false)
  for (const reading of [16, 15, 14, 14, 11, 12, null, 14, 9, 8, 9, 7, 0, 1, 0]) {
    step(false, [pack(reading)], reading !== 11 && reading !== 9)
  }
}
const { readings, pads } = compare('Power', steps)
const warnings = new Warnings()
assert.equal(readings.length, steps.length)
for (const [index, { external, sources, active }] of steps.entries()) {
  const reading = hostPower(external, sources)
  const banner = warnings.update(active, reading, [], index * 5000)
  const actual = { kind: reading.kind, severity: severity(reading) }
  if (reading.percent != null) actual.percent = reading.percent
  if (reading.charging !== undefined) actual.charging = reading.charging
  if (banner) actual.warning = banner.percent
  assert.deepEqual(actual, readings[index], JSON.stringify(steps[index]))
}
const { input } = sample()
assert.equal(pads.length, 256)
for (const [status, expected] of pads.entries()) {
  input.read(full(undefined, undefined, status))
  const power = input.power
  assert.deepEqual(power ? [power.bars, power.status, Number(lowPad(power))] : [], expected, 'status ' + status)
}
console.log(JSON.stringify({ readings: readings.length, warnings: readings.filter(x => x.warning != null).length,
  pads: pads.length }))
