'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')
const { scratch } = require('../tools/scratch.cjs')
const { selection } = require('../tools/mark-unread.cjs')
const { History } = require('../src/console/history.cjs')
const { openStorage, requestMark, existingBase } = require('../src/console/storage.cjs')
const { mark, request } = require('../src/console/unread.cjs')
const { previewRequest } = require('../src/console/mark-command.cjs')

const game = { id: 'example.workshop', title: 'Workshop', version: '1' }
const other = { id: 'example.place', title: 'Place', version: '2' }

function fixture(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'badge-'))
  const storage = openStorage(base)
  const root = path.join(base, 'console-v1')
  const history = new History(storage)
  const names = () => fs.readdirSync(root).sort()
  const owner = fs.readFileSync(path.join(root, 'running'), 'utf8').split(' ')[1]
  t.after(() => {
    storage.close()
    fs.rmSync(base, { recursive: true, force: true })
  })
  return { base, storage, root, history, names, owner }
}

test('CART-08 playtest selection accepts one ID and only explicit resource arguments', () => {
  const flag = '--mark-unread', id = game.id
  assert.equal(selection([flag, id]).id, id)
  assert.deepEqual(selection([flag, id, '--bundle', 'official']), { id, bundle: 'official' })
  assert.deepEqual(selection([flag, id, '--profile', 'demo.local.json', '--root', 'work=demo folder']),
    { id, profile: { name: 'demo.local.json', roots: ['work=demo folder'] } })
  for (const args of [[], [id], [flag], [flag, '../demo'], [flag, 'Demo'], [flag, 'a'.repeat(121)],
    [flag, id, id], [flag, id, '--bundle'], [flag, id, '--bundle', '../official'], [flag, id, '--root', 'x=abc'],
    [flag, id, '--bundle', 'official', '--profile', 'minimal'], [flag, id, '--controllers', 'wrong'],
    [flag, id, '--profile', '../custom.local.json']]) assert.equal(selection(args), undefined)
})

test('CART-08 a standalone command cannot supply another library, helper or launch option', () => {
  const app = '/verified preview/resources/app'
  const flag = '--mark-unread', id = game.id
  for (const lead of [['preview'], ['electron', app]]) {
    const parse = (...args) => previewRequest(app, [...lead, ...args])
    assert.equal(parse(), undefined)
    assert.equal(parse('--smoke'), undefined)
    assert.deepEqual(parse(flag, id), { id })
    for (const args of [[flag], [flag, '../game'], [flag, id, 'other'], [flag, id, '--smoke'],
      ['--smoke', flag, id], ['--MARK-UNREAD', id], [flag + '=' + id], [flag, id, '--profile', 'minimal'],
      [flag, '--no-sandbox'], ['/other/app', flag, id], ['--channels', 'helper', flag, id]]) {
      assert.deepEqual(parse(...args), {})
    }
  }
})

test('CART-08 an active session commits each mark and returns only installed IDs for misses', async t => {
  const { base, history, storage, names } = fixture(t)
  history.start(game)
  const before = structuredClone(storage.values)
  const files = names()
  let count = 0
  assert.ok(storage.onMark(id => {
    count++
    return mark(history, [game, other], id)
  }))
  assert.throws(() => openStorage(base), { code: 'CONSOLE_RUNNING' })
  assert.deepEqual(await requestMark(base, 'example.missing'), { status: 64, ids: [game.id, other.id] })
  assert.deepEqual(storage.values, before)
  const results = await Promise.all([requestMark(base, game.id), requestMark(base, other.id)])
  assert.deepEqual(results, [{ status: 0 }, { status: 0 }])
  assert.equal(count, 3)
  assert.deepEqual(names(), files)
  assert.equal(history.playing.item, history.records[game.id])
  assert.deepEqual(history.records[game.id], { ...before.records[game.id], unread: true })
  assert.deepEqual(history.status(other), { unread: true, unplayed: true })
  storage.close()
  const reopened = openStorage(base)
  try {
    assert.deepEqual(reopened.values, storage.values)
    const next = new History(reopened)
    next.start(game)
    assert.equal(next.status(game).unread, false)
    assert.equal(next.status(other).unread, true)
  } finally { reopened.close() }
})

test('CART-08 a missed ready event can be signalled again without applying the same mark twice', async t => {
  const { base, storage, names } = fixture(t)
  const before = names()
  const watch = fs.watch
  const received = []
  t.mock.method(fs, 'watch', (root, options, deliver) => watch(root, options, (event, name) => {
    if (!name || name.endsWith('.ready')) return
    deliver(event, name)
    deliver(event, name)
  }))
  assert.ok(storage.onMark(id => {
    received.push(id)
    return { status: 0 }
  }))
  assert.deepEqual(await requestMark(base, game.id), { status: 0 })
  assert.deepEqual(received, [game.id])
  assert.deepEqual(names(), before)
})

test('CART-08 an unanswered claim still prevents a second write and a wake alone cannot mark a game', t => {
  const { root, storage, owner } = fixture(t)
  let deliver, attempts = 0
  t.mock.method(fs, 'watch', (_, options, callback) => {
    deliver = callback
    return { on() {}, close() {} }
  })
  assert.ok(storage.onMark(() => {
    attempts++
    return { status: 0 }
  }))
  const name = '.unread-' + owner + '-' + 'f'.repeat(32)
  const file = path.join(root, name)
  fs.writeFileSync(file + '.id', game.id)
  fs.writeFileSync(file + '.wake1', '')
  deliver('rename', name + '.wake1')
  assert.equal(attempts, 0)
  fs.writeFileSync(file + '.ready', '')
  const write = t.mock.method(fs, 'writeFileSync', () => { throw new Error('Disk full') })
  deliver('rename', name + '.ready')
  assert.equal(write.mock.callCount(), 1)
  write.mock.restore()
  deliver('change', name + '.ready')
  deliver('rename', name + '.wake1')
  assert.equal(attempts, 1)
  assert.equal(fs.statSync(file + '.reply').size, 0)
})

test('CART-08 missing every signal keeps the deadline and removes only this request', async t => {
  const { root, owner, names } = fixture(t)
  fs.writeFileSync(path.join(root, '.unread-' + owner + '-' + 'f'.repeat(32) + '.wake1'), '')
  const files = names()
  let elapsed = 0, max = 0
  t.mock.method(performance, 'now', () => (elapsed += 400))
  const active = () => {
    max = Math.max(max, names().filter(name => /\.wake[1-4]$/.test(name)).length)
  }
  await assert.rejects(request(root, owner, active, game.id), /No confirmation/)
  assert.equal(max, 5)
  assert.ok(elapsed <= 6200)
  assert.deepEqual(names(), files)
})

test('CART-08 a closing console never transfers requests to its replacement', async t => {
  const { base, storage, names } = fixture(t)
  const initial = names()
  const pending = requestMark(base, game.id)
  storage.close()
  const next = openStorage(base)
  try {
    let received = false
    assert.ok(next.onMark(() => { received = true }))
    await assert.rejects(pending)
    assert.equal(received, false)
    assert.deepEqual(names(), initial)
  } finally { next.close() }
})

test('CART-08 changed state, incomplete requests and retired sessions cannot add an unread mark', async t => {
  const { base, history, storage, root, names, owner } = fixture(t)
  const files = names()
  let calls = 0
  const apply = id => {
    calls++
    return mark(history, [game], id)
  }
  await assert.rejects(request(root, owner, () => {}, game.id, { timeout: 50 }), /No confirmation/)
  assert.deepEqual(names(), files)
  assert.ok(storage.onMark(apply))
  assert.throws(() => storage.onMark(apply))
  await assert.rejects(requestMark(base, '/other'))
  await assert.rejects(request(root, randomUUID(), () => {}, game.id, { timeout: 50 }), /No confirmation/)
  const item = () => path.join(root, '.unread-' + owner + '-' + randomUUID().replaceAll('-', ''))
  const invalid = item(), linked = item(), missing = item()
  fs.writeFileSync(invalid + '.id', game.id + '\nextra')
  fs.writeFileSync(invalid + '.ready', '')
  fs.writeFileSync(missing + '.ready', '')
  fs.writeFileSync(path.join(base, 'outside'), game.id)
  fs.linkSync(path.join(base, 'outside'), linked + '.id')
  fs.writeFileSync(linked + '.ready', '')
  await wait(80)
  assert.equal(calls, 0)
  assert.equal(fs.readFileSync(path.join(base, 'outside'), 'utf8'), game.id)
  const state = path.join(root, 'state.json')
  fs.writeFileSync(state, 'outside change')
  assert.deepEqual(await requestMark(base, game.id), { status: 74 })
  assert.equal(calls, 1)
  assert.deepEqual(history.records, {})
  assert.equal(fs.readFileSync(state, 'utf8'), 'outside change')
})

test('CART-08 only an existing, direct, owned library can receive a mark', t => {
  const { base, root, storage } = fixture(t)
  assert.equal(existingBase(base), base)
  const scope = 'a'.repeat(64)
  assert.equal(existingBase(base, scope), undefined)
  assert.throws(() => existingBase(base, '../'))
  const profile = path.join(base, 'profile-' + scope)
  fs.mkdirSync(profile)
  assert.throws(() => existingBase(base, scope))
  fs.writeFileSync(path.join(profile, 'owner'), fs.readFileSync(path.join(root, 'owner')))
  assert.equal(existingBase(base, scope), undefined)
  fs.symlinkSync(root, path.join(profile, 'console-v1'), 'junction')
  assert.throws(() => existingBase(base, scope))
  storage.close()
  fs.writeFileSync(path.join(root, 'owner'), 'other')
  assert.throws(() => existingBase(base))
})
