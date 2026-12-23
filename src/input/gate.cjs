'use strict'
const { centered } = require('./frames.cjs')

const neutral = Object.freeze({ home: false, capture: false, buttons: Object.freeze(Array(16).fill(0)),
  axes: Object.freeze([0, 0, 0, 0]) })

function beganInput(state, last) {
  if (state.home || (state.buttons[8] > .5 && state.buttons[9] > .5)) return false
  if (state.buttons.some((n, i) => n > .5 && last.buttons[i] <= .5)) return true
  const pushed = (axes, i) => Math.hypot(axes[i], axes[i + 1]) >= .55
  return [0, 2].some(i => pushed(state.axes, i) && !pushed(last.axes, i))
}

// One gate per connection. All times here are monotonic milliseconds.
class InputGate {
  state = neutral
  waiting = true
  repeatAt = Infinity

  get repeating() {
    return !!this.direction && this.repeatAt !== Infinity
  }

  cancel() { this.repeatAt = Infinity }

  suppress() {
    this.waiting ||= !centered(this.state)
    this.state = neutral
    this.direction = undefined
    this.cancel()
  }

  accept(state, flip, now) {
    if (this.waiting) {
      if (centered(state)) this.waiting = false
      return
    }
    const last = this.state
    this.state = state
    const down = i => state.buttons[i] > .5
    const press = i => down(i) && last.buttons[i] <= .5
    if ((state.home && !last.home) || (down(8) && down(9) && (press(8) || press(9)))) {
      this.direction = undefined
      return 'home'
    }
    if (state.home) return

    const x = down(14) ? -1 : down(15) ? 1 : state.axes[0]
    const y = down(12) ? -1 : down(13) ? 1 : state.axes[1]
    const horizontal = this.direction === 'left' || this.direction === 'right'
    const vertical = this.direction === 'up' || this.direction === 'down'
    const bias = horizontal ? .08 : vertical ? -.08 : 0
    let move
    if (Math.abs(x) > (horizontal ? .31 : .46) && Math.abs(x) + bias >= Math.abs(y)) {
      move = x < 0 ? 'left' : 'right'
    } else if (Math.abs(y) > (vertical ? .31 : .46)) move = y < 0 ? 'up' : 'down'
    const changed = move !== this.direction
    this.direction = move
    if (changed) this.repeatAt = now + 340
    if (state.capture && !last.capture) return 'capture'
    if (press(flip ? 1 : 0) || press(9)) return 'select'
    if (press(flip ? 0 : 1)) return 'back'
    if (press(flip ? 3 : 2)) return 'details'
    if (press(flip ? 2 : 3)) return 'close'
    if (press(4)) return 'previous'
    if (press(5)) return 'next'
    if (changed) return move
  }

  tick(now) {
    if (!this.direction || now < this.repeatAt) return
    this.repeatAt = now + 115
    return this.direction
  }
}

class NavigationPriority {
  desktopUntil = -Infinity
  firstUntil = -Infinity

  desktop(now, motion) {
    this.desktopUntil = Math.max(this.desktopUntil, now + (motion ? 400 : 900))
  }

  accept(player, now, hasFirst, promoting) {
    if (now < this.desktopUntil) return false
    if (player !== 0) return promoting || !hasFirst || now >= this.firstUntil
    this.firstUntil = now + 2000
    return true
  }
}

module.exports = { InputGate, NavigationPriority, beganInput, neutral }
