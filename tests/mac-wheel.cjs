'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { windowCheck } = require('./mac-window.cjs')
const { checkResults } = require('./recorded.cjs')

// Test both axes, exact ties, small changes around the threshold, sign
// changes and momentum in the middle and at the end of a gesture.
const steps = []
const deltas = [-79, -50, -49, -25, -0.5, 0, 0.5, 25, 49, 50, 79]
function step(scrollingDeltaX, scrollingDeltaY, phase, momentumPhase = '', hasPreciseScrollingDeltas = true) {
  steps.push({ scrollingDeltaX, scrollingDeltaY, phase, momentumPhase, hasPreciseScrollingDeltas })
}
for (const x of deltas) {
  for (const y of deltas) {
    step(x, y, 'began')
    step(-y, -x, 'changed', 'changed')
    step(y, x, 'changed')
    step(0.5, -0.5, 'changed')
    step(-x, y, 'changed')
    step(x, -y, 'changed')
    step(x, y, 'none', 'ended')
    step(x, y, 'none', '', false)
  }
}

function compare() {
  return windowCheck('WheelCheck.swift', '    func scrollSelection(', '    var acceptsCommands:', steps)
}

function check(live = false) {
  const source = fs.readFileSync(path.join(__dirname, '../src/console/ui/pointer.js'), 'utf8')
  const create = vm.runInNewContext(source + '\nwheelNavigation')
  const results = {}
  for (const name of ['home', 'gallery', 'shop']) {
    const view = { phase: 'home', foreground: true, browsing: name === 'shop' }
    if (name !== 'home') view.panel = { key: view.browsing ? 'browseShop' : 'gallery' }
    const wheel = create()
    results[name] = steps.map((event, index) => wheel({
      deltaX: -event.scrollingDeltaX, deltaY: -event.scrollingDeltaY, timeStamp: index * 10,
      phase: event.phase, momentum: !!event.momentumPhase, deltaMode: event.hasPreciseScrollingDeltas ? 0 : 1,
      preventDefault() {}
    }, view) || '')
  }
  checkResults('wheel', steps, results, live ? compare() : undefined)
  return { events: steps.length, comparisons: steps.length * Object.keys(results).length }
}

if (require.main === module) console.log(JSON.stringify(check(true)))
module.exports = () => check()
