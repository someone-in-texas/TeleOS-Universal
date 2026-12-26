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
  })
  await until(contents, function sixthCreated() { return !!document.getElementById('launch') })
  await read(contents, function launchSixth() { document.getElementById('launch').click() })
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

// Fill the real DOM store in bounded batches. A renderer can otherwise
// spend an entire check copying tens of MiB to and from its storage
// service. Keep the same total budget, final warning and save checks.
function reserveQuota(first, size, remaining) {
  const writes = []
  // Reuse the same full block for multiple keys. Near the limit, halve
  // the requested size until even a single character cannot fit.
  let block = 'x'.repeat(size)
  while (size && writes.length < 4 && first + writes.length < 80 && size <= remaining) {
    const key = 'q' + (first + writes.length)
    try {
      if (localStorage.getItem(key) !== null) return { writes, error: true }
      localStorage.setItem(key, block)
      writes.push(size)
      remaining -= size
    } catch (error) {
      if (error.name !== 'QuotaExceededError') return { writes, error: true }
      size = Math.floor(size / 2)
      block = block.slice(0, size)
    }
  }
  return { writes, size }
}

function releaseQuota(first, writes) {
  let clean = true
  for (const [offset, size] of writes.entries()) {
    const key = 'q' + (first + offset)
    if (localStorage.getItem(key) === 'x'.repeat(size)) localStorage.removeItem(key)
    else clean = false
  }
  return clean
}

async function checkQuota(contents) {
  await read(contents, function rename() {
    const get = id => document.getElementById(id)
    get('manage').click()
    get('file1').click()
    get('rename').click()
    get('pilot-name').value = 'Long Starlight'
  })
  const blocks = []
  let size = 2 * 1024 * 1024
  let remaining = 106 * 1024 * 1024
  try {
    while (size && size <= remaining && blocks.length < 80) {
      const result = await read(contents, reserveQuota, blocks.length, size, remaining)
      assert.ok(result.writes.length <= 4)
      for (const length of result.writes) {
        assert.ok(Number.isInteger(length) && length > 0 && length <= size && length <= remaining)
        blocks.push(length)
        remaining -= length
      }
      assert.ok(!result.error && Number.isInteger(result.size) && result.size >= 0 && result.size <= size &&
        (result.writes.length || !result.size), 'Unexpected storage operation')
      size = result.size
    }
    assert.equal(size, 0, 'Quota was not reached within the test budget')
    return await read(contents, async function saveAtQuota() {
      if (!document.getElementById('warning').hidden) return false
      document.getElementById('save-name').click()
      await new Promise(resolve => setTimeout(resolve,0))
      const warning = document.getElementById('warning')
      return !warning.hidden && warning.textContent.includes('protected') &&
        document.body.dataset.page === 'name'
    })
  } finally {
    let clean = true
    for (let first = 0; first < blocks.length; first += 4) {
      if (!await read(contents, releaseQuota, first, blocks.slice(first, first + 4))) clean = false
    }
    assert.ok(clean, 'Unexpected quota test data')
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
    assert.ok(await checkQuota(contents), 'Missing save failure warning')
    assert.deepEqual(await fingerprints(contents), test.files)
    // The failed rename stays editable. Cancel it without changing a pilot.
    for (const type of ['keyDown','keyUp']) contents.sendInputEvent({type,keyCode:'Escape'})
    await until(contents, function manage() { return document.body.dataset.page === 'manage' })
    assert.ok(await read(contents, function restart() {
      document.getElementById('done').click()
      document.getElementById('manage').click()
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

module.exports = { checkFiles, checkQuota, fingerprints }
