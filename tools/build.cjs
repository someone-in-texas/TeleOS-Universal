'use strict'
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const { validate, host, select } = require('./targets.cjs')

function build(target, bundle) {
  const root = path.resolve(__dirname, '..')
  const [python, ...prefix] = process.platform === 'win32' ? ['py', '-3'] : ['python3']
  const args = [...prefix, '-I', 'tools/payload.py', target.id]
  if (bundle !== undefined) args.push(bundle)
  const folder = execFileSync(python, args,
    { cwd: root, timeout: 30000, encoding: 'utf8' }).trim()
  if (!new RegExp('^out/' + target.id + '-[a-f0-9]{16}$').test(folder)) throw new Error('Invalid build directory')
  console.log(target.id, 'application and reviewed resources staged in', folder)
  return path.join(root, folder, 'app')
}

if (require.main === module) {
  const id = process.argv[2]
  if (process.argv.length > 3 && (process.argv.length !== 5 || process.argv[3] !== '--bundle')) {
    throw new Error('Provide a target ID or all, optionally followed by --bundle LABEL')
  }
  for (const target of id === 'all' ? validate() : [id ? select(id) : host()]) build(target, process.argv[4])
}
module.exports = { build }
