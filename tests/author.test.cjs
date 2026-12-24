'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { scratch } = require('../tools/scratch.cjs')
const { location, validateProject, available } = require('../tools/project.cjs')

const root = path.resolve(__dirname, '..')
const source = path.join(root, 'vendor/contract/fixtures')
const groups = { game: 'MyCartridges', controller: 'MyControllers', shop: 'MyShops/Projects' }

function workspace(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'Project tests '))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const under = (...parts) => path.join(base, ...parts)
  for (const dir of Object.values(groups)) fs.mkdirSync(under(dir), { recursive: true })
  const folder = (kind, name = 'Sample') => under(groups[kind], name)
  function cli(name, ...args) {
    return spawnSync(process.execPath, [path.join(root, 'tools', name + '.cjs'), ...args],
      { cwd: base, encoding: 'utf8', timeout: 10000 })
  }
  return { base, under, folder, cli }
}

test('AGENT-02 tool discovery reports presence only without launching project executables', t => {
  const { under, base } = workspace(t)
  const fake = under('git' + (process.platform === 'win32' ? '.exe' : ''))
  fs.writeFileSync(fake, '#!/bin/sh\nexit 9\n', { mode: 0o700 })
  assert.deepEqual(available({ search: base, platform: process.platform === 'win32' ? 'win32' : 'linux' }),
    { git: true, node: false, ffmpeg: false, cwebp: false, blender: false })
  assert.deepEqual(available({ search: '.:relative::', platform: 'linux' }),
    { git: false, node: false, ffmpeg: false, cwebp: false, blender: false })
})

test('AGENT-02/03 only an exact personal folder is eligible, independent of parent Git', t => {
  const { cli, folder, under, base } = workspace(t)
  fs.mkdirSync(under('.git'))
  const paths = [['game', 'Bench'], ['controller', 'Pad'], ['shop', '']]
  for (const [kind, rel] of paths) {
    const target = folder(kind)
    fs.cpSync(path.join(source, rel), target, { recursive: true })
    fs.mkdirSync(folder(kind, 'Unrelated'))
    fs.writeFileSync(path.join(folder(kind, 'Unrelated'), 'cartridge.xml'), 'malformed')
    fs.writeFileSync(path.join(target, 'do-not-run.cjs'), 'throw Error("unexpected execution")')
    const report = validateProject(kind, target)
    const result = cli('project', '--check', kind, target)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), report.join('\n'))
    assert.ok(!result.stdout.includes(base))
    assert.ok(!fs.existsSync(path.join(target, '.git')))
    for (const invalid of [base, path.dirname(target), path.join(target, 'More'), 'relative', target + path.sep,
      under('MyShops/Subscriptions/Sample'), under('MyShops/Cache/Sample'), under('Shops/Sample')]) {
      assert.throws(() => location(kind, invalid))
    }
  }
  assert.throws(() => location('other', folder('game')))
  assert.equal(cli('project', '--check', 'game', folder('controller')).status, 64)
  assert.deepEqual(fs.readdirSync(under('.git')), [])
  fs.writeFileSync(under('owner'), 'console')
  for (const kind of Object.keys(groups)) assert.throws(() => validateProject(kind, folder(kind)))
})

test('AGENT-03 a linked personal shop cannot lend access to a different project', t => {
  const { folder, under } = workspace(t)
  const other = under('Elsewhere')
  fs.cpSync(source, other, { recursive: true })
  fs.symlinkSync(other, folder('shop'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => validateProject('shop', folder('shop')))
})
