'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { catalog } = require('../src/packages/catalog.cjs')
const { seed, edition, freeCatalog, reconcile } = require('../src/packages/gallery.cjs')

const pin = '1'.repeat(40)
const next = '2'.repeat(40)
const repo = '<repository>https://github.com/example/one</repository>'
const identity = '<identity owner="123" repository="456"/>'
const listing = '<cartridge id="example.one">' + repo + identity + '<commit>' + pin + '</commit></cartridge>'
function example(item = listing) {
  return catalog(Buffer.from('<shop format="1"><id>' + seed.id + '</id><name>Gallery</name>' +
    '<publisher>TeleOS</publisher><version>1.3</version><description>Test</description>' +
    (item ? '<collection name="First">' + item + '</collection>' : '') + '</shop>'))
}

test('SHOP-04 restore only known prior seeds and exact included identity', () => {
  const current = { ...seed, policy: 'version' }
  assert.equal(edition(current), 'included')
  for (const [version, commit, manifest] of [
    ['1.0.0', '8fc13f4f562d5efe2e1ae9e27205c29733e0fff3',
      'd2bf3b8644411cae91eb0fe1abe5a0ab747e095c093adb5e01844bfbe0d026f8'],
    ['1.1.0', '68b0440d763733f66d3e31f004d6ea4168243fb9',
      '85b35475c021d7ad96bdcddb387c5af02f51aa1ac8dff93d5c31a6c077f58ef1'],
    ['1.2.2', '1a9021fcd656c63bcdce39b9383766e200dcd0e9',
      '332a852eb11746e38283e3b41b862992fca617e25747386c969a12cda69862f6'],
    ['1.2.1', '4be6c5bd381f4e9cb8ebd6fca56d5306b7027330',
      '4d267e6694464052a7719f3bf71b7255686cd6e75290cc682ef496fb2d197608'],
    ['1.2.0', 'b787ae33de420c4ab0c47ee071278cb2bbbc7076',
      'b318853b366a370960ce736dd330f2c5038328df0bacd34b69f634efacecc857']
  ]) {
    const previous = { ...current, version, commit, manifest }
    delete previous.moves
    assert.equal(edition(previous), 'previous')
    for (const record of [current, previous]) {
      for (const patch of [{ version: '1.2.4' }, { manifest: '1'.repeat(64) }, { commit: pin },
        { branch: 'other' }, { policy: 'commit' }, { tag: { commit } }, { id: 'other.gallery' },
        { owner: '123' }, { repository: '456' }, { source: 'https://github.com/example/one' }]) {
        assert.throws(() => edition({ ...record, ...patch }))
      }
    }
  }
  assert.equal(edition({ ...current, version: '1.3.0', commit: next }), 'newer')
})

test('SHOP-04 future Gallery editions still require free, identified, pinned repositories', () => {
  assert.doesNotThrow(() => freeCatalog(example()))
  for (const change of [listing.replace(identity, ''), listing.replace(' id="example.one"', ''),
    listing.replace('<commit>' + pin + '</commit>', ''), '<cartridge><folder>One</folder></cartridge>',
    listing.replace('</cartridge>', '<access type="account" url="https://example.org/"/></cartridge>')]) {
    assert.throws(() => freeCatalog(example(change)))
  }
  for (const patch of [{ publisher: 'Another' }, { policy: 'release' }, { id: 'other.gallery' }]) {
    assert.throws(() => freeCatalog({ ...example(), ...patch }))
  }
})

test('SHOP-04 retained sources survive removal and reappearance, pin changes require new review', () => {
  const original = reconcile(example())
  assert.deepEqual(original.changed, [])
  const removed = reconcile(example(''), original.history)
  assert.deepEqual(removed, original)
  const fresh = example(listing.replace(pin, next))
  assert.throws(() => reconcile(fresh, removed.history, true))
  const result = reconcile(fresh, removed.history)
  assert.equal(result.changed.length, 1)
  assert.equal(result.changed[0].previous, pin)
  assert.equal(result.changed[0].item.commit, next)
  assert.equal(result.history[0][3], next)
  assert.equal(original.history[0][3], pin)
  assert.deepEqual(reconcile(fresh, result.history, true).changed, [])
  for (const change of [listing.replace('example.one', 'example.other'), listing.replace('example/one', 'other/one'),
    listing.replace('123', '321'), listing.replace('456', '654'), listing.replaceAll('cartridge', 'controller')]) {
    assert.throws(() => reconcile(example(change), removed.history))
  }
  assert.throws(() => reconcile(example(), [...original.history, ...original.history]))
  assert.throws(() => reconcile(example(), [original.history[0].slice(0, 4)]))
  assert.throws(() => reconcile(example(), Array(4097).fill(null)))
})
