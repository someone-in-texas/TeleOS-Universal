'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { gitTree } = require('../src/updates/git-tree.cjs')

// Constants from git hash-object over inert fixtures. In Git's sort order
// art.jpg precedes the directory art, whose effective suffix is a slash.
const sha = 'cd40f07e0f4ea86f15da23dd56236d4adbce0738'
const xml = '1030a8f43725973ba08167df2e99f0c4e8ec04c4'
const art = '5669cce8c46a8e5d919d002fb904cad2fa754798'
const leaf = 'a0b968a4865e9cdcad7507a62bb7a9352932e793'
const manifest = 'TeleOS-Shop.xml'
const tree = [
  { mode: '040000', type: 'tree', path: 'art', sha: leaf },
  { mode: '100755', type: 'blob', path: 'art/Leaf one', size: 5, sha: art },
  { mode: '100644', type: 'blob', path: 'art.jpg', size: 5, sha: art },
  { mode: '100644', type: 'blob', path: manifest, size: 7, sha: xml }
]
const result = { sha, truncated: false, tree }

test('SHOP-04 ordered Git tree and blob IDs bind exact files independently of response order', () => {
  const copy = structuredClone(result)
  copy.tree.reverse()
  const index = gitTree(sha, copy, true)
  copy.tree[0].sha = art
  index.entries().splice(0)
  assert.equal(index.entries().length, 4)
  assert.equal(index.file(manifest, 7).sha, xml)
  assert.throws(() => { index.file(manifest).size = 5 })
  assert.equal(index.verify(manifest, Buffer.from('<shop/>')).toString(), '<shop/>')
  assert.equal(index.verify('art/Leaf one', Buffer.from('cover')).toString(), 'cover')
  assert.throws(() => index.verify('art.jpg', Buffer.from('Cover')))
  assert.throws(() => index.verify('art.jpg', Buffer.from('cover ')))
  assert.throws(() => index.verify('art.jpg', Buffer.from('cover'), 4))
  for (const name of ['art', 'art/leaf one', 'Art/Leaf one', 'art.jpg ', '../art.jpg', '/art.jpg', '.git/config']) {
    assert.throws(() => index.file(name))
  }
})

test('SHOP-04 missing, changed, ambiguous and over-budget trees fail before serving any file', () => {
  for (const change of [
    r => { r.truncated = true }, r => { delete r.truncated }, r => { r.sha = art },
    r => r.tree.shift(), r => r.tree.pop(), r => r.tree.push(r.tree[1]),
    r => r.tree.push({ ...r.tree[2], path: 'Art.jpg' }),
    r => { r.tree[0].sha = art }, r => { r.tree[1].mode = '100644' },
    r => { r.tree[1].path = 'Art/Leaf one' }, r => { r.tree[1].path = 'art/../file' },
    r => { r.tree[1].path = 'art/.Git/config' }, r => { r.tree[1].path = '\ud800' },
    r => { r.tree[2].type = 'tree' }, r => { r.tree[2].sha = '0'.repeat(40) },
    r => { r.tree[1].size = -1 }, r => { r.tree[2].size = 16777217 },
    r => { r.tree[3].size = 0 }, r => { r.tree[3].size = 262145 },
    r => { r.tree = Array(4097).fill(tree[0]) }
  ]) {
    const copy = structuredClone(result)
    change(copy)
    assert.throws(() => gitTree(sha, copy, true))
  }
  // Git tree objects do not encode sizes. Verify the response again against
  // both the advertised length and the actual blob ID on every read.
  const copy = structuredClone(result)
  copy.tree[2].size = 4
  const index = gitTree(sha, copy)
  assert.throws(() => index.verify('art.jpg', Buffer.from('cove')))
  assert.throws(() => index.verify('art.jpg', Buffer.from('cover')))
})

test('SHOP-04 a genuine link object cannot supply a file or belong to a shop snapshot', () => {
  const root = 'fbbdae807329dc00c021f0e709538d74bf796568'
  const extra = { mode: '120000', type: 'blob', path: 'sub', size: 8, sha: '377b459c28032afa85fb286034f2a8d33ccf0bf3' }
  const data = { sha: root, truncated: false, tree: [...tree, extra] }
  const index = gitTree(root, data)
  assert.equal(index.file(manifest).size, 7)
  assert.throws(() => index.file('sub'))
  assert.throws(() => gitTree(root, data, true))
})
