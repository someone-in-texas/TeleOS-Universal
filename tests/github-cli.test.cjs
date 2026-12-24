'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')
const { cliOptions, developerLogin, GitHubAccess } = require('../src/host/github-cli.cjs')

const source = 'https://github.com/example/one'
const signal = new AbortController().signal
const request = {
  protocol: 'https:', hostname: 'api.github.com', port: 443, method: 'GET', path: '/repos/example/one',
  agent: false, rejectUnauthorized: true, signal,
  headers: { 'X-GitHub-Api-Version': '2026-03-10', Accept: 'application/vnd.github+json' }
}

function fixture(t) {
  const home = fs.mkdtempSync(path.join(scratch().temp, 'mock CLI '))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const exe = path.join(home, process.platform === 'win32' ? 'gh.exe' : 'gh')
  const config = path.join(home, 'CLI config')
  fs.writeFileSync(exe, 'inert fixture', { mode: 0o700 })
  fs.mkdirSync(config, { mode: 0o700 })
  const flags = ['--github-cli', exe, config]
  const args = ['--console', ...flags, '--theme']
  const env = { TELEOS_GITHUB_CLI: cliOptions(args) }
  assert.deepEqual(args, ['--console', '--theme'])
  return { flags, exe, config, home, env }
}

test('UPD-02 only an explicit interactive launch supplies a CLI and configuration folder', t => {
  const { flags, exe, config, home, env } = fixture(t)
  assert.equal(cliOptions(['--console']), undefined)
  assert.equal(developerLogin({}, true, home), undefined)
  assert.equal(developerLogin(env, false, home, assert.fail), undefined)
  assert.deepEqual(env, {})
  for (const args of [flags, ['--console', ...flags, ...flags], ['--console', ...flags.slice(0, 2)],
    ['--console', flags[0], exe, 'relative'], ['--console', flags[0], 'gh', config],
    ['--console', flags[0], exe + '.cmd', config], ['--console', flags[0], exe, config + '\n'],
    ...['--smoke', '--play', '--snapshot', '--storage'].map(mode => ['--console', mode, ...flags])]) {
    assert.throws(() => cliOptions(args), /access is unavailable/)
  }
  const invalid = { TELEOS_GITHUB_CLI: 'invalid' }
  assert.throws(() => developerLogin(invalid, true, home), /Check the GitHub CLI/)
  assert.deepEqual(invalid, {})
})

test('UPD-02 one fixed CLI command, private pipes, bounded output and a minimal environment', async t => {
  const { home, env, exe, config } = fixture(t)
  const output = Buffer.from('synthetic\r\n'), diagnostic = Buffer.from('internal')
  const calls = []
  let closed = 0
  const login = developerLogin(env, true, home, (program, args, options, callback) => {
    calls.push({ program, args, options })
    queueMicrotask(() => callback(null, output, diagnostic))
    return { stdin: { end() { closed++ } } }
  })
  assert.deepEqual(env, {})
  assert.equal(calls.length, 0)
  assert.equal(login.approval, undefined)
  await login.enable(signal)
  assert.equal(closed, 1)
  assert.ok(output.every(c => !c) && diagnostic.every(c => !c))
  assert.equal(calls[0].program, fs.realpathSync.native(exe))
  assert.deepEqual(calls[0].args, ['auth', 'token', '--hostname', 'github.com'])
  const { options } = calls[0]
  assert.equal(options.cwd, home)
  assert.equal(options.shell, false)
  assert.equal(options.timeout, 20000)
  assert.equal(options.maxBuffer, 4096)
  assert.equal(options.env.GH_CONFIG_DIR, fs.realpathSync.native(config))
  assert.equal(options.env.HOME, home)
  for (const name of ['GH_PROMPT_DISABLED', 'GH_NO_UPDATE_NOTIFIER', 'GH_NO_EXTENSION_UPDATE_NOTIFIER']) {
    assert.equal(options.env[name], '1')
  }
  for (const name of ['PATH', 'NODE_OPTIONS', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_HOST', 'HTTPS_PROXY']) {
    assert.equal(options.env[name], undefined)
  }
  assert.equal(JSON.stringify(login), '{}')
  login.disable()
  assert.equal(login.approval, undefined)
})

test('UPD-02 do not run a changed executable or switch configuration folders after launch', async t => {
  for (const change of ['program', 'config']) {
    const { home, env, exe, config } = fixture(t)
    let called = false
    const login = developerLogin(env, true, home, () => { called = true; throw new Error('unexpected invocation') })
    if (change === 'program') fs.appendFileSync(exe, 'changed')
    else {
      fs.renameSync(config, config + ' previous')
      fs.mkdirSync(config, { mode: 0o700 })
    }
    await assert.rejects(login.enable(signal), /access is unavailable/)
    assert.equal(called, false)
    assert.equal(login.approval, undefined)
  }
})

test('UPD-10 reject malformed CLI replies and suppress private error details', async t => {
  for (const content of ['', '\n', 'a b', 'a\rb', 'a\nb', 'a\n\n', 'a\0', '\u007f', '🌊', 'a'.repeat(4097)]) {
    const output = Buffer.from(content)
    const login = new GitHubAccess(() => output, assert.fail)
    await assert.rejects(login.enable(signal), /access is unavailable/)
    assert.equal(login.approval, undefined)
    assert.ok(output.every(c => !c))
  }
  const { env, home } = fixture(t)
  const message = 'synthetic private output'
  const bytes = Buffer.from(message), diagnostic = Buffer.from(message)
  const broken = developerLogin(env, true, home, (program, args, opts, callback) => {
    queueMicrotask(() => callback(new Error(message), bytes, diagnostic))
    return {}
  })
  await assert.rejects(broken.enable(signal), error => !String(error.stack).includes(message) && !error.cause)
  assert.ok(bytes.every(c => !c) && diagnostic.every(c => !c))
})

test('UPD-02 revocation, cancellation and a new approval invalidate previous login attempts', async () => {
  const wait = []
  const login = new GitHubAccess(() => new Promise(resolve => wait.push(resolve)), assert.fail)
  const first = login.enable(signal)
  const stop = new AbortController()
  const second = login.enable(stop.signal)
  stop.abort()
  const third = login.enable(signal)
  const output = wait.map(() => Buffer.from('fixture'))
  wait.forEach((finish, i) => finish(output[i]))
  const results = await Promise.allSettled([first, second, third])
  assert.deepEqual(results.map(x => x.status), ['rejected', 'rejected', 'fulfilled'])
  const prior = login.approval
  assert.equal(prior.aborted, false)
  login.disable()
  assert.ok(prior.aborted)
  const fourth = login.enable(signal)
  login.disable()
  wait.at(-1)(Buffer.from('fixture'))
  await assert.rejects(fourth)
  assert.ok(output.every(bytes => bytes.every(c => !c)))
  await assert.rejects(login.withRepository(source, prior, signal, assert.fail))
  await assert.rejects(login.withRepository(source, undefined, signal, assert.fail))
  assert.equal(wait.length, 4)
})

test('UPD-10 grant one API reader for one repository and drop it on completion or Stop', async () => {
  const output = [], sent = []
  const login = new GitHubAccess(() => {
    const bytes = Buffer.from('fixture-' + output.length + '\n')
    output.push(bytes)
    return bytes
  }, options => sent.push(options))
  await login.enable(signal)
  const approval = login.approval
  let stale
  await login.withRepository(source, approval, signal, (send, active) => {
    stale = send
    assert.equal(active.aborted, false)
    for (const invalid of [{ method: 'POST' }, { hostname: 'raw.githubusercontent.com' }, { protocol: 'http:' },
      { hostname: 'elsewhere.invalid' }, { port: 80 }, { rejectUnauthorized: false }, { agent: true },
      { path: '/repos/example/one-two' }, { path: '/repos/example/one/../two' }, { path: '/repos/example/one/%2E%2E/two' },
      { path: '/user' }]) {
      assert.throws(() => send({ ...request, ...invalid }))
    }
    send({ ...request, headers: { ...request.headers, Host: 'elsewhere.invalid' }, socketPath: '/unused' })
    send({ ...request, path: '/repos/example/one/git/ref/heads/main' })
    assert.ok(sent.every(x => !x.signal.aborted))
  })
  assert.equal(output.length, 2)
  assert.equal(sent.length, 2)
  assert.ok(sent.every(x => x.signal.aborted && x.headers.Authorization === 'Bearer fixture-1' &&
    !x.socketPath && !x.headers.Host && x.hostname === 'api.github.com'))
  assert.ok(output.every(bytes => bytes.every(c => !c)))
  assert.throws(() => stale(request))
  const controller = new AbortController()
  await assert.rejects(login.withRepository(source, approval, controller.signal, send => {
    controller.abort()
    send(request)
  }))
  await assert.rejects(login.withRepository(source, approval, signal, send => {
    login.disable()
    send(request)
  }))
  assert.equal(sent.length, 2)
  assert.ok(output.every(bytes => bytes.every(c => !c)))
  assert.equal(request.headers.Authorization, undefined)
})
