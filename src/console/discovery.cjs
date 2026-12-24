'use strict'
const { Wishlist, shopKey, sourceID, digest, hash } = require('./wishlist.cjs')

function checked(value) {
  if (!value) throw new Error('Check the saved shop preferences.')
}

function membership(shop) {
  return Object.values(shop.items).map(item => hash(sourceID(item)))
}

// The Mac selector compares row titles without case, preserving accents
// and width. Fold one scalar at a time so a final sigma and sharp S can
// match, keeping the Unicode distinction between dotted and dotless I.
function titleKey(value) {
  return Array.from(value.normalize('NFD'), c => c === 'ı' ? c : c.toLowerCase().toUpperCase()).join('').normalize()
}

function record(shop) {
  return { key: shopKey(shop), visited: membership(shop), quiet: false, reminder: false }
}

function parse(raw) {
  const prefs = new Map()
  if (raw === undefined) return { prefs, wishlist: new Wishlist() }
  checked(raw?.version === 1 && (raw.last === undefined || digest(raw.last)) &&
    Array.isArray(raw.shops) && Array.isArray(raw.wishes) && raw.shops.length <= 128)
  for (const row of raw.shops) {
    checked(row && digest(row.key) && !prefs.has(row.key) && typeof row.quiet === 'boolean' &&
      typeof row.reminder === 'boolean' && Array.isArray(row.visited) && row.visited.length <= 128 &&
      row.visited.every(digest) && new Set(row.visited).size === row.visited.length)
    prefs.set(row.key, { key: row.key, quiet: row.quiet, reminder: row.reminder, visited: [...row.visited] })
  }
  return { prefs, wishlist: new Wishlist(raw.wishes), last: raw.last }
}

function installed(home, item) {
  if (item.kind === 'controller') return home.profiles.find(profile => profile.id === item.id)
  return (home.games || [home.game]).find(game => game.id === item.id)
}

// A changed pin or shelf order does not count as a new source. A quiet
// subscription still shows arrivals within Discover and permits reminders.
class Discovery {
  constructor(home, storage) {
    this.home = home
    this.storage = storage
    this.readOnly = false
    let data
    try { data = parse(storage.values.discover) } catch {
      data = parse()
      this.readOnly = true
    }
    this.prefs = data.prefs
    this.wishlist = data.wishlist
    this.last = data.last
    const missing = home.shops.filter(shop => !this.prefs.has(shopKey(shop)))
    if (missing.length && !this.readOnly) {
      const next = new Map(this.prefs)
      for (const shop of missing) {
        const row = record(shop)
        next.set(row.key, row)
      }
      // Early developer snapshots stored only package IDs for the single
      // included shop. Keep that old field intact and recover exact matches.
      const initial = home.shops.find(s => s.channel === 'included')
      const previous = storage.values.wishlist
      if (storage.values.discover === undefined && initial && Array.isArray(previous)) {
        for (const item of Object.values(initial.items)) {
          if (previous.includes(item.id)) this.wishlist.toggle(initial, item)
        }
      }
      try { this.commit(next) } catch { this.readOnly = true }
    }
  }

  commit(prefs = this.prefs, wishes = this.wishlist, last = this.last) {
    checked(!this.readOnly && prefs.size <= 128)
    const { values } = this.storage
    const before = values.discover
    values.discover = { version: 1, shops: [...prefs.values()], wishes: wishes.items, last: last ?? undefined }
    try {
      this.storage.write()
    } catch {
      if (before === undefined) delete values.discover
      else values.discover = before
      throw new Error('Could not save the shop preferences. Your previous choices are unchanged.')
    }
    this.prefs = prefs
    this.wishlist = wishes
    this.last = last
  }

  get selected() {
    return this.home.shops.find(shop => shopKey(shop) === this.last) || this.home.shops[0]
  }

  enter(shop) {
    if (!this.readOnly && this.last !== shopKey(shop)) this.commit(this.prefs, this.wishlist, shopKey(shop))
  }

  subscription(kind, key, selected) {
    const next = new Map(this.prefs)
    if (kind === 'remove') next.delete(key)
    else if (kind === 'add' || !next.has(key)) next.set(key, record(selected))
    this.commit(next, this.wishlist, selected ? shopKey(selected) : null)
  }

  state(shop) { return this.prefs.get(shopKey(shop)) || record(shop) }

  arrivals(shop) {
    const visited = new Set(this.state(shop).visited)
    return Object.values(shop.items).filter(item => !visited.has(hash(sourceID(item))))
  }

  unread(shop) {
    return this.state(shop).reminder || this.arrivals(shop).length > 0
  }

  get notice() {
    const { shops } = this.home
    if (shops.some(shop => !this.state(shop).quiet && this.arrivals(shop).length)) return 'New arrivals'
    if (shops.some(shop => this.state(shop).reminder)) return 'Shop marked as unread'
    return null
  }

  update(shop, changes) {
    const next = new Map(this.prefs)
    next.set(shopKey(shop), { ...this.state(shop), ...changes })
    this.commit(next)
  }

  notifications(shop) { this.update(shop, { quiet: !this.state(shop).quiet }) }

  mark(shop) {
    if (this.arrivals(shop).length) this.visit(shop)
    else this.update(shop, { reminder: !this.state(shop).reminder })
  }

  visit(shop) {
    if (!this.readOnly && this.unread(shop)) this.update(shop, { visited: membership(shop), reminder: false })
  }

  wish(shop, listing) {
    const next = new Wishlist(this.wishlist.items)
    next.toggle(shop, listing)
    this.commit(this.prefs, next)
  }

  remove(id) {
    const next = new Wishlist(this.wishlist.items)
    next.remove(id)
    this.commit(this.prefs, next)
  }

  shelves(shop, updates = new Set(), display = item => item) {
    const result = []
    const labels = new Map()
    function add(key, name, ids) {
      if (!ids.length || result.some(s => s.key === key)) return
      const label = titleKey(name)
      const rows = labels.get(label) ?? []
      if (rows.some(row => row.length === ids.length && row.every((id, i) => id === ids[i]))) return
      rows.push(ids)
      labels.set(label, rows)
      result.push({ key, name, ids })
    }
    const items = Object.values(shop.items).map(display)
    const ids = entries => entries.map(item => item.id)
    for (const shelf of shop.shelves) add('shelf/' + shelf.name.normalize(), shelf.name, shelf.ids)
    add('filter/new', 'New arrivals', ids(this.arrivals(shop)))
    add('filter/updates', 'Updates', ids(items.filter(item => updates.has(item.id))))
    add('filter/installed', 'Installed', ids(items.filter(item => installed(this.home, item))))
    add('filter/multi', 'Multiplayer', ids(items.filter(item => item.details?.maxPlayers > 1)))
    add('filter/controllers', 'Controllers', ids(items.filter(item => item.kind === 'controller')))
    const genres = new Map()
    for (const item of items) {
      if (!item.genre) continue
      const key = item.genre.normalize()
      if (!genres.has(key)) genres.set(key, { name: item.genre, ids: [] })
      genres.get(key).ids.push(item.id)
    }
    for (const key of [...genres.keys()].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))) {
      const genre = genres.get(key)
      add('genre/' + key, genre.name, genre.ids)
    }
    return result
  }
}

module.exports = { Discovery, installed }
