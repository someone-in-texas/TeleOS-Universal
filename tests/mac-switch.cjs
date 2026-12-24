'use strict'
const assert = require('node:assert/strict')
const { compare } = require('./mac-readers.cjs')
const { sample, pair, full, reply } = require('../src/checks/switch.cjs')
const { blocks } = require('../src/input/switch.cjs')
const { SwitchPackets, levels } = require('../src/input/switch-output.cjs')
const { menuEffect } = require('../src/input/motor.cjs')

// Exercise simple reports, all four axes, every button bit, and all
// corners of the hat. No platform service or controller is opened.
const reports = []
for (let n = 0; n < 256; n++) {
  const simple = Buffer.alloc(12)
  simple.set([0x3f, n, 255 - n, n])
  for (let i = 0; i < 4; i++) simple.writeUInt16LE(((n * 257) + i * 10923) & 65535, 4 + 2 * i)
  reports.push([...simple])
}
function positions() {
  for (let n = 0; n < 256; n++) {
    const left = [n * 16, 4095 - n * 16]
    const bytes = full(left, [left[1], left[0]], n)
    bytes.set([n, (n * 11) & 255, 255 - n], 3)
    reports.push([...bytes])
  }
}
function calibration(source, marked, center) {
  const bytes = reply(0x10, 0x90)
  bytes.set(blocks[source], 15)
  if (source === 'user') {
    bytes.set(marked ? [0xb2, 0xa1] : [0, 0], 20)
    bytes.set([0xb2, 0xa1], 31)
  }
  const left = source === 'factory' ? 20 : 22
  const right = source === 'factory' ? 29 : 33
  pair(bytes, left, 1200, 1550)
  pair(bytes, left + 3, center, 2022)
  pair(bytes, left + 6, 900, 1650)
  pair(bytes, right, 1900, center)
  pair(bytes, right + 3, 1250, 999)
  pair(bytes, right + 6, 1700, 1850)
  reports.push([...bytes])
  positions()
}
positions()
calibration('factory', false, 1023)
calibration('factory', false, 2077)
calibration('user', false, 2000)
calibration('user', true, 2011)
calibration('factory', false, 2050)
reports.push([], [0x21], [...Buffer.alloc(49)], [...full().subarray(0, 48)])

// Include every advertised step, sweeps in both directions and cues.
// Every accepted report advances a four-bit counter.
const effects = []
function effect(strongMagnitude, weakMagnitude) {
  effects.push({ duration: 260, startDelay: 30, strongMagnitude, weakMagnitude })
}
for (const [n, level] of levels.entries()) effect(level, levels[levels.length - n - 1])
for (let n = 0; n <= 1000; n++) effect(n / 1000, 1 - n / 1000)
for (const cue of ['tick', 'cover', 'select', 'back']) effects.push(menuEffect(cue, true))

const result = compare('Switch', { reports, effects })
const word = new DataView(new ArrayBuffer(4))
function bits(value) {
  assert.ok(Number.isFinite(value))
  word.setFloat32(0, value === 0 ? 0 : value)
  return word.getUint32(0)
}
for (const [index, pro] of [false, true].entries()) {
  const { input, profile } = sample(pro)
  const { received, sent } = result[index]
  assert.equal(received.length, reports.length)
  for (const [i, report] of reports.entries()) {
    const frame = input.read(Buffer.from(report))?.frame
    const value = frame ? [...frame.axes.map(bits), ...frame.buttons, Number(frame.home), Number(frame.capture)] : null
    assert.deepEqual(value, received[i], profile.id + ' incoming ' + i)
  }
  const out = new SwitchPackets(input)
  const packets = [0, 1, 2, 3, 4, 5].map(n => out.lights(n))
  packets.push(out.status(), out.calibration('factory'), out.calibration('user'), out.enable())
  for (const item of effects) packets.push(out.rumble(item))
  packets.push(out.rumble(null), out.sleep())
  assert.equal(packets.length, sent.length)
  for (const [i, bytes] of packets.entries()) {
    assert.deepEqual(bytes ? [...bytes] : null, sent[i], profile.id + ' outgoing ' + i)
  }
  console.log(JSON.stringify({ driver: profile.driver, reports: reports.length, effects: effects.length,
    commands: sent.length, accepted: sent.filter(Boolean).length }))
}
