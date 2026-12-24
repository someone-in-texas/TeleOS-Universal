'use strict'
// Synthetic endpoints with the pinned Bluetooth descriptor. No platform
// enumeration, OS identifier or outgoing transport is used by this fixture.
const { Profiles } = require('../input/profiles.cjs')
const { openSwitch } = require('../input/switch.cjs')

const descriptor = Buffer.from(
  '05010905a1010601ff852109217508953081028530093075089530810285310931750896690181028532093275' +
  '0896690181028533093375089669018102853f0509190129101500250175019510810205010939150025077504' +
  '9501814205097504950181010501093009310933093416000027ffff00007510950481020601ff850109017508' +
  '95309102851009107508953091028511091175089530910285120912750895309102c0', 'hex')

function sample(pro = true) {
  const driver = pro ? 'switch-pro' : 'horipad'
  const product = pro ? 'Pro Controller' : 'Lic Pro Controller'
  const device = { vendorID: pro ? 0x057e : 0x0f0d, productID: pro ? 0x2009 : 0x00f6,
    product, transport: 'Bluetooth', usage: 'gamepad' }
  const profile = { id: 'teleos.' + driver, name: pro ? 'Nintendo Switch Pro Controller' : 'Wireless HORIPAD',
    version: '1.0', driver, device, layout: 'switch', matches: [{ vendor: product }],
    manifest: pro ? '02273f6dc72691d866a9637f5f0dbc525f95b5843e381bbb303e12567da96444' :
      '33344323dbaccaa187af2fccaefa1e22ba2228c69bb019f5dcb7c52022e181c9' }
  const profiles = new Profiles([profile])
  return { profiles, profile, device, descriptor: Buffer.from(descriptor), input: openSwitch(profiles, device, descriptor) }
}

function pair(bytes, offset, x, y) {
  bytes.set([x & 255, (x >> 8) | ((y & 15) << 4), y >> 4], offset)
}

function full(left = [2048, 2048], right = [2048, 2048], power = 128) {
  const bytes = Buffer.alloc(49)
  bytes[0] = 0x30
  bytes[2] = power
  pair(bytes, 6, ...left)
  pair(bytes, 9, ...right)
  return bytes
}

function reply(command, ack = 0x80, power = 128) {
  const bytes = Buffer.alloc(49)
  bytes[0] = 0x21
  bytes[2] = power
  bytes[13] = ack
  bytes[14] = command
  return bytes
}

module.exports = { sample, pair, full, reply }
