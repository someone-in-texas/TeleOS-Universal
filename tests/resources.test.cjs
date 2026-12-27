'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { python } = require('./build-command.cjs')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const { scratch } = require('../tools/scratch.cjs')
function invoke(cwd, ...args) {
  return python('tools/resources.py', args, { cwd, timeout: 20000 })
}

test('standalone offline stage verifies all vendored bytes and refuses tampering', t => {
  const { temp } = scratch()
  const cwd = fs.mkdtempSync(path.join(temp, 'offline build-'))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  for (const rel of ['vendor', 'contract.lock.json', 'tools/resources.py']) {
    fs.cpSync(path.join(root, rel), path.join(cwd, rel), { recursive: true })
  }
  const stage = invoke(cwd, 'stage', '--profile', 'fork', '--out', 'sample')
  assert.equal(stage.status, 0, stage.stderr)
  const manifest = JSON.parse(fs.readFileSync(path.join(cwd, 'out/sample/manifest.json'), 'utf8'))
  assert.deepEqual(manifest.resources.map(r => r.id), ['example.bench', 'example.test-pad'])
  assert.equal(Object.keys(manifest.files).length, 8)
  assert.notEqual(invoke(cwd, 'stage', '--profile', 'fork', '--out', 'sample').status, 0)
  assert.equal(invoke(cwd, 'validate', '--profile', 'minimal').status, 0)
  fs.appendFileSync(path.join(cwd, 'vendor/contract/bundle.py'), '\nraise RuntimeError("unreviewed")\n')
  const bad = invoke(cwd, 'validate')
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /differ from the reviewed lock/)
})

test('PAD-01 through PAD-04 bundled mappings preserve the personal reader fields and original digest', () => {
  const { xml } = require('./mac-profiles.cjs')
  const { personalProfile } = require('../src/input/manifest.cjs')
  const { Profiles } = require('../src/input/profiles.cjs')
  const result = python('tests/profile_bundle.py', [], { input: JSON.stringify(xml) })
  assert.equal(result.status, 0, result.stderr)
  const catalog = JSON.parse(result.stdout)
  assert.equal(catalog.length, xml.length)
  let admitted = 0, padded = 0
  for (const [index, item] of catalog.entries()) {
    const bytes = Buffer.from(xml[index])
    let installed
    try { installed = personalProfile(bytes) } catch (error) {
      assert.ok(error.constructor === Error || error.constructor === RangeError)
      assert.equal(item, null, 'Bundle must reject invalid profile ' + (index + 1))
      continue
    }
    if (!item) {
      // Personal imports trim attributes. Build inputs require exact spelling.
      assert.match(xml[index], /=" |="[^"]* "/)
      padded++
      continue
    }
    admitted++
    const { id, name, version, driver, layout, manifest, matches, buttons = {}, axes = {} } = installed
    const expected = { id, name, version, driver, layout, manifest, matches, buttons, axes }
    if (installed.device) Object.assign(expected, { device: installed.device, report: installed.report })
    assert.deepEqual(item, expected, 'Catalog entry ' + (index + 1))
    const profile = new Profiles([item]).entries[0]
    assert.equal(profile.gamepadID, new Profiles().addPersonal(installed).gamepadID)
  }
  assert.deepEqual({ admitted, padded }, { admitted: 1019, padded: 8 })
})

test('AGENT-04 the offline public input check refuses a linked destination', t => {
  const cwd = fs.mkdtempSync(path.join(scratch().temp, 'public link-'))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  for (const rel of ['vendor', 'contract.lock.json', 'reference/mac/home',
    'tools/resources.py', 'tools/official.py', 'tools/cartridges.py', 'tools/catalog.py']) {
    fs.cpSync(path.join(root, rel), path.join(cwd, rel), { recursive: true })
  }
  const check = () => python('tools/official.py', ['--check'], { cwd })
  const missing = check()
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /missing selection/)

  // Junctions exercise real reparse points on Windows without symlink privileges.
  const keep = path.join(cwd, 'keep')
  const link = path.join(cwd, '.local', 'inputs')
  fs.mkdirSync(keep)
  fs.mkdirSync(path.dirname(link))
  fs.symlinkSync(keep, link, 'junction')
  assert.ok(fs.lstatSync(link).isSymbolicLink(), 'The filesystem did not create the directory link')
  assert.equal(fs.realpathSync(link), fs.realpathSync(keep))
  const linked = check()
  assert.equal(linked.status, 1)
  assert.match(linked.stderr, /directory is aliased or missing|linked directory/)
  assert.deepEqual(fs.readdirSync(keep), [])
  assert.equal(fs.existsSync(path.join(cwd, 'out')), false)
})

test('AGENT-04 public selection requires explicit downloads and keeps approvals and prior output intact', () => {
  scratch()
  const plan = python('tools/official.py', ['--list'])
  assert.equal(plan.status, 0, plan.stderr)
  assert.match(plan.stdout, /70 pinned files/)
  assert.match(plan.stdout, /Cartridges\/CometRun\/cartridge.xml/)
  assert.doesNotMatch(plan.stdout, /Orbit Arcade|MyCartridges|^Resources\//m)
  for (const args of [[], ['--down'], ['--download', '--check'], ['--download', '--root', 'other']]) {
    assert.equal(python('tools/official.py', args).status, 2)
  }
  const tests = python('tests/official_inputs.py')
  assert.equal(tests.status, 0, tests.stderr)
  assert.match(tests.stderr, /Ran 5 tests/)
})
