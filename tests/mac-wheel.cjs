'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { createHash } = require('node:crypto')
const { spawnFixtureSync } = require('./fixture-input.cjs')
const { readDirect } = require('../src/packages/files.cjs')
const { readers } = require('./mac-readers.cjs')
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
  return readers(({ home, env, compile }) => {
    const file = path.resolve(__dirname, '../.local/inputs/wheel/Sources/TeleOS/ConsoleWindow.swift')
    const bytes = readDirect(file, 32768)
    assert.equal(createHash('sha256').update(bytes).digest('hex'),
      'd91644c3499aefe2d7e64274b86230e9dace58f8d24c94e94b456197bc1e4396')
    const source = bytes.toString('utf8')
    const start = source.indexOf('    func scrollSelection(')
    const end = source.indexOf('    var acceptsCommands:', start)
    assert.ok(start >= 0 && end > start)
    const fixture = fs.readFileSync(path.join(__dirname, 'WheelCheck.swift'), 'utf8')
    const exe = compile(fixture.replace('    // Insert the verified method here.', () => source.slice(start, end)))
    const result = spawnFixtureSync(exe, [], { env, cwd: home, input: JSON.stringify(steps),
      encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'inherit'] })
    if (result.error) throw result.error
    assert.equal(result.status, 0)
    return JSON.parse(result.stdout)
  })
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
