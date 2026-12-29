'use strict'
const assert = require('node:assert/strict')
const { checkResults } = require('./recorded.cjs')
const { compare } = require('./mac-readers.cjs')
const { sources } = require('./mac-navigation.cjs')
const { windowSource } = require('./mac-window.cjs')
const { shortcut } = require('../src/console/keys.cjs')
const { ConsoleMenu, tools } = require('../src/console/menu.cjs')

function section(source, first, after) {
  const start = source.indexOf(first)
  const end = source.indexOf(after, start)
  assert.ok(start >= 0 && end > start, first)
  return source.slice(start, end)
}

function insertFocus(template) {
  const { navigation, home } = sources()
  const tools = section(home, 'enum HomeTool: Int {', '\n    var name:') + '\n}'
  const observer = section(home, 'var tool: HomeTool?', '\n    @Published var panel:')
  const enabled = section(home, '    func isToolEnabled(', '\n    var issues:')
  const keys = section(windowSource(), '        case 48:', '\n')
  const move = section(navigation, '        if fromController && tool == .fullScreen {', '\n    }')
  const focus = section(navigation, '    func focusTool(', '\n    func perform(')
  return template.replace('// Insert the Home tools here.', () => tools)
    .replace('// Insert the selection observer here.', () => observer)
    .replace('    // Insert the availability check here.', () => enabled)
    .replace('        // Insert the Tab key here.', () => keys)
    .replace('        // Insert the Home navigation here.', () => move)
    .replace('    // Insert the focus methods here.', () => focus)
}

const starts = [], moves = []
const games = [0, 1, 2].map(i => ({ id: 'example.' + i, title: 'Game ' + i }))
const row = [...tools, 'library']
for (let card = 0; card <= games.length; card++) {
  for (const shortcut of [null, ...tools.keys()]) {
    for (const library of [false, true]) starts.push({ card, shortcut, library })
  }
}
for (const key of ['up', 'down', 'left', 'right', 'back', 'tab']) {
  moves.push({ key, pad: false })
  if (key !== 'tab') moves.push({ key, pad: true })
}

const buttons = [{ key: 'select', pad: true }]
for (const key of ['details', 'close']) {
  for (const pad of [false, true]) buttons.push({ key, pad })
}

function position(menu) {
  const index = row.indexOf(menu.focus)
  assert.ok(index >= 0 || menu.focus === menu.card)
  return [menu.cards.indexOf(menu.card), index]
}

function step(menu, { key, pad }) {
  const power = pad && key === 'up' && menu.focus === menu.card
  const card = menu.card
  menu.action(key === 'tab' ? shortcut({ code: 'Tab' }, 'home', false, menu) : key, pad)
  if (power) {
    // 3.0.2 adds a route above the shelf. The pinned 2.1.0 reader
    // stayed on this card. Check both legs before resuming its trace.
    assert.equal(menu.focus, 'power')
    assert.equal(menu.card, card)
    menu.action('down', true)
    assert.equal(menu.focus, card)
  }
  assert.ok(!menu.layer)
  return position(menu)
}

function check(live = false) {
  const paths = [], requests = []
  const menu = new ConsoleMenu({ game: games[0], games }, { values: {}, write() {} }, 'linux-x64')
  function reset(start) {
    menu.dismissPanels()
    menu.suspendedID = undefined
    menu.point('settings')
    menu.point(menu.cards[start.card])
    if (start.shortcut !== null) menu.point(tools[start.shortcut])
    if (start.library) menu.point('library')
  }
  for (const start of starts) {
    for (const first of moves) {
      for (const second of moves) {
        reset(start)
        paths.push([...step(menu, first), ...step(menu, second)])
      }
    }
    for (const { key, pad } of buttons) {
      reset(start)
      if (key === 'select' && menu.focus !== 'full') continue
      // A suspended game makes the Mac Close request observable as a
      // confirmation in Universal. Never actually close the game.
      menu.suspendedID = games[0].id
      assert.equal(menu.action(key, pad), undefined)
      const request = menu.layer ? ['details', 'confirmClose'].indexOf(menu.layer.key) + 1 : 0
      if (menu.layer) assert.ok(request)
      requests.push([...position(menu), request])
    }
  }
  const inputs = { starts, moves, buttons }
  checkResults('focus', inputs, { paths, requests }, live ? compare('Focus', inputs, insertFocus) : undefined)
  return { starts: starts.length, paths: paths.length, requests: requests.length }
}

if (require.main === module) console.log(JSON.stringify(check(true)))
module.exports = () => check()
