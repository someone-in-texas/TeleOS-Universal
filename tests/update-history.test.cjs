'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { quiet, validCommit, validBranch, consoleReminder } = require('../src/updates/history.cjs')

const id = n => n.toString(16).padStart(40, '0')
const marker = 'TeleOS-Update: quiet'
const regular = 'Fix shelves'
const silent = regular + '\n\n' + marker
const row = (n, message = silent, parents = [n - 1]) => ({
  sha: id(n), commit: { message }, parents: parents.map(value => ({ sha: id(value) }))
})

test('UPD-05 only one exact quiet directive in a valid final block', () => {
  for (const value of [silent, 'a\r\n\t \r\n' + marker + '\r\n  \t\r\n',
    'title\n\nbody\n\nX-2: first: second\n' + marker + '\nReviewer: é',
    'A\n\n\n' + marker + '\nOther:🙂']) assert.equal(quiet(value), true, value)
  for (const value of [undefined, '', marker, '\n\n' + marker, 'a\n' + marker, 'a\n \tb\n' + marker,
    'a\n\n' + marker + ' ', 'a\n\n> ' + marker, 'a\n\n ' + marker, 'a\n\nteleos-update: quiet',
    silent + '\n' + marker, silent + '\nTeleos-Update: loud', silent + '\n\nOther: note',
    silent + '\nWord: \t', silent + '\n: value', silent + '\nX_2: name', silent + '\nfoo',
    silent + '\nTé: value', silent + '\nX:\u0303', silent + '\n  continued', 'x'.repeat(1024 * 1024) + silent]) {
    assert.equal(quiet(value), false, value?.slice(0, 80))
  }
})

test('UPD-05 reminder follows first parents across pages and never replaces the review tip', async () => {
  const queries = []
  const read = (cursor, size) => {
    queries.push([cursor, size])
    if (cursor === id(7)) return [row(7, silent, [6, 5]), row(5, regular), row(6, silent, [4])]
    return [row(4), row(3, regular), row(2, regular)]
  }
  assert.deepEqual(await consoleReminder(id(1), id(7), read), { tip: id(7), reminder: id(3) })
  assert.deepEqual(queries, [[id(7), 30], [id(4), 30]])
  assert.deepEqual(await consoleReminder(id(1), id(2), () => [row(2, regular)]), { tip: id(2), reminder: id(2) })
})

test('UPD-05 no reminders for unchanged and all-quiet tips and no requests for a local commit', async () => {
  assert.deepEqual(await consoleReminder(id(4), id(4), assert.fail), { tip: id(4), reminder: null })
  const calls = []
  const page = cursor => {
    assert.notEqual(cursor, id(1))
    calls.push(cursor)
    return Array.from({ length: 30 }, (_, n) => row(parseInt(cursor, 16) - n))
  }
  assert.deepEqual(await consoleReminder(id(1), id(121), page), { tip: id(121), reminder: null })
  assert.equal(calls.length, 4)
  await assert.rejects(consoleReminder(id(1), id(122), page), /four pages/)
  assert.equal(calls.length, 8)
})

test('UPD-05 reject gaps, loops, duplicate, mismatched and malformed pages and honor cancellation', async () => {
  for (const page of [[], [row(4)], [row(3), row(3)], [row(3, silent, [0])], [row(3, silent, [])],
    [row(3), row(2, silent, [3])], [row(3), { sha: 'broken' }], [{ ...row(3), commit: {} }],
    [row(3), ...Array.from({ length: 30 }, (_, i) => row(i + 10))]]) {
    await assert.rejects(consoleReminder(id(1), id(3), () => page), /history/)
  }
  await assert.rejects(consoleReminder(id(1), id(3), n => n === id(3) ? [row(3)] : [row(2, silent, [3])]))
  await assert.rejects(consoleReminder(id(1), id(3), n => n === id(3) ? [row(3)] : []))
  const abort = new AbortController()
  await assert.rejects(consoleReminder(id(1), id(3), () => {
    abort.abort()
    return [row(3, regular)]
  }, abort.signal), { name: 'AbortError' })
  await assert.rejects(consoleReminder(id(1), id(3), assert.fail, abort.signal), { name: 'AbortError' })
})

test('UPD-07, UPD-08 use named branches and full lower-case nonzero commit IDs only', () => {
  for (const branch of ['main', 'Release/v2.3+1', 'v1', 'a'.repeat(220)]) assert.ok(validBranch(branch))
  for (const branch of ['HEAD', 'origin/..', 'main.lock', '.alias', 'topic/.hidden', 'end.', 'hi~1',
    'a//b', '/b', 'b/', '-option', id(1), 'E'.repeat(40), 'a'.repeat(221), '\n', '@', 'a:b', 'café']) {
    assert.equal(validBranch(branch), false)
  }
  assert.ok(validCommit(id(1)))
  for (const sha of [null, 'a'.repeat(39), 'A'.repeat(40), 'g'.repeat(40), id(0)]) assert.equal(validCommit(sha), false)
})
