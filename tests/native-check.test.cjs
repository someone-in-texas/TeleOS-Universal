'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')
const { targets } = require('../targets.json')
const { plan, matching, version, revision, records, collect, save } = require('../tools/native-check.cjs')

test('desktop plans use exactly the requested native target with temporary profiles and no hardware helpers', () => {
  for (const { id, arch } of targets) {
    for (const args of [[], ['--bundle', 'official'], ['--bundle', 'bench']]) {
      const preview = plan(['--plan', id, ...args])
      const run = plan(['--native', id, ...args])
      assert.equal(run.official, !args.includes('bench'))
      assert.deepEqual(run.steps, preview.steps)
      assert.deepEqual(plan(['--virtualized', id, ...args]).steps, preview.steps)
      assert.deepEqual(plan(['--emulated', id, ...args]).steps, preview.steps)
      assert.equal(run.steps.length, 4)
      for (const [i, flag] of ['--built', '--play', '--storage', '--console'].entries()) {
        assert.deepEqual(run.steps[i].args, ['tools/run.cjs', '--smoke', flag, ...(i ? args : []), id])
      }
    }
    const arm = arch === 'arm64'
    for (const machine of arm ? ['arm64', 'aarch64'] : ['AMD64', 'x86_64']) matching(id, id, machine)
    assert.throws(() => matching(id, id, arm ? 'AMD64' : 'aarch64'))
    assert.throws(() => matching(id, 'unsupported', arm ? 'arm64' : 'x86_64'))
  }
})

test('only named target, mode and official bundle choices are accepted', () => {
  for (const args of [[], ['windows-x64'], ['--native', 'windows-ia32'], ['--submit', 'windows-x64'],
    ['--plan', 'macos-arm64', '--bundle', 'custom'], ['--native', 'macos-x64', '--snapshot'],
    ['--native', 'linux-x64', '--controllers', 'devices'], ['--plan', 'linux-x64', 'linux-arm64'],
    ['--emulated', '--native', 'linux-x64'], ['--emulated', 'linux-x64', '--virtualized']]) {
    assert.throws(() => plan(args))
  }
  assert.throws(() => collect(plan(['--plan', 'linux-arm64'])), /Use node/)
  assert.equal(version('6.12.117+deb13-cloud-arm64'), '6.12.117')
  assert.equal(version('6.11.0-custom.private'), '6.11.0')
  assert.equal(version('10.0.26100'), '10.0.26100')
  assert.equal(version('27.2.1'), '27.2.1')
  assert.throws(() => version('host123'))
})

test('native reports require clean primary files before and after the measurement', () => {
  const directory = fs.realpathSync(__dirname)
  const answers = {
    'rev-parse --show-toplevel': directory, 'status --porcelain --untracked-files=normal': '',
    'ls-files -v': 'H tracked', 'ls-files -- .local': '', 'check-ignore -- .local/': '.local/',
    'rev-parse --verify HEAD^{commit}': 'a'.repeat(40)
  }
  const git = (command, args, options) => {
    assert.equal(command, 'git')
    assert.equal(options.env.GIT_OPTIONAL_LOCKS, '0')
    assert.equal(options.env.GIT_ALLOW_PROTOCOL, '')
    const key = args.slice(args.lastIndexOf('-c') + 2).join(' ')
    assert.ok(Object.hasOwn(answers, key))
    return { status: 0, stdout: answers[key] + '\n' }
  }
  assert.equal(revision(directory, git), 'a'.repeat(40))
  for (const [key, value] of [['ls-files -v', 'S sparse'], ['ls-files -v', 'h hidden'],
    ['ls-files -- .local', '.local/one'], ['status --porcelain --untracked-files=normal', '?? draft'],
    ['check-ignore -- .local/', ''], ['rev-parse --verify HEAD^{commit}', 'HEAD']]) {
    const previous = answers[key]
    answers[key] = value
    assert.throws(() => revision(directory, git))
    answers[key] = previous
  }
  let before = true
  const head = () => {
    const result = before ? 'a' : 'b'
    before = false
    return result.repeat(40)
  }
  assert.throws(() => collect(plan(['--native', 'linux-arm64']), () => ({}), head, '6.10.4'), /changed/)
})

test('failed or duplicate child reports are rejected even if a success line was printed', () => {
  const [step, , store] = plan(['--plan', 'macos-arm64']).steps
  const line = 'TELEOS_SMOKE {"complete":true}\r\n'
  assert.deepEqual(records(step, { status: 0, stdout: 'local message\n' + line }), { complete: true })
  for (const result of [{ status: 1 }, { signal: 'SIGTERM' }, { error: new Error() },
    { stdout: '' }, { stdout: line + line }, { stdout: 'TELEOS_GAME {}' }, { stdout: 'TELEOS_SMOKE {broken' }]) {
    assert.throws(() => records(step, { status: 0, stdout: line, ...result }))
  }
  assert.throws(() => records(store, { status: 0, stdout: 'TELEOS_STORAGE {}\n'.repeat(2) }))
  assert.equal(records(store, { status: 0, stdout: 'TELEOS_STORAGE {}\n'.repeat(3) }).length, 3)
})

test('unexpected GPU exits survive a successful check without disclosing child details', t => {
  const { EventEmitter } = require('node:events')
  const { watchGraphics, graphicsWarning, progress } = require('../src/checks/progress.cjs')
  const app = new EventEmitter()
  const lines = []
  t.mock.method(console, 'log', line => lines.push(line))
  watchGraphics(app)
  const exit = (type, reason) => app.emit('child-process-gone', {}, { type, reason, name: 'private name' })
  exit('Utility', 'crashed')
  exit('GPU', 'clean-exit')
  assert.deepEqual(lines, [])
  progress('home')('capture')
  exit('GPU', 'abnormal-exit')
  assert.equal(lines.length, 2)
  assert.equal(lines[1], graphicsWarning)
  assert.doesNotMatch(graphicsWarning, /private/)
  const [step, , store, home] = plan(['--native', 'linux-x64']).steps
  const row = 'TELEOS_SMOKE {"complete":true}'
  const run = stdout => records(step, { status: 0, stdout })
  assert.deepEqual(run(row + '\r\n' + lines[1]), { complete: true, graphicsInterrupted: true })
  assert.deepEqual(run('prefix ' + lines[1] + '\n' + row), { complete: true })
  assert.deepEqual(run(lines[1] + ' private\n' + row), { complete: true })
  for (const invalid of ['null', '[]', 'false', '"text"']) {
    assert.throws(() => run('TELEOS_SMOKE ' + invalid), /Expected desktop check objects/)
  }
  const storage = records(store, { status: 0, stdout: lines[1] + '\n' + 'TELEOS_STORAGE {}\n'.repeat(3) })
  assert.ok(storage.every(item => item.graphicsInterrupted))
  assert.throws(() => records(home, { status: 1, stdout: [...lines, 'private'].join('\n') }), error => {
    assert.match(error.message, /Game capture\. Graphics process exited unexpectedly/)
    assert.doesNotMatch(error.message, /private/)
    return true
  })
})

test('SETUP-04 report unfinished Home signals under the original shared deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { checkHomeStart } = require('../src/checks/progress.cjs')
  const ok = Promise.resolve('private')
  await checkHomeStart([ok, ok, ok])
  const error = new Error('page failed')
  await assert.rejects(checkHomeStart([ok, Promise.reject(error), ok]), issue => issue === error)
  const stuck = new Promise(() => {})
  for (const [signals, pending] of [
    [[stuck, ok, ok], ' [waiting for page]'],
    [[ok, stuck, stuck], ' [waiting for toolbar] [waiting for renderer]']
  ]) {
    const result = checkHomeStart(signals)
    const late = assert.rejects(result, {message: 'Home did not start' + pending})
    await Promise.resolve()
    t.mock.timers.tick(14999)
    assert.equal(await Promise.race([result, 'waiting']), 'waiting')
    t.mock.timers.tick(1)
    await late
  }
})

test('desktop checks retain the initial failure when shutdown also fails', async t => {
  const { checkAndClose } = require('../src/checks/progress.cjs')
  const first = new Error('initial check')
  const second = new Error('private details')
  const logs = []
  t.mock.method(console, 'error', (...args) => logs.push(args))
  let calls = 0
  const close = async () => { calls++ }
  const failedClose = async () => { calls++; throw second }
  const fail = async () => { throw first }
  assert.equal(await checkAndClose(() => 42, close), 42)
  await assert.rejects(checkAndClose(() => 42, failedClose), error => error === second)
  await assert.rejects(checkAndClose(fail, close), error => error === first)
  await assert.rejects(checkAndClose(fail, failedClose), error => error === first)
  assert.equal(calls, 4)
  assert.deepEqual(logs, [['Desktop cleanup also failed']])
})

test('desktop failures report the last known stage without copying arbitrary child output', t => {
  const { progress } = require('../src/checks/progress.cjs')
  const lines = []
  t.mock.method(console, 'log', line => lines.push(line))
  const next = progress('game')
  next('load')
  next('render')
  assert.match(lines[1], /^Game check \+\d+\.\ds  Graphics and video$/)
  assert.throws(() => next('unknown'))
  const steps = plan(['--native', 'linux-x64']).steps
  const failed = step => records(step, {
    status: 1, stdout: [...lines, 'private message', 'Game check +8.4s  private title',
      'Console check +9.5s  Play Stats', 'Console check +9.6s  Settings with private details'].join('\r\n')
  })
  assert.throws(() => failed(steps[1]), error => {
    assert.match(error.message, /Last stage at \+\d+\.\ds was Graphics and video\./)
    assert.doesNotMatch(error.message, /private|Play Stats/)
    return true
  })
  assert.throws(() => failed(steps[3]), error => {
    assert.match(error.message, /Last stage at \+9\.5s was Play Stats\./)
    assert.doesNotMatch(error.message, /private|Graphics/)
    return true
  })
  for (const item of [steps[0], steps[2]]) {
    assert.throws(() => failed(item), /^Error: Check failed\. To diagnose locally run node /)
  }
})

test('each report has independent ignored storage and refuses a nested project', t => {
  const dir = fs.mkdtempSync(path.join(scratch().temp, 'results-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const first = save({ example: 1 }, dir)
  const second = save({ example: 2 }, dir)
  assert.notEqual(first, second)
  assert.equal(first.split(path.sep)[0], '.local')
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, first), 'utf8')), { example: 1 })
  fs.mkdirSync(path.join(dir, '.local', '.git'))
  assert.throws(() => save({}, dir))
})
