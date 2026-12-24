'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')
const { selectedFolder, locate, GameSearch } = require('../src/runtime/game-search.cjs')

function setup(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'game-search-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const library = path.join(base, 'console-v1')
  const root = path.join(base, 'Collection')
  for (const folder of [library, root]) fs.mkdirSync(folder)
  function create(name, id, network = 'offline') {
    const folder = path.join(root, name)
    fs.mkdirSync(folder, { recursive: true })
    const xml = '<cartridge schema="1" id="' + id + '"><title>Title</title>' +
      '<runtime type="web" network="' + network + '"/></cartridge>'
    fs.writeFileSync(path.join(folder, 'cartridge.xml'), xml)
    fs.writeFileSync(path.join(folder, 'index.html'), '<script>throw Error()</script>')
    return folder
  }
  return { root, library, create, select: () => selectedFolder(root, library) }
}

test('CART-01 discovery deduplicates the same ID with padded local attributes', t => {
  const { create, select } = setup(t)
  const first = create('First', ' example.one ', ' offline ')
  create('Second', 'example.one')
  const { choices, skipped } = select()
  assert.equal(skipped, 1)
  assert.equal(choices.length, 1)
  assert.equal(choices[0].id, 'example.one')
  assert.equal(locate(choices[0]), first)
})

test('CART-01 discover visible immediate projects in order and keep the first valid ID', t => {
  const { select, create, root } = setup(t)
  create('Z', 'example.z')
  const broken = create('A', 'example.a')
  fs.unlinkSync(path.join(broken, 'index.html'))
  const chosen = create('B', 'example.a')
  create('C', 'example.a')
  create('D', 'example.online', 'https')
  create('MyShOpS', 'example.reserved')
  create('Content.asar', 'example.archive')
  create('.ignore', 'example.hidden')
  create('Parent/Grandchild', 'example.deep')
  fs.symlinkSync(chosen, path.join(root, 'Alias'), 'junction')
  const { choices, skipped, direct } = select()
  assert.deepEqual(choices.map(c => c.id), ['example.a', 'example.online', 'example.z'])
  assert.equal(skipped, 2)
  assert.equal(direct, false)
  assert.equal(locate(choices[0]), chosen)
  assert.ok(!JSON.stringify(choices).includes(root))
  assert.throws(() => locate({ ...choices[0] }))
  assert.throws(() => new GameSearch(root, ['example.a']).inspect(chosen))
  assert.throws(() => new GameSearch(root).inspect(path.join(root, 'Parent/Grandchild')))
})

test('CART-01 a direct declaration supersedes the list even if it is broken', t => {
  const { select, create, root, library } = setup(t)
  create('Example', 'example.a')
  const child = select().choices[0]
  fs.writeFileSync(path.join(root, 'cartridge.xml'), 'bad')
  assert.deepEqual(select(), { choices: [], skipped: 1, direct: true })
  assert.throws(() => locate(child))
  create('', 'example.root')
  assert.equal(locate(select().choices[0]), root)
  assert.throws(() => selectedFolder(path.dirname(root), library))
  assert.throws(() => selectedFolder(library, library))
})

test('HOME-13 refuse stale or linked results and bound the combined declaration size', t => {
  const { select, create, root } = setup(t)
  const folder = create('Example', 'example.a')
  const result = select().choices[0]
  fs.appendFileSync(path.join(folder, 'cartridge.xml'), ' ')
  assert.throws(() => locate(result))
  const next = select().choices[0]
  fs.renameSync(folder, folder + '-old')
  fs.cpSync(folder + '-old', folder, { recursive: true })
  assert.throws(() => locate(next))
  const linked = path.join(folder, 'index.html')
  fs.unlinkSync(linked)
  fs.linkSync(path.join(folder + '-old', 'index.html'), linked)
  assert.equal(select().choices.length, 0)
  fs.unlinkSync(linked)
  const search = new GameSearch(root)
  search.remaining = 4
  assert.throws(() => search.inspect(folder + '-old'))
})
