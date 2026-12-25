'use strict'

const field = (object, key) => Object.hasOwn(object, key) ? object[key] : undefined
const pair = n => String(n).padStart(2, '0')
const keyFor = (year, month, day) => String(year).padStart(4, '0') + '-' + pair(month + 1) + '-' + pair(day)
const dateKey = date => keyFor(date.getFullYear(), date.getMonth(), date.getDate())
const civilKey = date => keyFor(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
const validDay = key => /^\d{4}-\d{2}-\d{2}$/.test(key) && !key.startsWith('0000-') && civilKey(civilDay(key)) === key

// Dates already recorded in a local time zone are calendar labels. Keep
// them stable, even for a day skipped entirely in a later time zone.
function civilDay(key) {
  const [year, month, day] = key.split('-').map(Number)
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return date
}

function localDate(year, month, day, hour = 12) {
  // Date's multi-argument constructor adds 1900 to two-digit years.
  const date = new Date(2000, 0, 1, hour)
  date.setFullYear(year, month, day)
  return date
}
const noon = key => {
  const [year, month, day] = key.split('-').map(Number)
  return localDate(year, month - 1, day)
}

function shift(key, days, months = 0) {
  const date = civilDay(key)
  if (months) {
    const last = new Date(date)
    last.setUTCMonth(date.getUTCMonth() + months + 1, 0)
    date.setUTCMonth(date.getUTCMonth() + months, Math.min(date.getUTCDate(), last.getUTCDate()))
  }
  date.setUTCDate(date.getUTCDate() + days)
  return civilKey(date)
}

function calendar(key, firstWeekday) {
  const date = civilDay(key)
  date.setUTCDate(1)
  const offset = (date.getUTCDay() - firstWeekday + 7) % 7
  return Array.from({ length: 42 }, (_, i) => shift(civilKey(date), i - offset))
}

function formatDuration(ms, compact, spoken) {
  if (!(ms > 0)) return spoken ? 'No play time' : '0m'
  function units(value, name) {
    return spoken ? value + ' ' + name + (value === 1 ? '' : 's') : value + name[0]
  }
  const minutes = Math.floor(ms / 60000)
  if (!minutes && compact) return spoken ? 'Less than a minute' : '<1m'
  if (!minutes) return units(Math.max(1, Math.floor(ms / 1000)), 'second')
  if (minutes < 60) return units(minutes, 'minute')
  return units(Math.floor(minutes / 60), 'hour') + (minutes % 60 ? ' ' + units(minutes % 60, 'minute') : '')
}

const duration = (ms, compact = false) => formatDuration(ms, compact, false)
const spokenDuration = (ms, compact = false) => formatDuration(ms, compact, true)

function emptyRecord(title) {
  return { title, days: {}, lastPlayed: null, revision: null, unread: false }
}

function revision(game) {
  return JSON.stringify([game.version, game.updated, game.entryHash])
}

function lastDay(item) {
  if (!Number.isFinite(item.lastPlayed)) return
  const date = new Date(item.lastPlayed)
  if (Number.isFinite(date.getTime())) return dateKey(date)
}

function newerDate(game, day) {
  return !!(day && game.updated && game.updated > day)
}

function recordDay(entry, elapsed, end) {
  if (!Number.isFinite(elapsed) || elapsed <= 0 || !Number.isFinite(end)) return
  let cursor = end - elapsed
  while (cursor < end) {
    const date = new Date(cursor)
    const key = dateKey(date)
    const next = Math.min(end, localDate(date.getFullYear(), date.getMonth(), date.getDate() + 1, 0).getTime())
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
            !validDay(key) || !Number.isFinite(value) || value <= 0)) {
        throw new Error('Invalid day in play history')
      }
    }
  }

  entry(game) {
    return field(this.records, game.id) || emptyRecord(game.title)
  }

  status(game) {
    const item = this.entry(game)
    const updated = item.revision == null ? newerDate(game, lastDay(item)) : item.revision !== revision(game)
    return { unplayed: item.lastPlayed == null, unread: !!item.unread || updated }
  }

  // Where only a last-played date exists, the first known revision
  // becomes the baseline unless the game is already marked or newer.
  // Batch the change on library refresh. Rendering a menu never writes.
  rememberRevisions(games) {
    const touched = []
    try {
      for (const game of games) {
        const item = field(this.records, game.id)
        if (!item || item.revision != null || item.unread) continue
        const day = lastDay(item)
        if (!day || newerDate(game, day)) continue
        touched.push([item, Object.hasOwn(item, 'revision'), item.revision])
        item.revision = revision(game)
      }
      if (touched.length) this.storage.write()
    } catch (error) {
      for (const [item, present, value] of touched) {
        if (present) item.revision = value
        else delete item.revision
      }
      throw error
    }
  }

  markUnread(game) {
    const item = this.entry(game)
    const recorded = Object.hasOwn(this.records, game.id)
    const flagged = Object.hasOwn(item, 'unread')
    const previous = item.unread
    item.unread = true
    this.records[game.id] = item
    try {
      this.storage.write()
    } catch (error) {
      // The active play timer may still refer to this exact record.
      // A rejected mark must not leak into the next checkpoint.
      if (!recorded) delete this.records[game.id]
      else if (!flagged) delete item.unread
      else item.unread = previous
      throw error
    }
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

  // Keep the live shelf order, then append removed titles with recorded
  // play time in ID order. A bookmark alone has no calendar entry.
  filters(games) {
    const result = games.map(({ id, title, cover }) => ({ id, title, cover }))
    const installed = new Set(result.map(item => item.id))
    for (const id of Object.keys(this.records).sort()) {
      const item = this.records[id]
      if (!installed.has(id) && Object.keys(item.days).length) result.push({ id, title: item.title })
    }
    return result
  }

  ranking(games, prefix, filter) {
    const result = []
    for (const [index, game] of this.filters(games).entries()) {
      if (filter && game.id !== filter) continue
      const { total } = summary(this.entry(game), prefix)
      if (total) result.push({ ...game, total, index })
    }
    return result.sort((a, b) => b.total - a.total || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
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

module.exports = { History, orders, summary, dateKey, validDay, shift, calendar, duration, spokenDuration, civilDay, recordDay }
