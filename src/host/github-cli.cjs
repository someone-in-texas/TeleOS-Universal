'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { execFile } = require('node:child_process')
const https = require('node:https')
const { githubSource } = require('../packages/identity.cjs')

const unavailable = 'GitHub CLI access is unavailable. Check your github.com login or turn access off.'
const windows = process.platform === 'win32'
const readers = new WeakMap()

// A renderer-provided flag, a stored declaration or an arbitrary injected
// transport cannot promote a read to authenticated access.
function signedReader(send, source) {
  const grant = readers.get(send)
  if (!grant) return false
  check(grant.source === source && !grant.signal.aborted)
  return true
}

function check(condition) {
  if (!condition) throw new Error(unavailable)
}

// The developer chooses both locations before launch. Do not search the
// game, current directory, PATH, user home or any system credential store.
function location(value, program) {
  check(typeof value === 'string' && path.isAbsolute(value) && !/[\0-\x1f\x7f]/.test(value))
  if (windows) check(/^[a-z]:\\/i.test(value) && !value.slice(2).includes(':'))
  if (program) check(path.basename(value) === (windows ? 'gh.exe' : 'gh'))
  return value
}

function cliOptions(args) {
  const index = args.indexOf('--github-cli')
  if (index === -1) return
  check(args.includes('--console') && !args.some(arg => ['--smoke', '--play', '--storage', '--snapshot'].includes(arg)) &&
    args.lastIndexOf('--github-cli') === index)
  const [, executable, config] = args.splice(index, 3)
  return JSON.stringify([location(executable, true), location(config, false)])
}

function snapshot(value, program) {
  const name = location(fs.realpathSync.native(location(value, program)), program)
  const stat = fs.lstatSync(name, { bigint: true })
  check(program ? stat.isFile() : stat.isDirectory())
  if (!windows) {
    check((stat.uid === 0n || stat.uid === BigInt(process.getuid())) && !(stat.mode & 0o022n))
    if (program) fs.accessSync(name, fs.constants.X_OK)
  }
  const identity = [name, stat.dev, stat.ino]
  if (program) identity.push(stat.ctimeNs, stat.mtimeNs, stat.size)
  return { name, stamp: identity.join('\0') }
}

function cliReader(executable, config, home, exec = execFile) {
  const program = snapshot(executable, true)
  const settings = snapshot(config, false)
  const env = {
    GH_CONFIG_DIR: settings.name, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1',
    GH_NO_EXTENSION_UPDATE_NOTIFIER: '1', GH_NO_COLOR: '1', HOME: home, USERPROFILE: home,
    TMPDIR: home, TMP: home, TEMP: home, XDG_CACHE_HOME: home, XDG_CONFIG_HOME: home, APPDATA: home, LOCALAPPDATA: home
  }
  for (const key of ['SystemRoot', 'WINDIR', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return signal => new Promise((resolve, reject) => {
    const failed = () => reject(new Error(unavailable))
    try {
      signal.throwIfAborted()
      check(program.stamp === snapshot(executable, true).stamp && settings.stamp === snapshot(config, false).stamp)
      const child = exec(program.name, ['auth', 'token', '--hostname', 'github.com'], {
        cwd: home, env, windowsHide: true, shell: false, timeout: 20000, killSignal: 'SIGKILL',
        maxBuffer: 4096, encoding: 'buffer', signal
      }, (error, output, diagnostics) => {
        if (Buffer.isBuffer(diagnostics)) diagnostics.fill(0)
        if (!error && !signal.aborted && Buffer.isBuffer(output)) return resolve(output)
        if (Buffer.isBuffer(output)) output.fill(0)
        failed()
      })
      child.stdin?.end()
    } catch { failed() }
  })
}

async function temporary(read, signal, use) {
  let bytes
  try {
    signal.throwIfAborted()
    bytes = await read(signal)
    signal.throwIfAborted()
    check(Buffer.isBuffer(bytes) && bytes.length <= 4096)
    let end = bytes.length
    if (bytes[end - 1] === 10) {
      end--
      if (bytes[end - 1] === 13) end--
    }
    const value = bytes.subarray(0, end)
    check(value.length && value.every(c => c > 32 && c < 127))
    return await use(value)
  } catch {
    throw new Error(unavailable)
  } finally {
    if (Buffer.isBuffer(bytes)) bytes.fill(0)
  }
}

// An approval is specific to this session. Keep the credential inside the
// main process for one operation and allow only the reviewed API endpoint.
class GitHubAccess {
  #read
  #request
  #session
  #opening

  constructor(read, request = https.request) {
    this.#read = read
    this.#request = request
  }

  get approval() { return this.#session?.signal }

  async enable(signal) {
    this.disable()
    const opening = this.#opening = new AbortController()
    const current = AbortSignal.any([opening.signal, signal])
    try {
      await temporary(this.#read, current, () => {})
      current.throwIfAborted()
      this.#session = opening
    } finally {
      if (this.#opening === opening) this.#opening = undefined
    }
  }

  disable() {
    const prior = this.#session || this.#opening
    this.#opening = undefined
    this.#session = undefined
    prior?.abort()
  }

  async withRepository(source, approval, cancellation, run) {
    const target = githubSource(source)
    check(approval && approval === this.approval && source === target.url)
    const scope = new AbortController()
    const signal = AbortSignal.any([approval, cancellation, scope.signal])
    const prefix = '/repos/' + target.slug
    try {
      return await temporary(this.#read, signal, async bytes => {
        const send = (options, done) => {
          signal.throwIfAborted()
          check(options.hostname === 'api.github.com' && options.port === 443 && options.protocol === 'https:' &&
            options.method === 'GET' && options.agent === false && options.rejectUnauthorized === true &&
            (options.path === prefix || options.path.startsWith(prefix + '/')) &&
            !/[\x00-\x20\\#]/.test(options.path) &&
            !decodeURIComponent(options.path.split('?')[0]).split(/[\\/]/).includes('..'))
          const headers = options.headers
          return this.#request({
            protocol: 'https:', hostname: 'api.github.com', port: 443, method: 'GET', path: options.path,
            signal: AbortSignal.any([options.signal, signal]), agent: false, rejectUnauthorized: true,
            maxHeaderSize: 16384,
            headers: {
              'User-Agent': 'TeleOS-Universal', 'X-GitHub-Api-Version': headers['X-GitHub-Api-Version'],
              Accept: headers.Accept, 'Accept-Encoding': 'identity', Authorization: 'Bearer ' + bytes.toString('ascii')
            }
          }, done)
        }
        readers.set(send, { source, signal })
        const result = await run(send, signal)
        signal.throwIfAborted()
        return result
      })
    } finally {
      scope.abort()
    }
  }
}

function developerLogin(env, enabled, home, exec) {
  const value = env.TELEOS_GITHUB_CLI
  delete env.TELEOS_GITHUB_CLI
  if (enabled && value) {
    try {
      const paths = JSON.parse(value)
      check(Array.isArray(paths) && paths.length === 2)
      return new GitHubAccess(cliReader(paths[0], paths[1], home, exec))
    } catch { throw new Error('Check the GitHub CLI executable and configuration directory.') }
  }
}

module.exports = { cliOptions, developerLogin, GitHubAccess, signedReader }
