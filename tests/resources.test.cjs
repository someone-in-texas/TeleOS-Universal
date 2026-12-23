'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const temp = path.join(root, '.local', 'tmp')
const python = process.platform === 'win32' ? ['py', '-3'] : ['python3']
function invoke(cwd, ...args) {
  return spawnSync(python[0], [...python.slice(1), '-I', 'tools/resources.py', ...args],
    { cwd, encoding: 'utf8', timeout: 20000 })
}

test('standalone offline stage verifies all vendored bytes and refuses tampering', t => {
  fs.mkdirSync(temp, { recursive: true })
  const cwd = fs.mkdtempSync(path.join(temp, 'offline build-'))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  for (const rel of ['vendor', 'contract.lock.json', 'tools/resources.py']) {
    fs.cpSync(path.join(root, rel), path.join(cwd, rel), { recursive: true })
  }
  const stage = invoke(cwd, 'stage', '--out', 'sample')
  assert.equal(stage.status, 0, stage.stderr || stage.error?.message)
  const manifest = JSON.parse(fs.readFileSync(path.join(cwd, 'out/sample/manifest.json'), 'utf8'))
  assert.deepEqual(manifest.resources.map(r => r.id), ['example.bench', 'example.test-pad'])
  assert.equal(Object.keys(manifest.files).length, 8)
  assert.notEqual(invoke(cwd, 'stage', '--out', 'sample').status, 0)
  assert.equal(invoke(cwd, 'validate', '--profile', 'minimal').status, 0)
  fs.appendFileSync(path.join(cwd, 'vendor/contract/bundle.py'), '\nraise RuntimeError("unreviewed")\n')
  const bad = invoke(cwd, 'validate')
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /differ from the reviewed lock/)
})
