'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { personalProfile } = require('../src/input/manifest.cjs')
const { Profiles } = require('../src/input/profiles.cjs')

const fixture = name => fs.readFileSync(path.resolve(__dirname, '../vendor/contract/fixtures', name, 'Controller.xml'), 'utf8')
const keys = fixture('Keys')
const pad = fixture('Pad')
const parse = xml => personalProfile(Buffer.from(xml))
const extended = fields => keys.replace('</controller>', fields + '</controller>')

test('PAD-02 apply the same minimum version whitespace rules to controller packages', () => {
  const version = value => parse(extended('<minimumTeleOSVersion>' + value + '</minimumTeleOSVersion>')).minimum
  assert.equal(version(' \t2.1.0&#xA;'), '2.1.0')
  for (const text of ['&#160;2', '2&#xFEFF;', '2.1&#x2003;', '2 .1.0', '']) {
    assert.throws(() => version(text))
  }
})

test('PAD-02 import the original profile bytes and expose only the declared input mapping', () => {
  const profiles = new Profiles()
  const os = profiles.addPersonal(parse(keys))
  const hid = profiles.addPersonal(parse(pad))
  assert.equal(os.name, 'Keys')
  assert.equal(os.switchLayout, true)
  assert.equal(os.bundled, false)
  assert.equal(profiles.standard('Example Keys', 'test'), os)
  assert.equal(hid.gamepadID, 'f00d-1234-Test Pad')
  assert.equal(hid.reader.hasCapture, true)
  const marked = parse(pad.replace('0xf00d', '0XF00D').replace('format="u8"', 'format="u8" invert="true"'))
  assert.equal(marked.report.fields.at(-1).invert, true)
  assert.equal(marked.device.vendorID, 0xf00d)
  assert.equal(parse(keys.padEnd(65536)).name, 'Keys')
  assert.throws(() => parse(keys.padEnd(65537)))
  assert.throws(() => parse(keys.replace('Keys', '🎮'.repeat(64))))
})

test('PAD-02 count graphemes without exceeding device, alias or frame limits', () => {
  const word = 'e\u0301'
  const title = word.repeat(64)
  const vendor = word.repeat(120)
  const value = parse(keys.replace('Keys', title).replace('Example Keys', vendor))
  const profiles = new Profiles()
  const item = profiles.addPersonal(value)
  assert.equal(item.gamepadID, title)
  assert.equal(profiles.standard(vendor.normalize(), ''), item)
  assert.equal(profiles.rules()[0].value, vendor)
  const product = 'a\u0300\u0301'.repeat(96)
  const mapped = name => parse(pad.replace('Example Test Pad', name))
  assert.equal(Buffer.byteLength(product), 480)
  assert.equal(mapped(product).device.product, product)
  for (const invalid of [vendor + 'x', product + 'x', 'a\u202eb', 'a\u200db']) {
    assert.throws(() => mapped(invalid))
    assert.throws(() => parse(keys.replace('Example Keys', invalid)))
  }
  assert.throws(() => parse(keys.replace('Keys', title + 'x')))
  // 64 characters and 240 bytes, but the ten-character HID prefix
  // would push this label beyond the game-facing frame budget.
  assert.throws(() => parse(pad.replace('Test Pad', title + '\u0301'.repeat(24))))
})

test('PAD-04 parse signed controller integers exactly before checking field ranges', () => {
  const xml = pad.replace('0xf00d', '0X+F00D').replace('0x1234', '0x-0')
    .replace('format="u8"', 'format="s8" min="0x-80" center="-0" max="0x+7f"')
  const value = parse(xml)
  assert.equal(value.device.vendorID, 0xf00d)
  assert.equal(value.device.productID, 0)
  assert.deepEqual(value.report.fields.at(-1), {
    kind: 'axis', name: 'leftX', byte: 3, format: 's8', min: -128, center: 0, max: 127
  })
  for (const bad of ['+0xff', '0x+', '0x--1', '0x-1', '0x+10000', '0x+2.1', '0x0x1', '0x2z', '3px', '1e1']) {
    assert.throws(() => parse(pad.replace('0x1234', bad)))
  }
  assert.throws(() => parse(xml.replace('0x-80', '0x-81')))
})

test('PAD-02 reject unknown or reserved control, report and source declarations', () => {
  for (const input of [
    keys.replace('schema="1"', 'schema="2"'), keys.replace('example.keys', 'teleos.keys'),
    keys.replace('gamecontroller', 'switch-pro'), keys.replace('Keys', '../Keys'),
    keys.replace('version=', 'driverName="test" version='), keys.replace('east="south"', ''),
    keys.replace('south="east"', 'south="capture"'), keys.replace('-leftY', '-rightX'),
    keys.replace('match vendor', 'match category="test" vendor'), keys.replace('Example Keys', ''),
    keys.replace('version="1.1"', 'version="v1.1" updatePolicy="release"'),
    keys.replace('version=', 'updatePolicy="malformed" version='),
    extended('<axes/>'), extended('<match vendor="Example Keys"/>'), extended('<device/>'),
    extended('<updatePolicy>commit</updatePolicy>'), extended('<repository>https://example.invalid/</repository>'),
    extended('<minimumTeleOSVersion>v2</minimumTeleOSVersion>'), extended('<vendor/>'),
    extended('<minimumTeleOSVersion>1</minimumTeleOSVersion>'.repeat(2)),
    pad.replace('usage="gamepad"', 'usage="mouse"'), pad.replace('transport="USB"', 'transport="Wired"'),
    pad.replace('0xf00d', '0'), pad.replace('0x1234', '0x10000'), pad.replace('id="1"', 'id="256"'),
    pad.replace('byte="1"', 'byte="0"'), pad.replace('byte="3"', 'byte="2"'),
    pad.replace('format="u8"', 'format="u8" invert="1"'), pad.replace('hat ', 'hat name="up" '),
    pad.replace('</report>', '<output byte="2"/></report>'), pad.replace('</controller>', '<axes/></controller>')
  ]) assert.throws(() => parse(input))
})

test('SHOP-03 local controller listings validate metadata without fetching references', () => {
  const xml = extended('<minimumTeleOSVersion>2.0+build</minimumTeleOSVersion>' +
    '<repository>https://github.com/example/pad.git</repository>' +
    '<shopListing><icon src="Images/cover.jpg"/><developer>Studio</developer><description>For one</description>' +
    '<minimumAge>12</minimumAge><detail name="Motion">No</detail><requirement>USB</requirement>' +
    '<screenshot src="sample.webp" caption="Keys"/></shopListing>')
  const item = parse(xml)
  assert.equal(item.minimum, '2.0+build')
  assert.equal(item.repository, 'https://github.com/example/pad')
  assert.deepEqual(item.listing, { developer: 'Studio', description: 'For one', minimumAge: 12,
    requirements: ['USB'], details: [{ name: 'Motion', value: 'No' }], icon: 'Images/cover.jpg',
    screenshots: [{ src: 'sample.webp', caption: 'Keys' }] })
  for (const ref of ['/a.png', 'C:/a.jpg', 'a/b.exe', 'x%20.jpg', 'x/.a.png', '../a.png', 'x//a.jpg',
    'https://example.org/test.png', '~/a.png', 'x.png?c', 'x\u202e.png', 'x'.repeat(256) + '.jpg']) {
    assert.throws(() => parse(xml.replace('sample.webp', ref)))
  }
  for (const child of ['<screenshot src="Sample.webp" caption="Example"/>', '<minimumAge>1</minimumAge>',
    '<requirement>USB</requirement>'.repeat(8), '<unexpected/>', '<!--x-->', '<icon src="other.png"/>']) {
    assert.throws(() => parse(xml.replace('</shopListing>', child + '</shopListing>')))
  }
  assert.throws(() => parse(xml.replace('12</minimumAge>', '01</minimumAge>')))
  assert.throws(() => parse(extended('<shopListing/>')))
})
