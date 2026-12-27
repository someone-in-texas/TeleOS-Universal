'use strict'
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawnSync } = require('node:child_process')
const { host, select, verifyDependencies } = require('./targets.cjs')
const { scratch } = require('./scratch.cjs')
const { report } = require('./native-report.cjs')
const { lastStage, graphicsWarning } = require('../src/checks/progress.cjs')

const root = path.resolve(__dirname, '..')
const modes = ['--native', '--virtualized', '--emulated']
const usage = 'Use node tools/native-check.cjs --plan|--native|--virtualized|--emulated TARGET [--bundle official|bench]'

function plan(args) {
  const [mode, target] = args
  const named = args.length === 4 && args[2] === '--bundle' && ['official', 'bench'].includes(args[3])
  if ((!named && args.length !== 2) || (mode !== '--plan' && !modes.includes(mode))) throw new Error(usage)
  select(target)
  const official = args[3] !== 'bench'
  const flags = args.slice(2)
  const steps = [
    ['probe', 'TELEOS_SMOKE', '--built'],
    ['game', 'TELEOS_GAME', '--play', ...flags],
    ['phases', 'TELEOS_STORAGE', '--storage', ...flags],
    ['home', 'TELEOS_CONSOLE', '--console', ...flags]
  ].map(([key, tag, ...options]) => ({ key, tag, args: ['tools/run.cjs', '--smoke', ...options, target] }))
  return { mode, target, official, steps }
}

function matching(id, processTarget, machine) {
  const arch = { amd64: 'x64', x86_64: 'x64', arm64: 'arm64', aarch64: 'arm64' }[machine.toLowerCase()]
  if (id !== processTarget || select(id).arch !== arch) {
    throw new Error('The target must match Node and the machine type reported by the operating system.')
  }
}

function version(release) {
  const result = /^(\d{1,6}(?:\.\d{1,6}){1,3})(?=[-+_~]|$)/.exec(release)
  if (!result) throw new Error('Cannot identify the numeric OS version')
  return result[1]
}

function osVersion() {
  if (process.platform !== 'darwin') return version(os.release())
  const info = spawnSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8', timeout: 5000 })
  if (info.status !== 0) throw new Error('Cannot confirm the Mac system version')
  return version(info.stdout.trim())
}

// Inspect only this developer checkout. No remote, branch, user identity
// or filename from status belongs in the shareable result.
function revision(directory, start = spawnSync) {
  const env = { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: path.dirname(directory),
    GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1',
    GIT_NO_REPLACE_OBJECTS: '1', GIT_ALLOW_PROTOCOL: '', GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' }
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot
  const git = (...args) => {
    const result = start('git', ['-c', 'core.fsmonitor=false', '-c', 'maintenance.auto=false',
      '-c', 'core.untrackedCache=false', '-c', 'credential.helper=', ...args],
    { cwd: directory, encoding: 'utf8', env, timeout: 15000, windowsHide: true })
    if (result.status !== 0 || result.error || result.signal) throw new Error('Cannot verify this Git checkout')
    return result.stdout.trimEnd()
  }
  const top = git('rev-parse', '--show-toplevel')
  if (fs.realpathSync(top) !== directory || git('status', '--porcelain', '--untracked-files=normal') ||
      git('ls-files', '-v').split('\n').some(line => !line.startsWith('H ')) ||
      git('ls-files', '--', '.local') ||
      git('check-ignore', '--', '.local/') !== '.local/') {
    throw new Error('Use a clean, complete Universal checkout with .local ignored. Preserve existing work.')
  }
  const commit = git('rev-parse', '--verify', 'HEAD^{commit}')
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Expected a committed revision')
  return commit
}

function records(step, processResult) {
  const lines = typeof processResult.stdout === 'string' ? processResult.stdout.split(/\r?\n/) : []
  const interrupted = lines.includes(graphicsWarning)
  if (processResult.error || processResult.signal || processResult.status !== 0) {
    const last = lastStage(step.key, processResult.stdout)
    const warning = interrupted ? graphicsWarning + ' ' : ''
    throw new Error('Check failed. ' + last + warning + 'To diagnose locally run node ' + step.args.join(' '))
  }
  const rows = lines.filter(line => line.startsWith('TELEOS_'))
  const prefix = step.tag + ' '
  if (rows.length !== (step.key === 'phases' ? 3 : 1) || !rows.every(row => row.startsWith(prefix))) {
    throw new Error('Unexpected native check output')
  }
  let values
  try { values = rows.map(row => JSON.parse(row.slice(prefix.length))) } catch {
    throw new Error('Malformed native check output')
  }
  if (!values.every(item => item && typeof item === 'object' && !Array.isArray(item))) {
    throw new Error('Expected desktop check objects')
  }
  // The storage step spans three processes. A warning belongs to the
  // invocation as a whole, including one received after its final record.
  if (interrupted) for (const item of values) item.graphicsInterrupted = true
  return step.key === 'phases' ? values : values[0]
}

function run(step) {
  return records(step, spawnSync(process.execPath, step.args, {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true, timeout: 240000
  }))
}

function collect(request, measure, commit, release, reviewed) {
  if (!modes.includes(request.mode)) throw new Error(usage)
  const before = commit()
  const inputs = {}
  for (const step of request.steps) inputs[step.key] = measure(step)
  if (commit() !== before) throw new Error('Checkout changed during the test. Repeat from a clean commit.')
  const data = report({ execution: request.mode.slice(2), target: request.target, official: request.official,
    revision: before, release, date: new Date() }, inputs)
  if (reviewed) reviewed(inputs)
  return data
}

function save(data, directory = root) {
  const { local } = scratch(directory)
  const folder = fs.mkdtempSync(path.join(local, 'desktop-'))
  const file = path.join(folder, 'result.json')
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  return path.relative(directory, file)
}

function summary(data) {
  const counts = new Map()
  for (const { status } of data.observations) counts.set(status, (counts.get(status) || 0) + 1)
  return data.observations.length + ' observations (' +
    Array.from(counts, ([status, count]) => count + ' ' + status).join(', ') + ')'
}

function main(args) {
  const request = plan(args)
  if (request.mode === '--plan') {
    console.log('Planned commands only. No test or report.')
    for (const step of request.steps) console.log('node ' + step.args.join(' '))
    return
  }
  matching(request.target, host().id, os.machine())
  verifyDependencies()
  let details
  const data = collect(request, step => {
    console.log('Running node ' + step.args.join(' '))
    return run(step)
  }, () => revision(root), osVersion(), inputs => {
    details = require('./readiness-signals.cjs').signals(request, inputs)
  })
  const file = save(data)
  fs.writeFileSync(path.join(root, path.dirname(file), 'checks.json'), JSON.stringify(details) + '\n',
    { mode: 0o600, flag: 'wx' })
  console.log(data.target, data.revision, summary(data))
  console.log('Review', file, 'locally before sharing.')
}

if (require.main === module) {
  try { main(process.argv.slice(2)) } catch (error) {
    console.error('No completed desktop report.', error.message)
    process.exitCode = 1
  }
}

module.exports = { plan, matching, version, revision, records, collect, save, summary }
