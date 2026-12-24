'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { Wishlist, hash } = require('../src/console/wishlist.cjs')
const { Discovery } = require('../src/console/discovery.cjs')

const local = (id, folder = id) => ({ id, kind: 'game', label: 'Moon', folder, entryID: 'game/folder/' + folder, packageID: id })
function shop(id, ...items) {
  return { id, key: hash('catalog/' + id), name: 'Examples', channel: 'included',
    items: Object.fromEntries(items.map(i => [i.id, i])), shelves: [{ name: 'Featured', ids: items.map(i => i.id) }] }
}
function remote(fields = {}) {
  return { id: 'sample.game', entryID: 'game/https://github.com/example/studio/Arcade', label: 'Winter',
    repository: 'https://github.com/Example/Studio', packageID: 'sample.game', kind: 'game',
    identity: { owner: '1', repository: '3' }, commit: 'a'.repeat(40), ...fields }
}
const setup = (...shops) => ({ home: { shops, profiles: [], game: { id: 'sample.one' } },
  storage: { values: {}, write() {} } })

test('SHOP-09 local folders are specific to a shop, remain after removal and persist only opaque source evidence', () => {
  const item = local('sample.demo', 'packages/Original')
  const first = shop('example.a', item), second = shop('example.b', item)
  const list = new Wishlist()
  list.toggle(first, item)
  assert.equal(list.contains(first, item), true)
  assert.equal(list.contains(second, item), false)
  assert.equal(list.items[0].id, hash(first.key + '\n' + item.entryID))
  assert.doesNotMatch(JSON.stringify(list.items), /sample|packages|Original|example/)
  const next = new Wishlist(JSON.parse(JSON.stringify(list.items)))
  assert.equal(next.matches([second])[0].listing, undefined)
  assert.equal(next.matches([second, first])[0].shop, first)
  next.remove(next.items[0].id)
  assert.equal(next.size, 0)
  assert.equal(list.size, 1)
})

test('SHOP-09 prefer the original shop, preserve the numeric identity and reject a stale toggle', () => {
  const item = remote()
  const first = shop('first', item)
  const list = new Wishlist()
  list.toggle(first, item)
  assert.equal(list.items[0].origin, hash('1/3'))
  assert.equal(list.items[0].package, hash('sample.game'))
  assert.equal(list.items[0].id, hash(item.entryID))
  assert.doesNotMatch(JSON.stringify(list.items), /github|sample|Arcade|aaaaaaa/)
  const second = shop('second', remote({ commit: 'b'.repeat(40) }))
  assert.equal(list.matches([second, first])[0].shop, first)
  assert.equal(list.matches([second])[0].shop, second)
  for (const update of [{ packageID: undefined }, { packageID: 'sample.other' }, { identity: undefined },
    { identity: { owner: '2', repository: '3' } }, { kind: 'controller' }]) {
    const changed = remote(update)
    const current = shop('first', changed)
    assert.equal(list.matches([current])[0].listing, undefined)
    assert.throws(() => list.toggle(current, changed), /identity/)
    assert.throws(() => list.toggle(current, item), /current/)
  }
  const unknown = remote({ packageID: undefined, identity: undefined })
  const partial = new Wishlist()
  partial.toggle(shop('first', unknown), unknown)
  assert.equal(partial.matches([second])[0].listing, undefined)
  assert.equal(partial.matches([first])[0].listing, item)
})

test('SHOP-09 store and reopen wishlist titles with combining accents within the shop text budget', () => {
  const title = 'e\u0301'.repeat(80)
  const item = remote({ label: '\u200b' + title + '\u0085' })
  const wish = new Wishlist()
  wish.toggle(shop('first', item), item)
  const [saved] = new Wishlist(JSON.parse(JSON.stringify(wish.items))).items
  assert.equal(saved.title, title)
  for (const invalid of [title + 'x', '🇺🇸'.repeat(41), 'a\u200bb', '\u0085Arcade']) {
    assert.throws(() => new Wishlist([{ ...saved, title: invalid }]))
  }
})

test('SHOP-09 bound saved items, omit source-like captions and reject malformed saved data', () => {
  for (const label of ['@person', 'packages/one', 'Bearer sample', 'github.com', 'Example', 'Studio', '\n', 'x'.repeat(81)]) {
    const item = remote({ label })
    const wish = new Wishlist()
    wish.toggle(shop('first', item), item)
    assert.equal(wish.items[0].title, 'Game')
  }
  const item = remote()
  const raw = { id: hash('book'), kind: 'game', title: 'Game', shopKey: hash('catalog') }
  for (const saved of [null, {}, [null], [raw, raw], [{ ...raw, title: 'private/path' }], [{ ...raw, id: '1' }],
    [{ ...raw, origin: null }], [{ ...raw, trusted: true }], [{ ...raw, kind: 'system' }]]) {
    assert.throws(() => new Wishlist(saved))
  }
  const items = Array.from({ length: 1024 }, (_, i) => ({ ...raw, id: hash(String(i)) }))
  const list = new Wishlist(items)
  assert.throws(() => list.toggle(shop('one', item), item), /make room/)
  assert.throws(() => new Wishlist([...items, raw]))
  list.remove(items[0].id)
  list.toggle(shop('one', item), item)
  assert.equal(list.size, 1024)
})

test('SHOP-06 arrivals depend on source membership and automatic Home notices respect quiet shops', () => {
  const first = remote()
  const a = shop('first', first)
  const { home, storage } = setup(a)
  const initial = new Discovery(home, storage)
  assert.equal(initial.notice, null)
  initial.mark(a)
  initial.notifications(a)
  assert.equal(new Discovery(home, storage).notice, 'Shop marked as unread')
  initial.visit(a)
  home.shops = [shop('first', remote({ commit: 'b'.repeat(40) }))]
  const pinOnly = new Discovery(home, storage)
  assert.equal(pinOnly.notice, null)
  const next = shop('first', first, local('sample.new'))
  home.shops = [next]
  const updated = new Discovery(home, storage)
  assert.equal(updated.notice, null)
  assert.equal(updated.unread(next), true)
  assert.equal(updated.arrivals(next).length, 1)
  updated.notifications(next)
  assert.equal(updated.notice, 'New arrivals')
  updated.mark(next)
  assert.equal(updated.unread(next), false)
  assert.equal(new Discovery(home, storage).notice, null)
})

test('SHOP-06 reuse immutable arrival lists only until the catalog or the visited sources change', () => {
  const first = Object.freeze(local('sample.original'))
  const next = Object.freeze(local('sample.arrival'))
  const { home, storage } = setup(shop('first', first))
  const data = new Discovery(home, storage)
  const update = shop('first', first, next)
  Object.freeze(update.items)
  home.shops[0] = update
  const arrivals = data.arrivals(update)
  assert.deepEqual(arrivals, [next])
  assert.equal(data.arrivals(update), arrivals)
  assert.throws(() => arrivals.pop())
  data.notifications(update)
  assert.equal(data.notice, null)
  assert.equal(data.arrivals(update), arrivals)
  storage.write = () => { throw new Error('Full') }
  assert.throws(() => data.visit(update), /Could not save/)
  assert.equal(data.arrivals(update), arrivals)
  storage.write = () => {}
  data.visit(update)
  assert.deepEqual(data.arrivals(update), [])
  const changing = local('sample.arrival')
  update.items = Object.freeze({ [changing.id]: changing })
  assert.deepEqual(data.arrivals(update), [])
  changing.entryID = 'game/folder/Other'
  assert.deepEqual(data.arrivals(update), [changing])
  Object.freeze(changing)
  assert.deepEqual(data.arrivals(update), [changing])
  update.items = Object.freeze({ [first.id]: first })
  assert.deepEqual(data.arrivals(update), [])
})

test('SHOP-06 preserve curated shelves followed by nonempty categories and sorted genres', () => {
  const one = { ...local('sample.one'), genre: 'Racing', details: { maxPlayers: 2 } }
  const two = { ...local('sample.two'), genre: 'Arcade' }
  const pad = { ...local('sample.pad'), kind: 'controller', entryID: 'controller/folder/Pad' }
  const catalog = shop('first', one, two, pad)
  const { home, storage } = setup(shop('first', one))
  new Discovery(home, storage)
  home.shops = [catalog]
  const state = new Discovery(home, storage)
  const names = () => state.shelves(catalog, new Set([one.id])).map(s => s.name)
  assert.deepEqual(names(), ['Featured', 'New arrivals', 'Updates', 'Installed', 'Multiplayer', 'Controllers', 'Arcade', 'Racing'])
  catalog.shelves.push({ name: 'controllers', ids: [pad.id] }, { name: 'Arcade', ids: [one.id] })
  state.visit(catalog)
  assert.deepEqual(names(), ['Featured', 'controllers', 'Arcade', 'Updates', 'Installed', 'Multiplayer', 'Arcade', 'Racing'])
  home.profiles.push(pad)
  assert.deepEqual(state.shelves(catalog).find(s => s.name === 'Installed').ids, [one.id, pad.id])
  const displayed = state.shelves(catalog, new Set(), item => item.id === two.id ?
    { ...item, genre: 'Flight', details: { maxPlayers: 4 } } : item)
  assert.deepEqual(displayed.find(s => s.name === 'Multiplayer').ids, [one.id, two.id])
  assert.deepEqual(displayed.find(s => s.name === 'Flight').ids, [two.id])
  assert.equal(catalog.items[two.id].genre, 'Arcade')
})

test('SHOP-06 group equivalent genres and keep the first spelling and the original game order', () => {
  const one = { ...local('a'), genre: 'Cafe\u0301' }
  const two = { ...local('b'), genre: 'Café' }
  const three = { ...local('c'), genre: 'Cafe' }
  const store = shop('first', one, two, three)
  const { home, storage } = setup(store)
  const state = new Discovery(home, storage)
  assert.deepEqual(state.shelves(store).slice(1), [
    { key: 'genre/Cafe', name: 'Cafe', ids: ['c'] },
    { key: 'genre/Café', name: 'Cafe\u0301', ids: ['a', 'b'] }
  ])
  store.shelves.push({ name: 'CAFÉ', ids: ['a', 'b'] })
  assert.equal(state.shelves(store).length, 3)
  store.shelves[1].ids.reverse()
  assert.equal(state.shelves(store).length, 4)
})

test('SHOP-06 suppress a duplicate genre shelf only for equivalent names and the same titles', () => {
  const game = local('game')
  const store = shop('first', game)
  const { home, storage } = setup(store)
  const state = new Discovery(home, storage)
  for (const [shelf, genre, same] of [
    ['É', 'e\u0301', true], ['É', 'e', false], ['Straße', 'STRASSE', true], ['ß', 'ẞ', true],
    ['ı', 'i', false], ['I', 'İ', false], ['Σ', 'ς', true], ['ﬀ', 'ff', true], ['FF', 'ＦＦ', false]
  ]) {
    store.shelves[0].name = shelf
    game.genre = genre
    assert.equal(state.shelves(store).length, same ? 1 : 2, shelf)
  }
})

test('SHOP-09 keep changes in one library, preserve prior data on rejection and block malformed state', () => {
  const item = remote()
  const first = shop('first', item), second = shop('second')
  const { home, storage } = setup(first, second)
  const state = new Discovery(home, storage)
  state.enter(second)
  state.wish(first, item)
  const again = new Discovery(home, storage)
  assert.equal(again.selected, second)
  assert.equal(again.wishlist.contains(first, item), true)
  assert.equal(new Discovery(home, setup().storage).wishlist.size, 0)
  const previous = JSON.stringify(storage.values)
  storage.write = () => { throw new Error('no space') }
  assert.throws(() => again.wish(first, item))
  assert.equal(again.wishlist.size, 1)
  assert.equal(JSON.stringify(storage.values), previous)
  const invalid = { version: 1, shops: [null], wishes: [] }
  storage.values.discover = invalid
  const closed = new Discovery(home, storage)
  assert.equal(closed.readOnly, true)
  assert.throws(() => closed.wish(first, item))
  assert.equal(storage.values.discover, invalid)
})
