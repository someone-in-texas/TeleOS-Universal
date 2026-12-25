'use strict'
const { compare } = require('./mac-readers.cjs')
const { checkResults } = require('./recorded.cjs')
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

function check(live = false) {
  const warnings = new Warnings()
  const readings = steps.map(({ external, sources, active }, index) => {
    const reading = hostPower(external, sources)
    const banner = warnings.update(active, reading, [], index * 5000)
    if (banner) warnings.shown(banner, index * 5000)
    const actual = { kind: reading.kind, severity: severity(reading) }
    if (reading.percent != null) actual.percent = reading.percent
    if (reading.charging !== undefined) actual.charging = reading.charging
    if (banner) actual.warning = banner.percent
    return actual
  })
  const { input } = sample()
  const statuses = Array.from({ length: 256 }, (_, status) => status)
  const pads = statuses.map(status => {
    input.read(full(undefined, undefined, status))
    const power = input.power
    return power ? [power.bars, power.status, Number(lowPad(power))] : []
  })
  checkResults('power', { steps, statuses }, { readings, pads }, live ? compare('Power', steps) : undefined)
  return { readings: readings.length, warnings: readings.filter(x => x.warning != null).length, pads: pads.length }
}

if (require.main === module) console.log(JSON.stringify(check(true)))
module.exports = () => check()
