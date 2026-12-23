'use strict'
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const { validate, host, select } = require('./targets.cjs')

function build(target, bundle, theme = false, orbit = false) {
  const root = path.resolve(__dirname, '..')
  const [python, ...prefix] = process.platform === 'win32' ? ['py', '-3'] : ['python3']
  const args = [...prefix, '-I', 'tools/payload.py', target.id]
  if (bundle !== undefined) {
    if (typeof bundle !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(bundle)) {
      throw new Error('Invalid bundle label')
    }
    args.push(bundle)
  }
  if (theme) args.push('--theme')
  if (orbit) args.push('--orbit')
  const folder = execFileSync(python, args,
    { cwd: root, timeout: 30000, encoding: 'utf8' }).trim()
  if (!new RegExp('^out/' + target.id + '-[a-f0-9]{16}$').test(folder)) throw new Error('Invalid build directory')
  console.log(target.id, 'application and reviewed resources staged in', folder)
  return path.join(root, folder, 'app')
}

if (require.main === module) {
  const input = process.argv.slice(2)
  const flags = input.filter(value => value === '--theme' || value === '--orbit')
  const args = input.filter(value => !flags.includes(value))
  const id = args.shift()
  if (new Set(flags).size !== flags.length || (args.length && (args.length !== 2 || args[0] !== '--bundle'))) {
    throw new Error('Provide a target ID or all with optional --bundle LABEL, --theme and --orbit')
  }
  for (const target of id === 'all' ? validate() : [id ? select(id) : host()]) {
    build(target, args[1], flags.includes('--theme'), flags.includes('--orbit'))
  }
}
module.exports = { build }
