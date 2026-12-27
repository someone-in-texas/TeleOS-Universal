'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')
const { transfer, exact, slots, expected, seed, emit, receive } = require('../tools/exchange.cjs')

test('S12 temporary profile closes and reopens for the immutable Mac pilot, all placements and replay', async () => {
  const fromMac = fs.readFileSync(path.join(__dirname, 'fixtures/mac-ivy-file-06.json'))
  exact(fromMac, 6)
  for (const slot of Object.values(slots)) {
    const out = await transfer(fromMac, 6, slot)
    assert.deepEqual(out, expected(slot))
    assert.deepEqual(await transfer(out, slot, slot), out)
    assert.deepEqual(await transfer(out, slot, 2), seed)
  }
})

test('S12 only one exact fixture can cross the transfer boundary', async t => {
  const dir = fs.mkdtempSync(path.join(scratch().temp, 'pilot-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const out = path.join(dir, 'test')
  const file = path.join(out, 'pilot.json')
  emit(out, seed, 2)
  assert.deepEqual(receive(out, 2), seed)
  assert.throws(() => emit(out, seed, 2))
  assert.throws(() => receive(out, 3))
  fs.writeFileSync(path.join(out, 'other'), '')
  assert.throws(() => receive(out, 2))
  fs.unlinkSync(path.join(out, 'other'))
  fs.writeFileSync(file, Buffer.alloc(644))
  assert.throws(() => receive(out, 2))
  fs.truncateSync(file, 1048576)
  assert.throws(() => receive(out, 2))
  fs.unlinkSync(file)
  fs.mkdirSync(file)
  assert.throws(() => receive(out, 2))
  await assert.rejects(transfer(Buffer.from('untrusted'), 1, 6))
})
