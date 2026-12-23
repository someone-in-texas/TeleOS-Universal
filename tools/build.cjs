'use strict'
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const { validate, host, select } = require('./targets.cjs')

function build(target) {
  const root = path.resolve(__dirname, '..')
  const [python, ...prefix] = process.platform === 'win32' ? ['py', '-3'] : ['python3']
  const folder = execFileSync(python, [...prefix, '-I', 'tools/payload.py', target.id],
    { cwd: root, timeout: 30000, encoding: 'utf8' }).trim()
  if (!new RegExp('^out/' + target.id + '-[a-f0-9]{16}$').test(folder)) throw new Error('Invalid build directory')
  console.log(target.id, 'application and fixture resources staged in', folder)
  return path.join(root, folder, 'app')
}

if (require.main === module) {
  const id = process.argv[2]
  if (process.argv.length > 3) throw new Error('Provide a single target ID or all')
  for (const target of id === 'all' ? validate() : [id ? select(id) : host()]) build(target)
}
module.exports = { build }
