'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { checkResults } = require('./recorded.cjs')

test('PAD-07 and PAD-16 reproduce the recorded gate, seat and visibility decisions', () => {
  assert.deepEqual(require('./mac-input.cjs')(), { traces: 3010, moves: 300, masks: 64 })
})

test('HOME-07 reproduce desktop and first-player priority across play and seat changes', () => {
  assert.deepEqual(require('./mac-priority.cjs')(), { decisions: 2800, accepted: 2128 })
})

test('HOME-02 and MENU-04 restore the shortcut or cover across two Home moves', () => {
  assert.deepEqual(require('./mac-focus.cjs')(), { starts: 56, paths: 6776, requests: 228 })
})

test('MENU-04 reproduce typed character actions on Home and in five panels', () => {
  assert.deepEqual(require('./mac-menu-keys.cjs')(), { characters: 104, comparisons: 624 })
})

test('HOME-06 reproduce the recorded Home, Gallery and Discover wheel decisions', () => {
  assert.deepEqual(require('./mac-wheel.cjs')(), { events: 968, comparisons: 2904 })
})

test('UPD-05, UPD-06 and UPD-07 reproduce the recorded URL, trailer, version and tag results', () => {
  assert.deepEqual(require('./mac-identity.cjs')(), {
    urls: 1028, branches: 156, messages: 120, versions: 137, pairs: 14400, tags: 2466
  })
})

test('UPD-06 and UPD-09 reproduce the recorded release fields and decisions without a package download', () => {
  assert.deepEqual(require('./mac-releases.cjs')(), { accepted: 560, rejected: 3274, bundled: 0 })
})

test('CART-02 and CART-03 reproduce the recorded acceptance and fields for each manifest', () => {
  assert.deepEqual(require('./mac-cartridges.cjs')(), { accepted: 83, rejected: 84 })
})

test('CART-04 and CART-05 reproduce the recorded asset bodies, headers and denials', async () => {
  assert.deepEqual(await require('./mac-assets.cjs')(), {
    checks: 152, counts: { 200: 69, 206: 18, 403: 5, 404: 2, 416: 58 }
  })
})

test('MENU-05 and MENU-06 reproduce Mac shortcut ownership, display and conflict decisions', () => {
  assert.deepEqual(require('./mac-shortcuts.cjs')(), { defaults: 6, assignments: 10944 })
})

test('HOST-07 and HOST-08 reproduce power selection and low battery warnings without a device', () => {
  assert.deepEqual(require('./mac-power.cjs')(), { readings: 847, warnings: 22, pads: 256 })
})

test('PAD-06, PAD-12 and PAD-17 reproduce decoded reports, motor levels and output packets offline', () => {
  assert.deepEqual(require('./mac-switch.cjs')(), [
    { driver: 'horipad', reports: 1801, effects: 1399, commands: 1411, accepted: 6 },
    { driver: 'switch-pro', reports: 1801, effects: 1399, commands: 1411, accepted: 1409 }
  ])
})

test('STAT-01 through STAT-03 reproduce split days, ordering, calendars and rankings', () => {
  const zone = process.env.TZ
  assert.deepEqual(require('./mac-history.cjs')(), {
    sessions: 9, games: 8, orders: 8, grids: 70, reports: 210, durations: 22
  })
  assert.equal(process.env.TZ, zone)
})

test('CART-08 reproduce recorded play dates, manual marks and revision changes', () => {
  assert.deepEqual(require('./mac-unread.cjs')(), { revisions: 10, rows: 700, comparisons: 7700 })
})

test('CART-01 and CART-08 reproduce folder discovery, shelf order and bounded entry digests', () => {
  assert.deepEqual(require('./mac-library.cjs')(), { scans: 7, shelves: 245 })
})

test('PAD-02 through PAD-04 reproduce personal profile parsing, remapping and HID decoding', () => {
  assert.deepEqual(require('./mac-profiles.cjs')(), {
    accepted: 1027, rejected: 1124, reports: 4187, samples: 2314
  })
})

test('SHOP-01 and SHOP-02 reproduce the recorded catalog fields, grouping and rejections', () => {
  assert.deepEqual(require('./mac-shops.cjs')(), { accepted: 254, rejected: 255 })
})

test('SHOP-03 and SHOP-16 reproduce developer log text and length decisions', () => {
  assert.equal(require('./mac-excerpts.cjs')(), 102)
})

test('missing cases or disagreement with a live reader cannot establish a reference', () => {
  const cases = { quiet: ['message'] }
  const actual = { quiet: [true] }
  assert.throws(() => checkResults('identity', cases, actual), /Review identity/)
  assert.throws(() => checkResults('identity', cases, actual, null), /Missing Mac results/)
  assert.throws(() => checkResults('identity', cases, actual, { quiet: [false] }), /identity quiet case 1/)
})
