'use strict'

const field = (object, key) => Object.hasOwn(object, key) ? object[key] : undefined
const pair = n => String(n).padStart(2, '0')
const dateKey = date => date.getFullYear() + '-' + pair(date.getMonth() + 1) + '-' + pair(date.getDate())
const noon = key => {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day, 12)
}

function shift(key, days, months = 0) {
  const date = noon(key)
  if (months) {
    const last = new Date(date.getFullYear(), date.getMonth() + months + 1, 0, 12).getDate()
    date.setMonth(date.getMonth() + months, Math.min(date.getDate(), last))
  }
  date.setDate(date.getDate() + days)
  return dateKey(date)
}

function calendar(key, firstWeekday) {
  const date = noon(key)
  date.setDate(1)
  const offset = (date.getDay() - firstWeekday + 7) % 7
  return Array.from({ length: 42 }, (_, i) => shift(dateKey(date), i - offset))
}

function duration(ms, compact = false) {
  if (!(ms > 0)) return '0m'
  const minutes = Math.floor(ms / 60000)
  if (!minutes) return compact ? '<1m' : Math.max(1, Math.floor(ms / 1000)) + 's'
  if (minutes < 60) return minutes + 'm'
  return Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + minutes % 60 + 'm' : '')
}

function emptyRecord(title) {
  return { title, days: {}, lastPlayed: null, revision: null, unread: false }
}

function revision(game) {
  return JSON.stringify([game.version, game.updated, game.entryHash])
}

function recordDay(entry, elapsed, end) {
  if (!Number.isFinite(elapsed) || elapsed <= 0 || !Number.isFinite(end)) return
  let cursor = end - elapsed
  while (cursor < end) {
    const date = new Date(cursor)
    const key = dateKey(date)
    const next = Math.min(end, new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime())
    if (!(next > cursor)) break
    entry.days[key] = (entry.days[key] || 0) + (next - cursor)
    cursor = next
  }
}

function summary(entry, prefix = '') {
  let total = 0
  let peak = null
  let peakTime = 0
  const dates = Object.keys(entry.days).filter(key => key.startsWith(prefix)).sort()
  for (const key of dates) {
    const time = entry.days[key]
    total += time
    if (time >= peakTime) {
      peak = key
      peakTime = time
    }
  }
  return { total, activeDays: dates.length, first: dates[0], last: dates.at(-1), peak, peakTime }
}

const orders = ['Home order', 'Alphabetical', 'First played', 'Last played', 'Play time',
  'Days played', 'Last updated', 'Players']

class History {
  constructor(storage, clock = { now: () => performance.now(), wall: Date.now }) {
    this.storage = storage
    this.clock = clock
    this.records = storage.values.records ??= {}
    this.playing = null
    if (Array.isArray(this.records) || typeof this.records !== 'object') throw new Error('Invalid play history')
    for (const item of Object.values(this.records)) {
      if (typeof item?.title !== 'string' || !item.days || typeof item.days !== 'object' || Array.isArray(item.days) ||
          Object.entries(item.days).some(([key, value]) =>
            !/^\d{4}-\d{2}-\d{2}$/.test(key) || dateKey(noon(key)) !== key || !Number.isFinite(value) || value <= 0)) {
        throw new Error('Invalid day in play history')
      }
    }
  }

  entry(game) {
    return field(this.records, game.id) || emptyRecord(game.title)
  }

  status(game) {
    const item = this.entry(game)
    return { unplayed: item.lastPlayed === null,
      unread: item.unread || (item.revision !== null && item.revision !== revision(game)) }
  }

  markUnread(game) {
    const item = this.entry(game)
    item.unread = true
    this.records[game.id] = item
    this.storage.write()
  }

  start(game) {
    if (this.playing) this.pause()
    const item = this.entry(game)
    this.records[game.id] = item
    item.title = game.title
    item.lastPlayed = this.clock.wall()
    item.revision = revision(game)
    item.unread = false
    this.playing = { item, since: Math.floor(this.clock.now()) }
    this.storage.write()
  }

  checkpoint() {
    if (!this.playing || this.playing.interrupted) return
    const now = Math.floor(this.clock.now())
    const elapsed = now - this.playing.since
    if (!(elapsed > 0)) return
    recordDay(this.playing.item, elapsed, this.clock.wall())
    this.playing.since = now
    this.storage.write()
  }

  pause() {
    this.checkpoint()
    this.playing = null
  }

  sheet(open) {
    if (!this.playing || !!this.playing.interrupted === open) return
    if (open) this.checkpoint()
    else this.playing.since = Math.floor(this.clock.now())
    this.playing.interrupted = open
  }

  timeline(id) {
    const days = {}
    const entries = Object.entries(this.records).filter(([name]) => !id || name === id)
    for (const [, item] of entries) {
      for (const [key, time] of Object.entries(item.days)) days[key] = (days[key] || 0) + time
    }
    return days
  }

  shelf(games) {
    return [...games].sort((a, b) => {
      const left = this.entry(a).lastPlayed
      const right = this.entry(b).lastPlayed
      if (left == null || right == null) return Number(left != null) - Number(right != null)
      return right - left
    })
  }

  ordered(games, index) {
    if (!index) return [...games]
    const records = new Map(games.map(game => [game, summary(this.entry(game))]))
    const latest = game => this.entry(game).lastPlayed ??
      (records.get(game).last ? noon(records.get(game).last).getTime() : -Infinity)
    return [...games].sort((a, b) => {
      const first = records.get(a)
      const second = records.get(b)
      switch (orders[index]) {
        case 'Alphabetical': return a.title.localeCompare(b.title, undefined, { numeric: true })
        case 'First played': return (first.first || 'z').localeCompare(second.first || 'z')
        case 'Last played': return latest(b) - latest(a)
        case 'Play time': return second.total - first.total
        case 'Days played': return second.activeDays - first.activeDays
        case 'Last updated': return (b.updated || '').localeCompare(a.updated || '')
        case 'Players': return b.maxPlayers - a.maxPlayers
        default: return 0
      }
    })
  }
}

module.exports = { History, orders, summary, dateKey, shift, calendar, duration, noon, recordDay }
