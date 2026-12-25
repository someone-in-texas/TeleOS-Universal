'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { personalProfile } = require('../src/input/manifest.cjs')
const { lines } = require('../tools/controller-list.cjs')
const { version } = require('../reference/sdl.json')

const header = 'controllers 1 virtual ' + version
const hex = text => Buffer.from(text).toString('hex')
const result = (body, end = 'end 1 0') => Buffer.from([header, ...body, end, ''].join('\n'))
const display = bytes => lines(bytes, 'virtual', version)
const fixture = folder => fs.readFileSync(path.join(__dirname, '..', 'vendor', 'contract',
  'fixtures', folder, 'Controller.xml'), 'utf8')

test('controller identity snippets work in both schema 1 profile kinds', () => {
  const vendor = 'Left "Stick" & <右> 🎮', category = 'Twin / Set', product = 'Keys &amp; "Levers"'
  const output = display(result([
    'pad ' + hex(vendor) + ' ' + hex(category),
    'hid f00d 0007 usb 4 ' + hex(product)
  ]))
  assert.equal(output.length, 5)
  assert.equal(output[0], 'SDL gamepads (1)')
  assert.equal(output[1], '<match vendor="Left &quot;Stick&quot; &amp; &lt;右&gt; 🎮"/>')
  assert.equal(output[3], 'HID gamepads and joysticks (1)')
  const pad = personalProfile(Buffer.from(fixture('Keys').replace(/<match [^>]*>/, output.slice(1, 3).join('\n'))))
  assert.deepEqual(pad.matches, [{ vendor }, { category }])
  const hid = personalProfile(Buffer.from(fixture('Pad').replace(/<device [^>]*>/, output[4])))
  assert.deepEqual(hid.device, { vendorID: 0xf00d, productID: 7, product, usage: 'joystick', transport: 'USB' })
})

test('no inferred HID fragments for ambiguous transports or missing identities', () => {
  const name = hex('Demo')
  const output = display(result([
    'pad - ' + name, 'pad - -', 'hid f00d 0007 bluetooth 5 ' + name, 'hid f00d 0007 unknown 4 ' + name,
    'hid 0000 0007 usb 5 ' + name, 'hid f00d 0000 usb 5 ' + name, 'hid f00d 0007 usb 5 -'
  ], 'end 1 1'))
  assert.equal(output[0], 'SDL gamepads (2)')
  assert.equal(output[1], '<match category="Demo"/>')
  assert.equal(output[2], 'Incomplete controller identity')
  assert.equal(output[3], 'HID gamepads and joysticks (5)')
  assert.match(output[4], /Demo · f00d:0007 · gamepad · Confirm Bluetooth or Bluetooth Low Energy/)
  assert.deepEqual(output.slice(5, 9), Array(4).fill('Incomplete device identity'))
  assert.equal(output.at(-1), 'Showing up to 32 entries per list.')
  assert.deepEqual(display(result([], 'end 0 0')), ['SDL gamepads (0)', 'HID gamepads and joysticks (0)',
    'HID listing unavailable.'])
})

test('unfit, private-looking and control labels stay out of the terminal and profile XML', () => {
  for (const text of ['\x1b[0m', '\r\n', '\u202e', '\u2028', '\uffff', ' End', 'Start ', 'x'.repeat(121),
    'Pad 00:11:22:33:44:55', 'aa-bb-cc-dd-EE-FF', '/dev/hidraw1', 'Slot /private/example',
    'Device C:\\Users\\Example', '\\\\?\\hid#vid', '~/test']) {
    assert.deepEqual(display(result(['pad ' + hex(text) + ' -', 'hid f00d 0007 usb 5 ' + hex(text)])),
      ['SDL gamepads (1)', 'Incomplete controller identity', 'HID gamepads and joysticks (1)',
        'Incomplete device identity'])
  }
  assert.match(display(result(['pad - ' + hex('🎮'.repeat(120))]))[1], /^<match category=/)
})

test('reject mismatched, malformed, truncated and excessive native responses as a whole', () => {
  const pad = 'pad 4142 -', hid = 'hid 057e 0101 usb 5 4142'
  const full = [...Array(32).fill(pad), ...Array(32).fill(hid)]
  assert.equal(display(result(full)).length, 66)
  assert.throws(() => lines(result([]), 'devices', version))
  assert.throws(() => lines(result([]), 'virtual', version + '.1'))
  for (const row of ['pad 414 -', 'pad 4142', 'pad c080 -', 'pad aa -', 'pad 41 42 43',
    'pad ' + '41'.repeat(481) + ' -', 'pad 41  42', 'pad - -\r', 'pad - -\u0080',
    'hid f00d 007 usb 4 -', 'hid #### 0007 usb 4 -', 'hid f00d 0007 usb 6 -', 'hid f00d 0007 le 5 -',
    'hid f00d 0007 usb 5 - serial', 'path 4142', 'end 1 0', '']) assert.throws(() => display(result([pad, row])))
  for (const bytes of [Buffer.alloc(0), Buffer.alloc(131073), result([]).subarray(0, -1), result([hid, pad]),
    result([hid], 'end 0 1'), result([], 'end 1 2'), result(Array(33).fill(pad)), result(Array(33).fill(hid)),
    result([...full, hid]), Buffer.concat([result([]), result([])])]) assert.throws(() => display(bytes))
})

test('listing CLI needs an explicit local devices digest and never echoes user arguments', () => {
  const cli = path.join(__dirname, '..', 'tools', 'controller-list.cjs')
  const flag = '--list-controllers', missing = '0'.repeat(64)
  for (const args of [[], [flag], [missing], [flag, 'private-path'], [flag, missing, 'extra'], [flag, missing]]) {
    const child = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 10000, windowsHide: true })
    assert.equal(child.status, args[1] === missing && args.length === 2 ? 1 : 64)
    assert.equal(child.stdout, '')
    assert.doesNotMatch(child.stderr, /private-path|extra|0{64}/)
  }
})
