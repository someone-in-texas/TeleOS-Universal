'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { Compatibility, writeReport, filename } = require('../src/console/compatibility.cjs')
const { createReport, preview } = require('../src/console/compatibility-report.cjs')
const { disposable } = require('../src/console/trial.cjs')
const spec = require('../vendor/contract/readiness/v1/compatibility.json')
const sample = require('../vendor/contract/readiness/v1/compatibility.example.json')

function setup({ full = false, choose, create, category = 'help' } = {}) {
  const storage = { values: { edition: 'universal' }, write: assert.fail }
  const home = { media: new Map(), profiles: [], shops: [] }
  const menu = new ConsoleMenu(home, storage, 'linux-x64')
  menu.full = full
  menu.action('settings')
  menu.action('click-category-' + category)
  menu.action('click-about')
  assert.equal(menu.view().panel.focus, 'compatibility')
  assert.equal(menu.action('select'), 'compatibility')
  const data = structuredClone(storage.values)
  const host = { menu, active: true, present() { menu.view() }, run(fn) { return fn() },
    contents: { executeJavaScript: async () => true },
    window: { isDestroyed: () => false, isFullScreen: () => menu.full }, displayRequests: {},
    toggleFull() {
      menu.displayMode(!menu.full)
      host.compatibility.display(menu.full)
    } }
  const screen = host.compatibility = new Compatibility(host, { choose, excluded: [], create: create || (() => ({
    start: async () => ({ sandbox: true, canvas: true }), show() {}, close() {},
    pause: async () => ({ paused: true, stars: 2, saved: true, canvas: true })
  })) })
  const key = (command, pad = false) => screen.dispatch(command, pad)
  const click = name => key('click-trial' + name)
  async function optional() {
    await click('Start')
    await key('home')
    await click('Abandon')
    assert.equal(screen.step, 'display')
  }
  async function review() {
    await optional()
    for (const step of ['display', 'audio', 'controller']) {
      assert.equal(screen.step, step)
      await click('Skip')
    }
    await click('Review')
    assert.equal(screen.step, 'preview')
  }
  function restored() {
    assert.equal(host.compatibility, null)
    assert.deepEqual(storage.values, data)
    assert.equal(menu.layer.key, 'about')
    assert.equal(menu.layer.focus, 'compatibility')
    assert.equal(menu.full, full)
  }
  return { host, menu, screen, key, click, optional, review, restored }
}

function folder(t) {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'compatibility-'))
  t.after(() => fs.rmSync(root, { recursive: true }))
  return root
}

test('CHECK-01 the privacy allowlist is identical to the volunteer contract on each OS', () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    for (const cpu of ['arm64', 'x64']) {
      const data = createReport({ platform, cpu, env: { WAYLAND_DISPLAY: 'private-name', USER: 'private-name' } })
      const text = preview(data)
      assert.deepEqual(JSON.parse(text), data)
      assert.equal(data.backend, platform === 'linux' ? 'wayland' : data.os)
      assert.deepEqual(Object.keys(data), Object.keys(sample))
      assert.ok(Buffer.byteLength(text) <= spec.limit && !text.includes('private-name'))
    }
  }
  assert.equal(createReport({ platform: 'linux', env: { WAYLAND_DISPLAY: 'sample', DISPLAY: ':0' } }).backend, 'unknown')
  for (const edit of [d => { d.account = 'name' }, d => { d.observed.audio = 'yes' },
    d => { delete d.automatic.save }, d => { d.automatic.filename = 'name' }, d => { d.build = -1 },
    d => { d.observed.reconnect = 'confirmed' }, d => { d.backend = 'network' },
    d => { d.limitations.push('private') }, d => { d.controller = 'none'; d.observed.controller = 'confirmed' }]) {
    const data = createReport()
    edit(data)
    assert.throws(() => preview(data))
  }
})

test('CHECK-01 a trial never takes an installed cartridge, its identity or its network permission', () => {
  const a = disposable(), b = disposable()
  assert.notEqual(a.saves.c.id, b.saves.c.id)
  for (const { cartridge, saves, discard } of [a, b]) {
    assert.deepEqual(saves.store.run({ op: 'games' }), [])
    assert.equal(cartridge.metadata.id, saves.c.id)
    assert.equal(saves.c.slots, 1)
    assert.equal(cartridge.access.allow({ url: 'https://example.invalid/', method: 'GET', resourceType: 'xhr' }), false)
    assert.equal(cartridge.access.document(cartridge.access.entry), true)
    discard()
  }
})

test('CHECK-01 both entries restore selection and preserve suspended work on cancel or failure', async () => {
  for (const category of ['system', 'help']) {
    let closed = 0
    const run = setup({ category, create: () => ({
      start: async () => { throw new Error('private reason') }, close: () => { closed++ }
    }) })
    const live = run.host.live = { revision: 'test' }
    await run.click('Environment')
    assert.equal(run.screen.report.environment, 'physical')
    await run.click('Start')
    assert.equal(closed, 1)
    assert.equal(run.screen.report.automatic.sandbox, 'failed')
    assert.equal(run.screen.report.automatic.save, 'skipped')
    assert.ok(!JSON.stringify(run.menu.view()).includes('private reason'))
    await run.key('back', true)
    run.restored()
    assert.equal(run.host.live, live)
    assert.equal(closed, 1)
  }
})

test('CHECK-01 back during loading cancels a late game without taking focus', async () => {
  let ready, closed = 0
  const run = setup({ create: () => ({
    start: () => new Promise(resolve => { ready = resolve }), close: () => { closed++ }
  }) })
  const pending = run.click('Start')
  await run.key('back')
  ready({ sandbox: true, canvas: true })
  await pending
  assert.equal(closed, 1)
  run.restored()
})

test('CHECK-01 full screen is deliberate and restored on completion and cancellation', async () => {
  for (const cancel of [true, false]) {
    const run = setup()
    await run.optional()
    await run.key('select', true)
    assert.ok(!run.menu.full)
    await run.click('Display')
    assert.ok(run.menu.full)
    if (!cancel) {
      await run.click('Yes')
      assert.equal(run.screen.report.observed.fullscreen, 'confirmed')
      assert.equal(run.screen.step, 'audio')
    }
    await run.key('back')
    run.restored()
  }
  const run = setup({ full: true })
  await run.review()
  await run.click('Export')
  assert.equal(run.screen.step, 'preview')
  await run.click('Window')
  assert.ok(!run.menu.full)
  await run.click('Cancel')
  run.restored()
})

test('CHECK-01 audio failure, absent devices and skipped steps never become confirmations', async () => {
  const run = setup()
  run.host.contents.executeJavaScript = async () => { throw new Error('no audio') }
  await run.optional()
  await run.click('Skip')
  await run.click('Tone')
  assert.equal(run.screen.step, 'controller')
  assert.equal(run.screen.report.observed.audio, 'failed')
  await run.key('select', true)
  assert.equal(run.screen.step, 'controller')
  await run.click('Skip')
  assert.deepEqual(run.screen.report.observed, { play: 'skipped', fullscreen: 'skipped', audio: 'failed',
    controller: 'skipped', reconnect: 'skipped' })
  await run.key('back')
  run.restored()
})

test('CHECK-01 require input, disconnect, reconnect and a second confirmation without retaining identifiers', async () => {
  const run = setup()
  await run.optional()
  await run.click('Skip')
  await run.click('Tone')
  await run.click('Yes')
  run.menu.players[0] = { id: 'private-pad' }
  await run.click('Pad')
  assert.equal(run.screen.step, 'controller')
  await run.key('select', true)
  await run.key('select', true)
  assert.equal(run.screen.step, 'reconnect')
  run.screen.device('add', 0)
  await run.key('select', true)
  assert.equal(run.screen.step, 'reconnect')
  run.screen.device('drop', 0)
  run.screen.device('add', 0)
  await run.key('select', true)
  await run.key('select', true)
  assert.equal(run.screen.step, 'summary')
  const { observed } = run.screen.report
  for (const item of ['audio', 'controller', 'reconnect']) assert.equal(observed[item], 'confirmed')
  assert.ok(!preview(run.screen.report).includes('private-pad'))
})

test('CHECK-01 only an explicit desktop confirmation writes exactly the preview, without replacement', async t => {
  const root = folder(t), output = path.join(root, filename)
  let count = 0
  const run = setup({ choose() { count++; return { filePaths: [root] } } })
  await run.review()
  await run.key('click-trialExport', true)
  await run.click('Write')
  assert.equal(count, 0)
  await run.click('Export')
  await run.key('click-trialWrite', true)
  assert.equal(count, 0)
  await run.click('Write')
  assert.equal(count, 1)
  assert.equal(run.screen.step, 'saved')
  assert.equal(fs.readFileSync(output, 'utf8'), run.screen.text)
  const recheck = setup({ choose: () => ({ filePaths: [root] }) })
  await recheck.review()
  await recheck.click('Export')
  await recheck.click('Write')
  assert.equal(recheck.screen.step, 'preview')
  assert.match(recheck.screen.note, /never replaced/)
  assert.equal(fs.readFileSync(output, 'utf8'), run.screen.text)
  assert.deepEqual(fs.readdirSync(root), [filename])
  await run.click('Cancel')
  run.restored()
})

test('CHECK-01 cancel, failed picker, stale preview, protected folder and focus loss preserve existing files', async t => {
  const root = folder(t), data = createReport()
  assert.throws(() => writeReport(root, '{}', data, []))
  assert.throws(() => writeReport(root, preview(data), data, [root]))
  for (const choose of [() => ({ canceled: true }), () => { throw new Error('private detail') },
    () => ({ filePaths: [root, root] }), () => undefined]) {
    const run = setup({ choose })
    await run.review()
    await run.click('Export')
    await run.click('Write')
    assert.equal(run.screen.step, 'preview')
    assert.ok(!run.screen.note.includes('private detail'))
  }
  const run = setup({ choose() { run.host.active = false; return { filePaths: [root] } } })
  await run.review()
  await run.click('Export')
  await run.click('Write')
  assert.deepEqual(fs.readdirSync(root), [])
})
