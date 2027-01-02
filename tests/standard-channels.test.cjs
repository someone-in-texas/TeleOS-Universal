'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { standardLaunch, standardChannels } = require('../tools/standard-channels.cjs')
const { prepareReader, sourceReader } = require('../src/host/source-channels.cjs')
const { channelService } = require('../src/host/channels.cjs')
const { validate, host } = require('../tools/targets.cjs')
const { header } = require('./system-fixture.cjs')
const { command, python } = require('./build-command.cjs')
const { scratch } = require('../tools/scratch.cjs')
const hash = data => createHash('sha256').update(data).digest('hex')

function location(t) {
  const parent = fs.mkdtempSync(path.join(scratch().temp, 'standard-channels-'))
  t.after(() => fs.rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return parent
}

test('standard helper selection is confined to interactive native Windows and Linux desktops', () => {
  for (const target of validate()) {
    const options = { consoleMode: true, nativeArch: target.arch }
    assert.equal(standardLaunch(target, options), target.platform !== 'darwin')
    assert.equal(standardLaunch(target, { ...options, bundle: 'official' }), target.platform !== 'darwin')
    for (const change of [{ consoleMode: false }, { boot: true }, { smoke: true }, { orbit: true },
      { channelBuild: 'explicit' }, { minimal: true }, { selection: { name: 'minimal' } }, { bundle: 'bench' },
      { nativeArch: target.arch === 'arm64' ? 'x64' : 'arm64' }]) {
      assert.equal(standardLaunch(target, { ...options, ...change }), false)
    }
  }
})

test('the launcher verifies a fresh native identity and never searches for a replacement', () => {
  for (const target of validate().filter(t => t.support === 'primary')) {
    const channel = hash(target.id)
    const checks = [], warnings = []
    const opts = { build: () => ({ target: target.id, channel }), verify: (...args) => checks.push(args),
      reader: assert.fail, warn: text => warnings.push(text) }
    const select = changes => standardChannels('root', target, 'temporary', { ...opts, ...changes })
    assert.equal(select({}), '--channels=' + channel)
    assert.deepEqual(checks, [['root', channel]])
    assert.equal(warnings.length, 0)
    for (const change of [{ verify: () => { throw new Error('changed') } },
      { build: () => ({ target: 'elsewhere', channel }) }, { build: () => ({ target: target.id, channel, extra: true }) },
      { build: () => { throw new Error('private error') } }]) {
      assert.equal(select(change), undefined)
      assert.match(warnings.at(-1), /checks are unavailable/)
      assert.doesNotMatch(warnings.at(-1), /private error/)
    }
    assert.equal(warnings.length, 4)
    assert.deepEqual(checks, [['root', channel]])
  }
})

test('without a compiler, bind one read-only interpreter and script to this session', t => {
  const parent = location(t)
  for (const target of validate().filter(t => t.support === 'primary')) {
    const base = path.join(parent, target.id)
    const root = path.join(base, 'trusted')
    const scratch = path.join(base, 'temp')
    const interpreter = path.join(base, target.platform === 'linux' ? 'python3.11' : 'python.exe')
    const source = path.join(root, 'native/read_channels.py')
    fs.mkdirSync(path.dirname(source), { recursive: true })
    fs.mkdirSync(scratch)
    fs.writeFileSync(interpreter, header(target), { mode: 0o700 })
    fs.writeFileSync(source, 'inert')
    const plan = { target: target.id, interpreter, source: hash('inert') }
    const warnings = []
    for (const edit of [{ target: 'other' }, { interpreter: 'python3' }, { source: hash('changed') },
      { interpreter: path.join(root, 'python3') }, { command: 'other' }]) {
      assert.throws(() => prepareReader(root, scratch, { ...plan, ...edit }, target))
    }
    assert.deepEqual(fs.readdirSync(scratch), [])
    if (process.platform !== 'win32') {
      for (const mode of [0o720, 0o702]) {
        fs.chmodSync(interpreter, mode)
        assert.throws(() => prepareReader(root, scratch, plan, target), /verify the local update source reader/)
        assert.deepEqual(fs.readdirSync(scratch), [])
      }
      fs.chmodSync(interpreter, 0o700)
    }
    const flag = standardChannels(root, target, scratch,
      { build: () => plan, verify: assert.fail, warn: text => warnings.push(text) })
    assert.match(flag, /^--channel-reader=[a-f0-9]{64}$/)
    assert.match(warnings[0], /read-only/)
    const id = flag.split('=')[1]
    const descriptor = path.join(scratch, 'channel-reader.json')
    assert.equal(hash(fs.readFileSync(descriptor)), id)
    assert.throws(() => prepareReader(root, scratch, plan, target))
    assert.throws(() => sourceReader(root, scratch, hash('different')))
    if (host().id === target.id) {
      const service = sourceReader(root, scratch, id)
      assert.deepEqual(Object.keys(service).sort(), ['close', 'read', 'readOnly', 'scan'])
      service.close()
    }
    fs.appendFileSync(source, 'changed')
    assert.throws(() => sourceReader(root, scratch, id))
    fs.writeFileSync(source, 'inert')
    fs.appendFileSync(interpreter, 'changed')
    assert.throws(() => sourceReader(root, scratch, id))
    fs.appendFileSync(descriptor, 'changed')
    assert.throws(() => sourceReader(root, scratch, id))
  }
})

test('a read-only service cannot mark, adopt, exchange or settle folders, or assume a source on failure', t => {
  const base = location(t)
  const service = channelService(() => { throw new Error('changed executable') }, base,
    { desktop: true, readScript: 'inert' })
  assert.deepEqual(Object.keys(service).sort(), ['close', 'read', 'readOnly', 'scan'])
  assert.equal(service.readOnly, true)
  assert.throws(() => service.read(base), /changed executable/)
  assert.throws(() => service.scan([base]), /changed executable/)
  service.close()
  assert.throws(() => service.read(base))
  assert.deepEqual(fs.readdirSync(base), [])
})

function interpreter() {
  const result = python('-c', ['import json, pathlib, sys; print(json.dumps(str(pathlib.Path(sys.executable).resolve())))'])
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}

const root = path.resolve(__dirname, '..')
const script = fs.readFileSync(path.join(root, 'native/read_channels.py'), 'utf8')

test('the real isolated reader pipe handles repeated bounded UTF-16 batches with simulated markers', t => {
  const base = location(t)
  const fixture = [
    '__name__ = "fixture"', script, 'assert sys.flags.isolated and sys.flags.no_site and sys.dont_write_bytecode',
    'assert sys.argv[1:] == ["read-stream"]',
    'stream(sys.stdin.buffer, sys.stdout.buffer, lambda folder: folder[-1].encode("ascii"))'
  ].join('\n')
  const pipe = require('../src/host/channel-reader.cjs').reader(interpreter(), base, ['-I', '-B', '-S', '-c', fixture])
  try {
    const folders = [...'DPR?RD'].map(label => 'C:\\' + '🎮'.repeat(1998) + label)
    assert.equal(pipe.read(folders), 'DPR?RD')
    assert.equal(pipe.read(folders.reverse()), 'DR?RPD')
    assert.equal(pipe.read(['D:\\Reader P']), 'P')
  } finally { pipe.close() }
  assert.deepEqual(fs.readdirSync(base), [])
})

if (process.platform !== 'win32') {
  test('the isolated POSIX reader checks the passed directories and rejects ambiguous simulated xattrs', t => {
    const base = location(t)
    const folders = [...'DPR?'.repeat(5)].map((label, index) => path.join(base, label + index))
    for (const folder of folders) fs.mkdirSync(folder)
    const markers = folders.map(folder => [String(fs.statSync(folder, { bigint: true }).ino), path.basename(folder)[0]])
    const program = [
      '__name__ = "fixture"', script, 'sys.platform = "linux"',
      'markers = ' + JSON.stringify(Object.fromEntries(markers)),
      'def attribute(fd, key):',
      '    tag = markers[str(os.fstat(fd).st_ino)]',
      '    if tag == "?" or (tag == "P" and key == "user." + SHOP) or (tag == "R" and key == "user." + PROJECT):',
      '        return b""',
      '    raise OSError(errno.ENODATA, "absent")',
      'os.getxattr = attribute',
      'main(sys.argv[1:])'
    ].join('\n')
    const binary = interpreter()
    const service = channelService(() => binary, base, { desktop: true, readScript: program })
    try {
      const [a, b, c, d] = folders
      assert.deepEqual([a, b, c].map(folder => service.read(folder)), ['direct', 'pinned', 'repository'])
      assert.throws(() => service.read(d))
      const result = service.scan(folders)
      assert.equal(result.size, 15)
      assert.equal(result.has(d), false)
      assert.equal(result.get(folders[18]), 'repository')
      for (const folder of folders) assert.deepEqual(fs.readdirSync(folder), [])
    } finally { service.close() }
  })
}

if (host().support === 'primary') {
  test('the checkout fallback reads this native host without a compiler or a stored marker decision', t => {
    const base = location(t)
    const folder = path.join(base, 'Game 🎮')
    fs.mkdirSync(folder)
    const plan = { target: host().id, interpreter: interpreter(), source: hash(script) }
    if (process.platform === 'linux') {
      // A shared runner can install its Python tool cache with group write access.
      // Prove that it is refused, then exercise a real, independently checked system Python.
      const file = fs.statSync(plan.interpreter)
      if ((file.mode & 0o022) || (file.uid !== 0 && file.uid !== process.getuid())) {
        assert.throws(() => prepareReader(root, base, plan), /verify the local update source reader/)
        assert.ok(!fs.existsSync(path.join(base, 'channel-reader.json')))
        plan.interpreter = fs.realpathSync('/usr/bin/python3')
      }
    }
    const id = prepareReader(root, base, plan)
    const service = sourceReader(root, base, id)
    try {
      assert.equal(service.read(folder), 'direct')
      assert.deepEqual(service.scan([folder]), new Map([[folder, 'direct']]))
      fs.mkdirSync(path.join(folder, '.git'))
      assert.throws(() => service.read(folder))
      assert.equal(service.scan([folder]).size, 0)
    } finally { service.close() }
  })
}

test('invalid helper combinations stop before preparing a console', () => {
  for (const args of [['--no-channels'], ['--console', '--smoke', '--no-channels'],
    ['--console', '--no-channels', '--no-channels'], ['--console', '--channel-reader=other']]) {
    const result = command(process.execPath, ['tools/run.cjs', ...args])
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /Usage: node tools\/run.cjs/)
  }
})

test('offline channel build and read-only protocol fixtures', () => {
  const result = python('tests/standard_channels.py')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /Ran [1-9]\d* tests/)
})
