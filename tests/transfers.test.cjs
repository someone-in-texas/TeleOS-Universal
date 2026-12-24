'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { selection, exportName, exportFile, limit } = require('../src/host/transfers.cjs')
const { scratch } = require('../tools/scratch.cjs')

function workspace(t) {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'file-dialog-'))
  const privateData = path.join(root, 'Internal')
  fs.mkdirSync(privateData)
  const file = name => path.join(root, name)
  const put = (name, data) => {
    fs.writeFileSync(file(name), data, { flag: 'wx' })
    return file(name)
  }
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return { root, file, put, excluded: [privateData] }
}

test('WEB-07 imported files are bounded snapshots without a path or handle', t => {
  const { root, put, excluded } = workspace(t)
  const first = put('Pilot one.json', '{}')
  const second = put('バッジ.thing', Buffer.from([0, 255, 42]))
  const read = selection([first, second], true, excluded)
  fs.writeFileSync(first, 'changed')
  fs.unlinkSync(second)
  assert.deepEqual(read, [{ name: 'Pilot one.json', data: 'e30=', type: 'application/json' },
    { name: 'バッジ.thing', data: 'AP8q', type: '' }])
  assert.ok(!JSON.stringify(read).includes(root))
})

test('WEB-07 no directory, duplicate, hidden, linked, protected or oversized input', t => {
  const { root, put, file, excluded } = workspace(t)
  const source = put('Pilot.json', '{}')
  const large = put('Large.bin', Buffer.alloc(limit))
  const linked = put('Source.txt', 'data')
  fs.linkSync(linked, file('Copy.txt'))
  const cases = [[], [root], [source, source], [large, source], [file('missing')], [linked], [file('Copy.txt')],
    [put('.hidden', 'data')], [put('Empty.json', '')], [put('Internal/Game.json', 'state')],
    Array.from({ length: 9 }, (_, i) => put(i + '.txt', 'demo'))]
  if (process.platform !== 'win32') {
    fs.symlinkSync(source, file('Link.txt'))
    fs.symlinkSync(path.dirname(source), file('Pointer'))
    cases.push([file('Link.txt')], [file('Pointer/Pilot.json')])
  }
  for (const files of cases) assert.throws(() => selection(files, true, excluded))
  assert.throws(() => selection([large, linked], false, excluded))
  assert.throws(() => selection([source], false, [root.toUpperCase()]))
})

test('WEB-07 a complete new export never replaces previous files or follows links', t => {
  const { root, file, put, excluded } = workspace(t)
  const bytes = Buffer.from('game export')
  const target = file('Sample.sav')
  exportFile(target, bytes, excluded)
  const existing = put('Other.json', 'original')
  const refused = [target, existing, file('Internal/Progress.sav'), file('Other.app'),
    file('.profile.json'), file('CON.json'), file('unsafe\u202etxt.json'), 'relative.sav']
  if (process.platform !== 'win32') {
    fs.symlinkSync(existing, file('Link.txt'))
    fs.symlinkSync(root, file('Pointer'))
    refused.push(file('Link.txt'), file('Pointer/New.txt'))
  }
  const before = fs.readdirSync(root)
  for (const name of refused) assert.throws(() => exportFile(name, Buffer.from('changed'), excluded))
  for (const n of [0, limit + 1]) assert.throws(() => exportFile(file('Big.bin'), Buffer.alloc(n), excluded))
  assert.deepEqual(fs.readdirSync(root), before)
  assert.equal(fs.readFileSync(existing, 'utf8'), 'original')
  assert.deepEqual(fs.readFileSync(target), bytes)
  assert.equal(fs.statSync(target).nlink, 1)
  assert.deepEqual(fs.readdirSync(excluded[0]), [])
})

test('WEB-07 the proposed name cannot choose a path, device or executable', () => {
  for (const bad of ['../path.dat', 'C:\\path.txt', 'com1.save', 'file:note.jpg', 'report.EXE', '.hidden',
    'test.command', 'demo.desktop', 'name.html', 'trailing. ', 'data.url', 'bad\0.txt', 'test.svg']) {
    assert.equal(exportName(bad), 'Game export.bin')
  }
  assert.equal(exportName('Pilot 1.JSON'), 'Pilot 1.JSON')
})
