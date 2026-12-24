'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { checkoutTree, verifyIndex } = require('../src/updates/checkout-tree.cjs')
const { publicTree } = require('../src/checks/public-source.cjs')

function listing(extra = [], base = 'cartridge.xml') {
  const files = new Map([[base, Buffer.from('manifest')], ...extra.map(name => [name,
    Buffer.from(name.endsWith('.gitkeep') ? '' : 'content')])])
  const index = publicTree(files)
  function read(rows, format) {
    return Buffer.from(rows.map(row => format(row) + '\0').join(''))
  }
  const tree = read(index.entries(), row => row.mode + ' ' + row.type + ' ' + row.sha + '       ' +
    (row.size ?? '-') + '\t' + row.path)
  const staged = read(index.entries().filter(row => row.type === 'blob'), row =>
    'H ' + row.mode + ' ' + row.sha + ' 0\t' + row.path)
  return { sha: index.root, tree, staged }
}

test('UPD-11 validate complete checkout tree, spaces, Unicode, empty files and index stages', () => {
  const { sha, tree, staged } = listing(['.gitignore', 'Hangar/One Å', 'Hangar/.gitkeep'])
  const files = checkoutTree(sha, tree, 'game')
  assert.equal(files.size, 4)
  assert.ok(files.has('Hangar/One Å'))
  verifyIndex(files, staged)
  for (const flag of ['h', 'S', 's', 'R', 'M', 'K', 'U']) {
    assert.throws(() => verifyIndex(files, Buffer.from(flag + staged.toString().slice(1))))
  }
  for (const bytes of [staged.subarray(1), staged.subarray(0, -1), Buffer.concat([staged, staged]),
    Buffer.from(staged.toString().replace(' 0\t', ' 1\t')), Buffer.from(staged.toString().replace('100644', '100755'))]) {
    assert.throws(() => verifyIndex(files, bytes))
  }
  for (const data of [tree.subarray(0, -1), Buffer.concat([tree, tree]),
    Buffer.from(tree.toString().replace('100644', '120000')), Buffer.from(tree.toString().replace('100644', '160000')),
    Buffer.from(tree.toString().replace('       7', ' 600000000')), Buffer.from(tree.toString().replace('blob', 'tree')),
    Buffer.concat([tree.subarray(0, -1), Buffer.from([0xff, 0])])]) {
    assert.throws(() => checkoutTree(sha, data, 'game'))
  }
  assert.throws(() => checkoutTree(sha, tree, 'controller'))
  assert.throws(() => checkoutTree('c'.repeat(40), tree, 'game'))
})

test('UPD-11 reject custom conversion, nested metadata, aliases and nonportable paths', () => {
  for (const name of ['.gitattributes', 'assets/.GiTModules', '.lfsconfig', 'name:other', 'NUL.txt', 'a\\b',
    '.teleos-recovery-dir/local', 'file.', 'picture ', 'path\nname', '~user', 'art/.git/HEAD']) {
    assert.throws(() => {
      const { sha, tree } = listing([name])
      checkoutTree(sha, tree, 'game')
    })
  }
})

test('UPD-11 protect user content and local build roots in a proposed source tree', () => {
  const read = path => {
    const { sha, tree } = listing([path], 'package.json')
    return checkoutTree(sha, tree, 'system')
  }
  for (const folder of ['MyPhotos', 'MyControllers', 'mycartridges', 'MYSHOPS', 'build', '.build',
    '.local', 'out', 'dist', 'node_modules']) {
    assert.throws(() => read(folder + '/Game/one'))
    assert.throws(() => read(folder + '/.keep'))
    assert.equal(read(folder + '/.gitkeep').size, 2)
  }
  assert.throws(() => read('Settings/Contributor.local.conf'))
  assert.throws(() => read('settings/WEBSITE.local.conf'))
  assert.throws(() => read('workspace.local.json'))
  assert.equal(read('src/example.js').size, 2)
})
