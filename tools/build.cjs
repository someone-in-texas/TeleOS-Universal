'use strict'
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const { validate, host, select } = require('./targets.cjs')

// Consume only explicit pairs. A staged label and a fork source profile
// go through different approval checks in the builder.
function takeProfile(args) {
  let name
  const roots = []
  for (let i = 0; i < args.length;) {
    const flag = args[i]
    if (flag !== '--profile' && flag !== '--root') { i++; continue }
    const value = args[i + 1]
    if (flag === '--profile') {
      if (name || !value || !/^(?:minimal|[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}\.local\.json)$/.test(value)) {
        throw new Error('Use one --profile minimal or --profile NAME.local.json')
      }
      name = value
    } else {
      if (!value || !/^[a-z][a-z0-9-]{0,63}=.+$/.test(value)) throw new Error('Use --root NAME=PATH')
      roots.push(value)
    }
    args.splice(i, 2)
  }
  if (!name && roots.length) throw new Error('Use --root with --profile')
  if (name) return { name, roots }
}

function appearance(args) {
  const flags = args.filter(arg => arg === '--theme' || arg === '--plain')
  if (flags.length > 1) throw new Error('Choose at most one of --theme and --plain')
  if (flags.length) return flags[0] === '--theme'
}

function build(target, bundle, theme, orbit = false, profile, quiet = false) {
  const root = path.resolve(__dirname, '..')
  const [python, ...prefix] = process.platform === 'win32' ? ['py', '-3'] : ['python3']
  const args = [...prefix, '-I', 'tools/payload.py', target.id]
  if (profile) {
    if (bundle !== undefined || orbit) throw new Error('Omit --bundle and --orbit with --profile')
    args.push('--profile=' + profile.name, ...profile.roots.map(item => '--root=' + item))
  }
  if (bundle !== undefined) {
    if (typeof bundle !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(bundle)) {
      throw new Error('Invalid bundle label')
    }
    args.push(bundle)
  }
  if (theme !== undefined) args.push(theme ? '--theme' : '--plain')
  if (orbit) args.push('--orbit')
  const folder = execFileSync(python, args,
    { cwd: root, timeout: 30000, encoding: 'utf8', ...(quiet && { stdio: 'pipe' }) }).trim()
  if (!new RegExp('^out/' + target.id + '-[a-f0-9]{16}$').test(folder)) throw new Error('Invalid build directory')
  if (!quiet) console.log(target.id, 'application and reviewed resources staged in', folder)
  return path.join(root, folder, 'app')
}

if (require.main === module) {
  const input = process.argv.slice(2)
  const profile = takeProfile(input)
  const theme = appearance(input)
  const flags = input.filter(value => ['--theme', '--plain', '--orbit', '--linked'].includes(value))
  const args = input.filter(value => !flags.includes(value))
  const id = args[0] === '--bundle' ? undefined : args.shift()
  const linked = flags.includes('--linked')
  if (linked && id && id !== host().id) throw new Error('Use --linked only for this computer')
  if (new Set(flags).size !== flags.length || (args.length && (args.length !== 2 || args[0] !== '--bundle'))) {
    throw new Error('Use one target or all with optional --bundle LABEL or --profile NAME, --theme or --plain, --orbit or local --linked')
  }
  for (const target of id === 'all' ? validate() : [id ? select(id) : host()]) {
    const app = build(target, args[1], theme, flags.includes('--orbit'), profile)
    if (linked) {
      require('./linked-build.cjs').linkedBuild(target, app, true)
      console.log('Development build linked to this checkout.')
    }
  }
}
module.exports = { appearance, build, takeProfile }
