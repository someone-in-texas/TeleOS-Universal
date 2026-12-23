'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { ProfileCatalog } = require('../src/input/catalog.cjs')
const { personalProfile } = require('../src/input/manifest.cjs')
const { portable } = require('../src/packages/files.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { scratch } = require('../tools/scratch.cjs')

const name = 'Controller.xml'
const fixture = folder => fs.readFileSync(path.resolve(__dirname, '../vendor/contract/fixtures', folder, name), 'utf8')
const keys = fixture('Keys')
const pad = fixture('Pad')
const yes = () => true
const profile = (label = 'Test', id = 'demo.test') => keys.replace('example.keys', id)
  .replace('Example Keys', 'Vendor ' + id).replace('Keys', label)

function put(parent, subfolder, text, file = name) {
  const folder = path.join(parent, subfolder)
  fs.mkdirSync(folder)
  fs.writeFileSync(path.join(folder, file), text)
  return folder
}

function setup(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'controllers-'))
  const storage = openStorage(base)
  t.after(() => {
    storage.close()
    fs.rmSync(base, { recursive: true, force: true })
  })
  const root = storage.controllerFolder()
  const staged = { ...personalProfile(Buffer.from(pad)), bundled: true }
  const catalog = new ProfileCatalog(storage, [staged])
  const source = put(base, 'Selected controller', profile())
  const sourceFile = path.join(source, name)
  return { catalog, base, source, sourceFile, root, storage }
}

test('PAD-01 scan immediate visible folders in stable order, show bad profiles and retain the first match', t => {
  const { catalog, root } = setup(t)
  put(root, 'Z folder', profile('Z Pad', 'demo.b'))
  put(root, 'A folder', profile('A Pad', 'demo.a'))
  put(root, 'B folder', profile('Duplicate', 'demo.a'))
  put(root, 'Duplicate ID', pad)
  put(root, 'Bad XML', '<driver/>')
  put(root, 'Wrong case', keys, 'controller.xml')
  put(root, '.hidden', profile())
  fs.writeFileSync(path.join(root, 'loose.xml'), keys)
  const nested = path.join(root, 'Larger')
  fs.mkdirSync(nested)
  put(nested, 'Example', keys)
  const result = catalog.refresh()
  assert.deepEqual(result.profiles.map(p => p.name), ['Test Pad', 'A Pad', 'Z Pad'])
  assert.deepEqual(result.profiles.map(p => p.bundled), [true, false, false])
  assert.equal(result.profileIssues.length, 5)
  assert.ok(result.profileIssues.every(issue => !issue.includes(root)))
  assert.equal(result.inputProfiles.standard('Vendor demo.a', '').name, 'A Pad')
  assert.throws(() => catalog.preview(nested))
  assert.throws(() => catalog.preview(path.join(root, 'loose.xml')))
})

test('PAD-02 a reviewed XML-only import preserves exact bytes, refreshes and never overwrites', t => {
  const { base, source, sourceFile, catalog, root, storage } = setup(t)
  fs.writeFileSync(path.join(source, 'unrelated.js'), 'example')
  const view = catalog.preview(source)
  assert.deepEqual(Object.keys(view), ['id', 'name', 'version', 'driver', 'layout'])
  assert.ok(Object.isFrozen(view))
  assert.deepEqual(fs.readdirSync(root), ['owner'])
  const result = catalog.install(view, yes)
  assert.deepEqual(result.profiles.map(p => p.name), ['Test Pad', 'Test'])
  assert.equal(result.profileIssues.length, 0)
  assert.equal(result.inputProfiles.standard('Vendor demo.test', 'unused').name, 'Test')
  const installed = path.join(root, 'Test')
  assert.deepEqual(fs.readdirSync(installed), [name])
  assert.deepEqual(fs.readFileSync(path.join(installed, name)), fs.readFileSync(sourceFile))
  assert.throws(() => catalog.install(view, yes))
  assert.throws(() => catalog.preview(sourceFile))
  assert.throws(() => catalog.preview(put(base, 'Other', profile('test', 'studio.other'))))
  assert.throws(() => catalog.preview(put(base, 'Conflict', profile('Other'))))
  assert.throws(() => catalog.preview(put(base, 'Bundled', pad)))
  assert.deepEqual(fs.readdirSync(source).sort(), [name, 'unrelated.js'])
  assert.deepEqual(new ProfileCatalog(storage, []).refresh().profiles.map(p => p.id), ['demo.test'])
  assert.deepEqual(fs.readdirSync(root).sort(), ['Test', 'owner'])
})

test('PAD-02 refuse changed selection, stale approval, cancellation before publication and collision after review', t => {
  const { catalog, sourceFile, root } = setup(t)
  const first = catalog.preview(sourceFile)
  const second = catalog.preview(sourceFile)
  assert.throws(() => catalog.install(first, yes))
  assert.throws(() => catalog.install(second, yes))
  const fresh = () => catalog.preview(sourceFile)
  const changed = fresh()
  fs.writeFileSync(sourceFile, profile('Other'))
  assert.throws(() => catalog.install(changed, yes))
  fs.writeFileSync(sourceFile, profile())
  const canceled = fresh()
  catalog.cancel()
  assert.throws(() => catalog.install(canceled, yes))
  let checks = 0
  assert.throws(() => catalog.install(fresh(), () => ++checks === 1))
  assert.equal(checks, 2)
  assert.deepEqual(fs.readdirSync(root), ['owner'])
  const collision = fresh()
  const folder = put(root, 'Other', profile('Other', 'demo.test'))
  assert.throws(() => catalog.install(collision, yes))
  assert.equal(fs.readFileSync(path.join(folder, name), 'utf8'), profile('Other', 'demo.test'))
  assert.deepEqual(fs.readdirSync(root).sort(), ['Other', 'owner'])
})

test('PAD-02 refuse links, special paths, oversized files, mismatched identity and hidden discovery', t => {
  const { base, source, sourceFile, catalog, root } = setup(t)
  for (const value of ['.', '..', 'My/Pad', 'My\\Pad', 'COM2', 'CON.txt', 'conout$', 'Pad:stream',
    'Pad. ', 'Path.', 'lpt¹', '.hidden', 'x?', 'x\u202e', 'Pad|Name']) assert.equal(portable(value), false)
  assert.ok(portable('Arcade Stick'))
  assert.throws(() => catalog.preview('../Controller.xml'))
  assert.throws(() => catalog.preview(put(base, 'Huge', keys.padEnd(65537))))
  assert.throws(() => catalog.preview(put(base, 'Reserved', profile('NUL'))))
  fs.linkSync(sourceFile, path.join(base, name))
  assert.throws(() => catalog.preview(sourceFile))
  fs.unlinkSync(path.join(base, name))
  const linked = path.join(root, 'Linked')
  fs.symlinkSync(source, linked, process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => catalog.preview(linked))
  assert.throws(() => catalog.preview(path.join(linked, name)))
  if (process.platform !== 'win32') {
    fs.symlinkSync(sourceFile, path.join(base, name))
    assert.throws(() => catalog.preview(base))
  }
  assert.equal(catalog.refresh().profiles.length, 1)
  assert.equal(catalog.refresh().profileIssues.length, 1)
  assert.equal(fs.readFileSync(sourceFile, 'utf8'), profile())
})

test('PAD-02 failed staging leaves no incomplete XML and never removes another writer’s files', t => {
  const { catalog, sourceFile, root } = setup(t)
  const link = fs.linkSync
  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('unsupported'), { code: 'ENOTSUP' }) })
  assert.throws(() => catalog.install(catalog.preview(sourceFile), yes))
  assert.deepEqual(fs.readdirSync(root), ['owner'])
  fs.linkSync.mock.mockImplementation((from, to) => {
    fs.writeFileSync(to, 'someone else', { flag: 'wx' })
    link(from, to)
  })
  assert.throws(() => catalog.install(catalog.preview(sourceFile), yes))
  assert.equal(fs.readFileSync(path.join(root, 'Test', name), 'utf8'), 'someone else')
  assert.deepEqual(fs.readdirSync(root).sort(), ['Test', 'owner'])
})
