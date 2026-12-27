'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const { checkQuota } = require('../src/checks/comet-files.cjs')

const MiB = 1024 ** 2

test('S02 the cold-start checkpoints match the complete frozen Ivy payloads', () => {
  const { checkpoint, finish } = require('../src/checks/cold-start.cjs')
  const { sha } = require('../src/saves/store.cjs')
  const codec = require('../vendor/contract/saves/v1/SaveCodec.js')(sha)
  const read = name => require('node:fs').readFileSync(require.resolve(
    '../vendor/contract/saves/v1/fixtures/' + name + '.json'), 'utf8')
  const payload = name => codec.open(read(name)).entries[0].payload
  assert.equal(sha(codec.canonical(payload('ivy-02'))), checkpoint)
  assert.equal(sha(codec.canonical(payload('ivy-03'))), finish)
})

test('BUILD-01 checking save quotas and view geometry does not install the desktop runtime', () => {
  assert.equal(typeof require('../src/runtime/view.cjs').fitView, 'function')
  assert.equal(require.cache[require.resolve('electron')], undefined)
})

// Run only the fixed storage smoke functions. This stub lets a test
// cover mixed limits and interruptions without writing a real profile.
function fixture(capacity, { fail, conflict, warning = true } = {}) {
  const calls = [], writes = [], values = new Map([['pilot', 'First']])
  const active = { warning: { hidden: true }, 'pilot-name': {} }
  for (const key of ['manage', 'file1', 'rename']) active[key] = { click: () => calls.push(key) }
  const localStorage = {
    getItem: key => values.get(key) ?? null,
    removeItem(name) {
      assert.ok(name.startsWith('q'))
      values.delete(name)
    },
    setItem(name, value) {
      const used = [...values].reduce((n, [key, entry]) => n + key.length + entry.length, 0)
      if (name === fail) throw new Error('Storage offline')
      if (used + name.length + value.length > capacity) {
        throw Object.assign(new Error('Full'), { name: 'QuotaExceededError' })
      }
      values.set(name, value)
      writes[writes.length - 1] += value.length
    }
  }
  active['save-name'] = { click() {
    assert.equal(active['pilot-name'].value, 'Long Starlight')
    calls.push('save')
    if (warning) active.warning = { hidden: false, textContent: 'Your last good save is protected.' }
  } }
  const context = vm.createContext({ localStorage, setTimeout,
    document: { body: { dataset: { page: 'name' } }, getElementById: key => active[key] } })
  const contents = { executeJavaScript(source) {
    writes.push(0)
    if (conflict && values.has('q3')) values.set(conflict, 'Preserve this')
    return Promise.resolve(vm.runInContext(source, context, { timeout: 3000 }))
  } }
  return { contents, values, calls, writes }
}

test('WEB-08 fill a disposable quota in bounded writes and restore every other key', async () => {
  for (const limit of [97, 5 * MiB, 50 * MiB]) {
    const { contents, values, calls, writes } = fixture(limit)
    assert.equal(await checkQuota(contents), true)
    assert.deepEqual(calls, ['manage', 'file1', 'rename', 'save'])
    assert.ok(Math.max(...writes) <= 8 * MiB)
    assert.ok(writes.reduce((n, size) => n + size, 0) > limit - 512)
    assert.deepEqual([...values], [['pilot', 'First']])
  }
})

test('WEB-08 preserve a late conflict and release partial reservations on write errors', async () => {
  for (const fault of [{ fail: 'q6' }, { conflict: 'q6' }]) {
    const { contents, values, calls } = fixture(20 * MiB, fault)
    await assert.rejects(checkQuota(contents), /Unexpected storage/)
    assert.ok(!calls.includes('save'))
    if (fault.conflict) {
      assert.equal(values.get('q6'), 'Preserve this')
      values.delete('q6')
    }
    assert.deepEqual([...values], [['pilot', 'First']])
  }
})

test('WEB-08 require a real limit and a visible warning, cleaning up on either failure', async () => {
  const unbounded = fixture(500 * MiB)
  await assert.rejects(checkQuota(unbounded.contents), /budget/)
  assert.equal(unbounded.values.size, 1)
  assert.ok(!unbounded.calls.includes('save'))
  const silent = fixture(10 * MiB, { warning: false })
  assert.equal(await checkQuota(silent.contents), false)
  assert.equal(silent.values.size, 1)
})

test('WEB-08 keep an edited test key while releasing all remaining quota blocks', async () => {
  const { contents, values } = fixture(15 * MiB, { conflict: 'q1' })
  await assert.rejects(checkQuota(contents), /Unexpected quota test data/)
  assert.deepEqual([...values], [['pilot', 'First'], ['q1', 'Preserve this']])
})
