'use strict'

// A token is one live connection. The optional, process-local hardware key
// is only a preference. Reconnecting never inherits an active connection.
class Seats {
  slots = Array(4).fill(null)
  preferred = new Map()
  keys = new Map()
  waiting = []

  add(token, key) {
    if (this.keys.has(token)) throw new Error('Repeated connection')
    this.keys.set(token, key)
    return this.assign(token)
  }

  assign(token) {
    const open = this.slots.indexOf(null)
    if (open < 0) {
      this.waiting.push(token)
      return -1
    }
    const key = this.keys.get(token)
    const saved = this.preferred.get(key)
    const index = this.slots[saved] === null ? saved : open
    this.slots[index] = token
    if (key) this.preferred.set(key, index)
    return index
  }

  remove(token) {
    if (!this.keys.delete(token)) return -1
    this.waiting = this.waiting.filter(id => id !== token)
    const index = this.slots.indexOf(token)
    if (index >= 0) {
      this.slots[index] = null
      if (this.waiting.length) this.assign(this.waiting.shift())
    }
    return index
  }

  move(from, to) {
    if (![from, to].every(i => Number.isInteger(i) && i >= 0 && i < 4) ||
        from === to || this.slots[from] === null) return false
    const source = this.slots[from]
    this.slots[from] = this.slots[to]
    this.slots[to] = source
    for (const index of [from, to]) {
      const key = this.keys.get(this.slots[index])
      if (key) this.preferred.set(key, index)
    }
    return true
  }
}

module.exports = { Seats }
