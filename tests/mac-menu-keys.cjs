'use strict'
const assert = require('node:assert/strict')
const { windowCheck } = require('./mac-window.cjs')
const { checkResults } = require('./recorded.cjs')
const { shortcut } = require('../src/console/keys.cjs')

const characters = [...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)),
  'é', 'Ü', 'ı', 'İ', 'π', 'л', '家', 'ß', '©']
const panels = ['home', 'controllers', 'gallery', 'stats', 'shop', 'settings']
const inputs = { characters, panels, code: 'KeyP' }

function compare() {
  return windowCheck('MenuKeyCheck.swift', '                switch event.charactersIgnoringModifiers?.lowercased()',
    '\n            }\n        }\n        guard let action else', inputs)
}

function check(live = false) {
  const results = {}
  for (const name of panels) {
    const menu = name === 'home' ? {} : { layer: { key: name } }
    if (name === 'shop') menu.shopTrack = 'example.ogg'
    // Hold the physical key constant. Each character is the layout's
    // reported text, independent of where the key sits on a US keyboard.
    results[name] = characters.map(key => {
      const input = { code: inputs.code, key, shift: key !== key.toLowerCase() }
      const action = shortcut(input, 'home', true, menu)
      assert.equal(shortcut(input, 'home', false, menu), action)
      // The Mac panels interpret Close as Today and Hide Controls.
      if (action === 'today' || action === 'hideControls') return 'close'
      return action || ''
    })
  }
  checkResults('menuKeys', inputs, results, live ? compare() : undefined)
  return { characters: characters.length, comparisons: characters.length * panels.length }
}

if (require.main === module) console.log(JSON.stringify(check(true)))
module.exports = () => check()
