'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { readers } = require('./mac-readers.cjs')
const { InputGate, beganInput, neutral } = require('../src/input/gate.cjs')
const { centered, GameInputs } = require('../src/input/frames.cjs')
const { Seats } = require('../src/input/seats.cjs')

// Normalized, synthetic positions. Include values that are exactly a
// threshold when stored by the Mac controller framework as a Float.
const reports = []
function sample(fields = {}) {
  reports.push({ ...neutral, cancel: false, suppress: false, ...fields })
}
const buttons = (...indices) => neutral.buttons.map((_, i) => Number(indices.includes(i)))
sample({ home: true })
sample()
for (const index of neutral.buttons.keys()) {
  for (const other of [[], [8], [9], [4, 5], [12, 14], [8, 9]]) {
    const pressed = { buttons: buttons(index, ...other) }
    sample(pressed)
    sample(pressed)
    sample({ ...pressed, capture: true })
    sample({ ...pressed, home: true, capture: true })
    sample()
  }
}
for (const x of [.11, .3, .31, .35, .38, .46, .5, .54, .55, .63, .75, 1]) {
  for (const y of [0, .31, .35, .46, .55, .63, 1]) {
    for (const sign of [1, -1]) {
      const axes = [sign * x, -sign * y, y, x].map(Math.fround)
      sample({ axes })
      sample({ axes, cancel: true })
      sample({ axes: [sign, 0, 0, 0] })
      sample({ axes })
      sample({ axes, suppress: true })
      sample()
    }
  }
}
for (const value of [.29, .30, .31, .50, .51]) {
  const analog = Array.from(neutral.buttons)
  analog[6] = Math.fround(value)
  sample({ buttons: analog, suppress: true })
  sample({ buttons: analog })
  sample()
}

const seats = []
for (let cycle = 0; cycle < 12; cycle++) {
  for (let key = 1; key <= 7; key++) seats.push([0, key])
  for (let slot = 0; slot < 4; slot++) seats.push([2, slot, (slot + cycle) % 4])
  for (const key of [6, 2, 1, 4, 7, 5, 3]) {
    seats.push([1, key], [2, key % 4, (key + 1) % 4])
  }
}

readers(({ home, env, compile }) => {
  const exe = compile(fs.readFileSync(path.join(__dirname, 'InputCheck.swift')))
  const result = spawnSync(exe, [], {
    env, cwd: home, input: JSON.stringify({ reports, seats }), encoding: 'utf8',
    timeout: 30000, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'inherit']
  })
  if (result.error) throw result.error
  assert.equal(result.status, 0)
  const { traces, moves, visible } = JSON.parse(result.stdout)
  const slots = new Seats()
  const actual = seats.map(([op, a, b]) => {
    let value = 0
    if (op === 0) value = slots.add(a, a)
    else if (op === 1) slots.remove(a)
    else value = Number(slots.move(a, b))
    return [value, ...slots.slots.map(id => id ?? -1)]
  })
  assert.deepEqual(actual, moves)
  const masks = []
  for (let count = 1; count <= 4; count++) {
    for (let mask = 0; mask < 16; mask++) {
      const game = new GameInputs(4)
      game.limit(count)
      game.update(Array.from({ length: 4 }, (_, i) => mask & (1 << i) ? { id: 'Pad', ...neutral } : null))
      masks.push(game.visible().map(frame => frame?.index ?? -1))
    }
  }
  assert.deepEqual(masks, visible)

  let index = 0
  for (const flip of [false, true]) {
    const gate = new InputGate()
    for (const [step, state] of reports.entries()) {
      if (state.suppress) gate.suppress()
      const last = gate.state
      const now = step * 1000
      const action = gate.accept(state, flip, now)
      if (state.cancel) gate.cancel()
      const flags = [gate.repeating, centered(state), beganInput(gate.state, last)]
      const ticks = [339, 341, 455, 457].map(delta => gate.tick(now + delta))
      const row = [...flags.map(n => n ? '1' : '0'), ...[action, ...ticks].map(name => name ?? '')]
      assert.deepEqual(row, traces[index++], JSON.stringify({ step, state, flip }))
    }
  }
  assert.equal(index, traces.length)
  console.log(JSON.stringify({ traces: index, moves: moves.length, masks: masks.length }))
})
