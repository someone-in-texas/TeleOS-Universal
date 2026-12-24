'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { execFile, spawnSync } = require('node:child_process')
const { bluetoothSettings, linuxSettings, bridge, exchange } = require('../src/host/bluetooth.cjs')
const { PairedControllers } = require('../src/input/paired.cjs')
const { scratch } = require('../tools/scratch.cjs')

const key = '020000000001'
const path = '/org/bluez/hci0/dev_02_00_00_00_00_01'
const entry = 'P ' + key + ' 000508 1 506164'
const encode = rows => Buffer.from(['B1', ...rows, 'END', ''].join('\n'))
const request = new AbortController().signal

test('PAD-11 private protocol allows specific actions for each OS and handles Windows line endings', async () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    const identity = platform === 'linux' ? path : key
    const commands = []
    const adapter = bridge(platform, async (command, signal) => {
      assert.equal(signal, request)
      commands.push(command)
      const data = command === 'B1 list\n' ? encode([entry.replace(key, identity)]) :
        encode([command === 'B1 find\n' ? 'DONE' : 'OK'])
      return platform === 'win32' ? Buffer.from(data.toString().replaceAll('\n', '\r\n')) : data
    })
    const [pad] = await adapter.list(request)
    assert.deepEqual(pad, { key: identity, name: 'Pad', connected: true, classOfDevice: 0x508, paired: true })
    if (platform === 'win32') assert.equal(adapter.change, undefined)
    else {
      assert.equal(await adapter.change(pad, request), true)
      assert.equal(commands.at(-1), 'B1 set ' + identity + ' 000508 1\n')
      for (const change of [{ key: 'other' }, { key: identity + '\n' }, { connected: 1 }, { classOfDevice: 0x544 }]) {
        await assert.rejects(adapter.change({ ...pad, ...change }, request))
      }
      assert.equal(commands.length, 2)
    }
    if (platform === 'darwin') {
      await adapter.search(request)
      assert.equal(commands.at(-1), 'B1 find\n')
    } else assert.equal(adapter.search, undefined)
  }
})

test('PAD-11 refuse partial, malformed, duplicated and unrelated controller records', async () => {
  const valid = encode([entry])
  for (const data of [null, 'B1\nEND\n', valid.subarray(0, -1), valid.subarray(3), Buffer.concat([valid, valid]),
    Buffer.alloc(74000), encode([entry, entry]), encode([entry + '0']), encode([entry + '\r']),
    encode([entry + 'FF']), encode([entry.replace('0508', '0544')]), encode([entry.replace(key, path)]),
    encode([entry.replace(key, key.slice(1))]), encode([entry + 'AB'.repeat(1024)]),
    encode(Array.from({ length: 33 }, (_, i) => entry.replace(key, String(i).padStart(12, '0'))))]) {
    await assert.rejects(bridge('darwin', () => data).list(request))
  }
  for (const value of [entry, 'OK', 'DONE', entry.replace(key, path + '/child'),
    entry.replace(key, path.replace('hci0', 'hciA'))]) {
    await assert.rejects(bridge('linux', () => encode([value])).list(request))
  }
  const pad = { key, classOfDevice: 0x0504, connected: false }
  for (const reply of [[], ['OK', 'OK'], ['ok'], ['DONE'], ['OK ']]) {
    await assert.rejects(bridge('darwin', () => encode(reply)).change(pad, request))
  }
  assert.equal(await bridge('darwin', () => encode(['UNCHANGED'])).change(pad, request), false)
  await assert.rejects(bridge('darwin', () => encode(['OK'])).search(request))
})

test('PAD-11 use a pipe with a synthetic child and stop on panel change without exposing errors', async () => {
  const { temp } = scratch()
  let runs = 0
  const ready = Promise.withResolvers(), closed = Promise.withResolvers()
  const invoke = exchange(() => process.execPath, temp, (program, args, options, done) => {
    assert.deepEqual(args, [])
    assert.equal(options.cwd, temp)
    assert.equal(options.env.HOME, undefined)
    assert.ok(!options.shell)
    const source = String.raw`
      let input = ''
      process.stdin.setEncoding('utf8').on('data', data => {
        input += data
        if (input === 'B1 find\n') process.stdout.write('B1\n')
      }).on('end', () => {
        if (input === 'B1 list\n') process.stdout.write('B1\nP 020000000001 000508 1 506164\nEND\n')
        else if (input === 'B1 find\n') process.stdout.write('DONE\nEND\n')
        else { process.stderr.write('private error'); process.exitCode = 1 }
      })
    `
    const search = ++runs === 3
    const child = execFile(program, ['-e', source], options, (error, stdout) => {
      done(error, stdout)
      if (search) closed.resolve({ error, stdout })
    })
    if (search) child.stdout.once('data', () => ready.resolve(true))
    return child
  })
  const adapter = bridge('darwin', invoke)
  const pads = new PairedControllers(adapter, () => {})
  pads.sync({ key: 'paired' })
  await pads.refresh()
  assert.deepEqual(pads.rows().map(row => row.label), ['Pad'])
  assert.doesNotMatch(JSON.stringify(pads.rows()), /020000000001/)
  await assert.rejects(adapter.change({ key, classOfDevice: 0x508, connected: true }, request),
    error => error.message === 'Bluetooth service unavailable')
  pads.sync({ key: 'controllers' })
  const search = pads.discover()
  // Measure graceful shutdown after the synthetic helper reads the
  // search request. Starting Node can itself exceed the grace period.
  assert.equal(await Promise.race([ready.promise, closed.promise]), true)
  pads.close()
  await search
  assert.deepEqual(await closed.promise, { error: null, stdout: encode(['DONE']) })
  await assert.rejects(adapter.list(AbortSignal.abort()))
  assert.equal(runs, 3)
})

test('PAD-11 cancel a search during startup and enforce the 400 ms shutdown limit', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stopped = []
  const invoke = exchange(() => 'synthetic', scratch().temp, (_, args, options, done) => {
    const stdin = Object.assign(new EventEmitter(), {
      write(command) { assert.equal(command, 'B1 find\n') },
      end() { stopped.push('EOF') }
    })
    return { stdin, kill(signal) { stopped.push(signal); done(new Error('interrupted')) } }
  })
  const controller = new AbortController()
  const search = bridge('darwin', invoke).search(controller.signal)
  controller.abort()
  t.mock.timers.tick(399)
  assert.deepEqual(stopped, ['EOF'])
  t.mock.timers.tick(1)
  await assert.rejects(search, /Bluetooth service unavailable/)
  assert.deepEqual(stopped, ['EOF', 'SIGKILL'])
})

test('HOST-02 settings use only fixed OS panels and an available Linux tool', async () => {
  for (const [platform, url] of [['darwin', 'x-apple.systempreferences:com.apple.BluetoothSettings'],
    ['win32', 'ms-settings:bluetooth']]) {
    const opened = []
    const settings = bluetoothSettings(platform, target => opened.push(target), assert.fail)
    assert.equal(await settings(AbortSignal.abort()), false)
    assert.equal(await settings(request), true)
    assert.deepEqual(opened, [url])
  }
  assert.deepEqual(linuxSettings('Plasma:KDE', () => true), ['/usr/bin/systemsettings', 'kcm_bluetooth'])
  assert.deepEqual(linuxSettings('GNOME', () => true), ['/usr/bin/gnome-control-center', 'bluetooth'])
  assert.equal(await bluetoothSettings('linux', assert.fail, assert.fail, () => false)(request), false)
  let detached = 0
  for (const ok of [false, true]) {
    const settings = bluetoothSettings('linux', assert.fail, (file, args, options) => {
      assert.equal(file, '/usr/bin/blueman-manager')
      assert.deepEqual(args, [])
      assert.equal(options.cwd, '/')
      assert.equal(options.shell, undefined)
      assert.equal(options.env.PATH, '/usr/bin:/bin')
      const child = new EventEmitter()
      child.unref = () => detached++
      queueMicrotask(() => child.emit(ok ? 'spawn' : 'error'))
      return child
    }, file => file.endsWith('blueman-manager'))
    assert.equal(await settings(request), ok)
  }
  assert.equal(detached, 1)
})

test('PAD-11 no Bluetooth helper in smoke, probe or console without real controllers', () => {
  for (const args of [['--smoke', '--console'], ['--play'], [], ['--console']]) {
    const result = spawnSync(process.execPath, ['tools/run.cjs', ...args, '--bluetooth', 'invalid'],
      { timeout: 3000, encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Usage: node tools\/run/)
  }
})
