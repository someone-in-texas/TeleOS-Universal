'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { scratch } = require('../tools/scratch.cjs')
const { launchEnvironment } = require('../tools/launch-environment.cjs')
const { userDataParent, persistentParent, consoleParent, catalogDirectory } = require('../src/saves/location.cjs')

test('S03 resolve per-user storage before replacing the Chromium home', () => {
  assert.equal(userDataParent('win32', { LOCALAPPDATA: 'C:\\Test Account\\Local' }), 'C:\\Test Account\\Local')
  assert.equal(userDataParent('linux', { XDG_DATA_HOME: '/vol/data/' }, '/vol/person'), '/vol/data')
  assert.equal(userDataParent('linux', {}, '/vol/person'), '/vol/person/.local/share')
  assert.equal(userDataParent('darwin', {}, '/vol/person'), '/vol/person/Library/Application Support')
  assert.equal(userDataParent('darwin', {}, '/vol/person', '/vol/support'), '/vol/support')
  for (const name of [null, 'C:\\', 'relative', 'C:\\users\\..\\temp', '\\\\server\\share', 'C:\\profile:stream']) {
    assert.throws(() => userDataParent('win32', { LOCALAPPDATA: name }))
  }
  for (const name of ['relative', '/', '//home/share', '/user/../here', '/bad\npath']) {
    assert.throws(() => userDataParent('linux', { XDG_DATA_HOME: name }, '/home/test'))
  }
})

test('S03 no silent fallback to the checkout, app or scratch when the data location is unsafe', () => {
  const root = path.resolve(__dirname, '..')
  const temp = path.join(root, '.local', 'tmp')
  const data = path.resolve(root, '..', 'synthetic')
  const app = path.join(data, 'app')
  assert.throws(() => persistentParent(root, root, temp))
  assert.throws(() => persistentParent(temp, app, temp))
  assert.throws(() => persistentParent(data, path.join(catalogDirectory(data), 'checkout'), temp))
  assert.throws(() => consoleParent({ env: {}, checkout: root, scratch: temp }))
  const env = { XDG_DATA_HOME: data, LOCALAPPDATA: data, TELEOS_PROGRESS_PARENT: temp }
  assert.equal(consoleParent({ env, preview: app, home: data, appData: data, scratch: temp }), data)
  assert.equal(env.TELEOS_PROGRESS_PARENT, undefined)
  const check = launchEnvironment(root, temp, false, { TELEOS_PROGRESS_PARENT: data }, data)
  assert.equal(check.TELEOS_PROGRESS_PARENT, undefined)
  assert.equal(consoleParent({ env: check, disposable: true, checkout: root, scratch: temp }), temp)
})

// Executed by a new Node process for every launch. Use the same environment
// builder, location selection, library binding and catalog as the console.
function session() {
  const assert = require('node:assert/strict')
  const fs = require('node:fs')
  const path = require('node:path')
  const { randomUUID } = require('node:crypto')
  const { declaration, saveContract } = require('./src/packages/cartridge.cjs')
  const { openStorage } = require('./src/console/storage.cjs')
  const { consoleParent } = require('./src/saves/location.cjs')
  const { SaveProfile } = require('./src/saves/store.cjs')
  const [mode, checkout, expected] = process.argv.slice(1)
  const scratch = process.env.TELEOS_PROBE_HOME
  assert.equal(process.env.HOME, scratch)
  assert.equal(process.env.LOCALAPPDATA, scratch)
  assert.equal(process.env.XDG_DATA_HOME, scratch)
  const parent = consoleParent({ env: process.env, checkout, scratch })
  assert.equal(parent, expected)
  assert.equal(process.env.TELEOS_PROGRESS_PARENT, undefined)
  const folder = require('./src/packages/comet.cjs').unpack(fs.readFileSync('reference/CometRun.tar')).files
  const game = declaration(folder.get('cartridge.xml'))
  const saves = saveContract(game, folder.get('site/' + game.portable.path))
  const payload = require('./vendor/contract/saves/v1/fixtures/ivy-01.json').entries[0].payload
  const storage = openStorage(checkout)
  const profile = new SaveProfile(parent, storage)
  try {
    const { store, c } = profile.launch({ metadata: game.metadata, saves }, 'bundle')
    const session = randomUUID()
    const send = request => store.run({ op: 'message', session, text: JSON.stringify({ session, request }) }).value
    store.run({ op: 'begin', session, id: game.id, c })
    for (const method of ['inventory', 'adopt']) send({ method, values: Array(6).fill(null) })
    const record = send({ method: 'read', slot: 2 })
    // The validated catalog uses null-prototype records. Compare the data
    // that would reach the renderer through structured clone.
    if (mode === 'read') assert.deepEqual(structuredClone(record.entry.payload), payload)
    else {
      assert.equal(record.entry, null)
      if (mode === 'write') {
        const token = send({ method: 'list' })[1].token
        send({ method: 'write', slot: 2, token, label: 'Ivy', payload })
        assert.deepEqual(structuredClone(send({ method: 'read', slot: 2 }).entry.payload), payload)
      }
    }
    store.run({ op: 'end', session })
  } finally { profile.close(); storage.close() }
}

test('S03 managed pilot survives launcher teardown without crossing library boundaries', t => {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'restart-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const home = path.join(base, 'Test Account')
  const source = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR,
    LOCALAPPDATA: path.join(home, 'Local'), XDG_DATA_HOME: path.join(home, 'Data'),
    TELEOS_PROGRESS_PARENT: path.join(base, 'ignored'), UNRELATED: 'excluded' }
  const data = userDataParent(process.platform, source, home)
  // Propagate only the SQLite opt-in needed by Node 22.12. Keep the
  // simulated player's launch environment independent from the test runner.
  const sqlite = process.execArgv.filter(arg => arg === '--experimental-sqlite')
  for (const [folder, mode] of [['one', 'write'], ['one', 'read'], ['two', 'empty'], ['one', 'read']]) {
    const checkout = path.join(base, folder)
    fs.mkdirSync(checkout, { recursive: true })
    const profile = fs.mkdtempSync(path.join(checkout, 'universal-'))
    const env = launchEnvironment(checkout, profile, true, source, home)
    assert.equal(env.UNRELATED, undefined)
    execFileSync(process.execPath, [...sqlite, '-e', '(' + session.toString() + ')()', mode, checkout, data], {
      cwd: path.resolve(__dirname, '..'), env, timeout: 30000, stdio: 'pipe'
    })
    fs.rmSync(profile, { recursive: true, force: true })
    assert.equal(fs.existsSync(profile), false)
    assert.ok(fs.statSync(catalogDirectory(data)).isDirectory())
  }
})
