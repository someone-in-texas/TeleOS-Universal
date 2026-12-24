'use strict'
const assert = require('node:assert/strict')
const { read, until } = require('./renderer.cjs')
const { campaign } = require('./comet.cjs')
const { checkTour } = require('./comet-tour.cjs')

// Only run inside storage:smoke's disposable store. Check the exact stored
// strings between launches, separately from how the cartridge reads them.
async function fingerprints(contents) {
  return read(contents, async function slots() {
    return Promise.all(Array.from({ length: 6 }, async (_, i) => {
      const raw = localStorage.getItem(Circuit.slotKey(i))
      if (raw === null) return null
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
      return Array.from(new Uint8Array(hash)).join('.')
    }))
  })
}

function examples() {
  const previous = JSON.parse(localStorage.getItem(Circuit.slotKey(1)))
  delete previous.circuit
  previous.name = 'Earlier'
  const legacy = [0, 1, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13]
  for (const key of ['wins', 'best', 'ghosts']) previous[key] = legacy.map(i => previous[key][i])
  localStorage.setItem(Circuit.slotKey(2), '{"name":')
  localStorage.setItem(Circuit.slotKey(3), JSON.stringify({ ...Circuit.pilot('Future'), circuit: 3 }))
  localStorage.setItem(Circuit.slotKey(4), JSON.stringify(previous))
}

function inspectFiles() {
  const pilot = i => Circuit.readPilot(localStorage.getItem(Circuit.slotKey(i)))
  const previous = pilot(4)
  const get = id => document.getElementById(id)
  get('campaign').click()
  const cards = Array.from({ length: 6 }, (_, i) => get('file' + i).textContent)
  const protectedSlots = [2, 3].every(i => {
    get('file' + i).click()
    if (document.body.dataset.page !== 'manage' || get('rename') || !get('done')) return false
    get('done').click()
    get('manage').click()
    return true
  })
  return {
    cards, protectedSlots, warning: !get('warning').hidden,
    first: pilot(0).live.t, sixth: pilot(5)?.live.t ?? null,
    earlier: [Circuit.cleared(previous), Circuit.stars(previous), Circuit.nextCourse(previous),
      Circuit.unlocked(previous, 13), ...[2, 5].map(i => previous.wins[i] == null && previous.ghosts[i] == null)]
  }
}

async function playSixth(game) {
  const { contents } = game
  await read(contents, function create() {
    document.getElementById('file5').click()
    document.getElementById('pilot-name').value = 'Six'
    document.getElementById('save-name').click()
    document.getElementById('launch').click()
  })
  await until(contents, function flying() { return document.body.dataset.page === 'flight' })
  await until(contents, function advanced() {
    return document.getElementById('timer').textContent === Circuit.time(Circuit.tour[0].seconds - 1)
  })
  await game.suspend()
  const time = await read(contents, function flight() {
    return Circuit.readPilot(localStorage.getItem(Circuit.slotKey(5))).live.t
  })
  assert.ok(time > 0)
  return time
}

// Reach the real per-origin DOM storage limit using bounded test keys.
// A longer name needs extra space. The old pilot must survive that failure.
function atQuota() {
  const get = id => document.getElementById(id)
  get('manage').click()
  get('file1').click()
  get('rename').click()
  get('pilot-name').value = 'Long Starlight'
  const keys = []
  try {
    let size = 2 * 1024 * 1024
    let budget = 106 * 1024 * 1024
    while (size && size <= budget && keys.length < 80) {
      const key = 'q' + keys.length
      if (localStorage.getItem(key) !== null) return false
      try {
        localStorage.setItem(key, 'x'.repeat(size))
        budget -= size
        keys.push(key)
      } catch (error) {
        if (error.name !== 'QuotaExceededError') throw error
        size = Math.floor(size / 2)
      }
    }
    if (size || !get('warning').hidden) return false
    get('save-name').click()
    return !get('warning').hidden && get('warning').textContent.includes('Storage unavailable') &&
      document.body.dataset.page === 'files'
  } finally {
    for (const key of keys) localStorage.removeItem(key)
  }
}

async function checkFiles(game, store, phase) {
  const { contents } = game
  if (phase === 'write') {
    assert.deepEqual(await fingerprints(contents), Array(6).fill(null))
    const test = await campaign(game)
    await read(contents, examples)
    test.files = await fingerprints(contents)
    assert.ok(test.files.slice(0, 5).every(Boolean))
    assert.equal(test.files[5], null)
    store.values.pilotCheck = test
    store.write()
    return { slots: 5 }
  }

  const test = store.values.pilotCheck
  assert.deepEqual(await fingerprints(contents), test.files)
  await checkTour(contents, test.scores)
  const result = await read(contents, inspectFiles)
  assert.equal(result.first, test.checkpoint)
  assert.equal(result.sixth, test.sixth ?? null)
  assert.deepEqual(result.earlier, [12, 36, 2, true, true, true])
  assert.ok(result.protectedSlots && !result.warning)
  const labels = [/Test flight.*Resume/, /Starlight.*Cup complete.*★ 42/, /Unreadable file/,
    /Unreadable file/, /Earlier.*12 \/ 14 clear.*★ 36/, test.sixth ? /Six.*Resume/ : /New pilot/]
  labels.forEach((pattern, index) => assert.match(result.cards[index], pattern))
  if (phase === 'read') {
    test.sixth = await playSixth(game)
    const saved = await fingerprints(contents)
    assert.ok(saved[5])
    assert.deepEqual(saved.slice(0, 5), test.files.slice(0, 5))
    test.files[5] = saved[5]
    store.write()
  } else {
    assert.ok(test.sixth > 0)
    assert.ok(await read(contents, atQuota), 'Missing save failure warning')
    assert.deepEqual(await fingerprints(contents), test.files)
    assert.ok(await read(contents, function restart() {
      document.getElementById('file5').click()
      const launch = document.getElementById('launch')
      if (!launch.textContent.includes('Continue flight')) return false
      launch.click()
      return document.body.dataset.page === 'flight'
    }))
    await until(contents, function progressed() {
      return document.getElementById('timer').textContent === Circuit.time(Circuit.tour[0].seconds - 2)
    })
    await game.suspend()
    const next = await read(contents, function resumed() {
      const pilot = Circuit.readPilot(localStorage.getItem(Circuit.slotKey(5)))
      return pilot.name === 'Six' && pilot.live.t
    })
    assert.ok(next > test.sixth)
    const current = await fingerprints(contents)
    assert.notEqual(current[5], test.files[5])
    assert.deepEqual(current.slice(0, 5), test.files.slice(0, 5))
  }
  return { slots: 6, protectedSlots: true, quotaWarning: phase === 'reopen' }
}

module.exports = { checkFiles }
