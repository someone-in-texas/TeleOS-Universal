'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const path = require('node:path')
const fs = require('node:fs')
const { validate } = require('../tools/targets.cjs')

const root = path.resolve(__dirname, '..')
const temp = path.join(root, '.local', 'tmp')

test('build all six payloads offline, check every selected byte and preserve altered output', t => {
  fs.mkdirSync(temp, { recursive: true })
  const cwd = fs.mkdtempSync(path.join(temp, 'target build-'))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  for (const file of ['vendor', 'contract.lock.json', 'LICENSE', 'NOTICE', 'targets.json',
    'package.json', 'package-lock.json', 'tools', 'src']) {
    fs.cpSync(path.join(root, file), path.join(cwd, file), { recursive: true })
  }
  fs.writeFileSync(path.join(cwd, 'src/unreviewed.txt'), 'do not include')
  const build = target => spawnSync(process.execPath, ['tools/build.cjs', target],
    { cwd, encoding: 'utf8', timeout: 60000 })
  const result = build('all')
  assert.equal(result.status, 0, result.stderr)
  const folders = fs.readdirSync(path.join(cwd, 'out'))
  assert.equal(folders.length, 6)
  for (const target of validate()) {
    const match = folders.find(s => s.startsWith(target.id + '-'))
    assert.ok(match)
    const dir = path.join(cwd, 'out', match)
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'build.json')))
    assert.deepEqual(manifest.target, target)
    assert.equal(fs.existsSync(path.join(dir, 'app/src/unreviewed.txt')), false)
    assert.equal(fs.existsSync(path.join(dir, 'resources/manifest.json')), true)
    assert.equal(fs.existsSync(path.join(dir, 'app/node_modules')), false)
    for (const [file, hash] of Object.entries(manifest.files)) {
      const bytes = fs.readFileSync(path.join(dir, file))
      assert.equal(createHash('sha256').update(bytes).digest('hex'), hash)
    }
  }
  const target = validate()[0]
  assert.equal(build(target.id).status, 0)
  const changed = path.join(cwd, 'out', folders.find(s => s.startsWith(target.id)), 'app/src/main.cjs')
  fs.writeFileSync(changed, 'preserve me')
  assert.notEqual(build(target.id).status, 0)
  assert.equal(fs.readFileSync(changed, 'utf8'), 'preserve me')
  assert.notEqual(build('windows-ia32').status, 0)
})
