'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')

test('scratch rejects aliases and nested repositories at every writable level', t => {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'directories-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const other = path.join(base, 'other')
  fs.mkdirSync(other)
  for (const rel of ['.local', '.local/tmp', '.local/cache', '.local/cache/electron']) {
    const root = fs.mkdtempSync(path.join(base, 'project-'))
    const folder = path.join(root, rel)
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(folder, '.git'), 'unrelated checkout')
    assert.throws(() => scratch(root), /scratch directory/)
    fs.rmSync(folder, { recursive: true })
    try {
      fs.symlinkSync(other, folder, 'junction')
    } catch (error) {
      if (error.code !== 'EPERM') throw error
      t.diagnostic('No directory link permission')
      continue
    }
    assert.throws(() => scratch(root), /scratch directory/)
    assert.deepEqual(fs.readdirSync(other), [])
  }
})

test('test discovery stays inside the reviewed test directory', () => {
  assert.equal(require('../package.json').scripts.test, 'node --test "tests/*.test.cjs"')
})
