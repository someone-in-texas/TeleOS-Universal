'use strict'
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { verifyDependencies, host, select } = require('./targets.cjs')

const root = path.resolve(__dirname, '..')
const args = process.argv.slice(2)
const smoke = args.includes('--smoke')
const snapshot = args.includes('--snapshot')
const play = args.includes('--play')
const built = args.includes('--built') || play
let bundle
if (play && args.includes('--bundle')) {
  const index = args.indexOf('--bundle')
  bundle = args[index + 1]
  if (!bundle || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(bundle)) throw new Error('Invalid bundle label')
  args.splice(index, 2)
}
const targets = args.filter(s => !s.startsWith('--'))
const [requested] = targets
if (targets.length > 1 || new Set(args).size !== args.length ||
    args.some(a => a !== requested && !['--smoke', '--snapshot', '--built', '--play'].includes(a)) ||
    (snapshot && !smoke)) {
  throw new Error('Usage: node tools/run.cjs [--smoke] [--snapshot] [--built] [--play [--bundle label]] [target]')
}
verifyDependencies()
const target = requested ? select(requested) : host()
const machine = os.machine().toLowerCase()
const nativeArch = { amd64: 'x64', x86_64: 'x64', aarch64: 'arm64', arm64: 'arm64' }[machine]
if (target.id !== host().id || (smoke && nativeArch !== target.arch)) {
  throw new Error('Use native Node and a matching OS for this target. No emulated pass.')
}

const { local, temp, cache } = require('./scratch.cjs').scratch()
for (const key of Object.keys(process.env)) {
  if (/^(?:electron_override_dist_path|electron_install_(?:arch|platform)|(?:npm_config_)?electron_use_remote_checksums|npm_config_(?:arch|platform))$/i.test(key)) {
    throw new Error('Use the locked Electron runtime on the current native target without overrides')
  }
}
process.env.electron_config_cache = cache
process.env.TMPDIR = process.env.TEMP = process.env.TMP = temp
const appFolder = built ? require('./build.cjs').build(target, bundle) : root
const electron = require('electron')
const profile = fs.mkdtempSync(path.join(temp, 'universal-'))
const env = { TELEOS_PROBE_HOME: profile }
for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'COMSPEC', 'LANG', 'LC_ALL', 'DISPLAY', 'WAYLAND_DISPLAY',
  'XDG_RUNTIME_DIR', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_SESSION_TYPE', 'XDG_CURRENT_DESKTOP']) {
  if (process.env[key]) env[key] = process.env[key]
}
for (const key of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TMPDIR', 'TEMP', 'TMP',
  'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME']) env[key] = profile
const options = ['--user-data-dir=' + path.join(profile, 'chromium'), appFolder]
if (smoke) options.push('--smoke')
if (play) options.push('--play')
if (snapshot) options.push('--snapshot')
const child = spawn(electron, options, { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
let passed = false
const limit = smoke && setTimeout(() => child.kill('SIGKILL'), play ? 60000 : 30000)
const lines = require('node:readline').createInterface({ input: child.stdout })
lines.on('line', line => {
  console.log(line)
  if (play && line.startsWith('TELEOS_GAME ')) {
    const result = JSON.parse(line.slice('TELEOS_GAME '.length))
    passed = result.target === target.id && result.persistent === false && result.version === 1 &&
      result.isolated && result.lifecycle && result.log && result.mediaClock && result.offline && result.mode &&
      result.syntheticPads && result.documentStart && result.cooperative && result.idIsolation && result.closeOrder &&
      (result.id === 'example.bench' || (result.id === 'teleos.comet-run' && result.comet?.campaign &&
        result.comet.replay && result.comet.players === 4 && result.comet.canvas && result.mp3Decoded))
  }
  if (!play && line.startsWith('TELEOS_SMOKE ')) {
    const result = JSON.parse(line.slice('TELEOS_SMOKE '.length))
    passed = result.target === target.id && result.persistent === false && result.replies === 2
  }
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('error', error => console.error('Could not start the runtime:', error.code))
child.on('close', code => {
  if (limit) clearTimeout(limit)
  try {
    if (snapshot && passed) {
      const dest = fs.mkdtempSync(path.join(local, 'preview-'))
      const files = play ? ['game.png', 'log.png', 'race.png'] : ['probe.png']
      for (const file of files) {
        const source = path.join(profile, file)
        if (file === 'race.png' && !fs.existsSync(source)) continue
        if (fs.realpathSync(source) !== source || !fs.lstatSync(source).isFile()) {
          throw new Error('Invalid diagnostic preview file')
        }
        fs.copyFileSync(source, path.join(dest, file), fs.constants.COPYFILE_EXCL)
        console.log('Preview:', path.relative(root, dest) + '/' + file)
      }
    }
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  process.exitCode = code === 0 && (!smoke || passed) ? 0 : 1
})
