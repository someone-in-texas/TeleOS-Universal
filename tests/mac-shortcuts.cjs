'use strict'
const assert = require('node:assert/strict')
const { spawnFixtureSync } = require('./fixture-input.cjs')
const { readers } = require('./mac-readers.cjs')
const { checkResults } = require('./recorded.cjs')
const { actions, Shortcuts } = require('../src/console/shortcuts.cjs')

// Compare logical chords only. No keyboard events, preferences or
// shortcuts belonging to the current desktop are needed.
const swift = String.raw`import Foundation

@main
struct Check {
    static func main() throws {
        let keys = try JSONDecoder().decode([String].self, from: FileHandle.standardInput.readDataToEndOfFile())
        var rows = [[String]]()
        for action in ShortcutAction.allCases {
            rows.append([action.rawValue, action.title, action.defaultShortcut.display])
            for key in keys {
                for flags in 0...15 {
                    var bindings = KeyboardShortcuts()
                    let chord = KeyChord(key, modifiers: .init(rawValue: UInt8(flags)))
                    let problem = bindings.assign(chord, to: action)
                    rows.append([problem ?? "", bindings[action]?.display ?? "", bindings.action(for: chord)?.rawValue ?? ""])
                }
            }
        }
        FileHandle.standardOutput.write(try JSONEncoder().encode(rows))
    }
}
`

const keys = [...Array.from({ length: 95 }, (_, index) => String.fromCharCode(32 + index)),
  '\r', '\t', '\b', '\n', 'é', 'ø', 'л', 'Я', 'γ', '日', '中', '§', '★', '€', 'ß', '\u0302', '\u200d', '🎵', 'aa']

function reference({ home, env, compile }) {
  const result = spawnFixtureSync(compile(swift), [], {
    env, cwd: home, input: JSON.stringify(keys), encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL',
    stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: 2 * 1024 * 1024
  })
  if (result.error) throw result.error
  assert.equal(result.status, 0)
  return { bindings: JSON.parse(result.stdout) }
}

function check(live = false) {
  const bindings = []
  const modifiers = Array.from({ length: 16 }, (_, mask) => mask)
  for (const [action, title] of Object.entries(actions)) {
    bindings.push([action, title, new Shortcuts(true).hint(action)])
    for (const raw of keys) {
      for (const mask of modifiers) {
        const shortcuts = new Shortcuts(true)
        const chord = { key: raw.toLowerCase(), modifiers: mask }
        const problem = shortcuts.assign(action, chord)
        const owner = raw === '\r' && mask === 1
          ? shortcuts.command({ meta: true, code: 'Enter', key: raw }) : shortcuts.owner(chord)
        bindings.push([problem ?? '', shortcuts.hint(action), owner ?? ''])
      }
    }
  }
  const inputs = { actions: Object.keys(actions), keys, modifiers }
  checkResults('shortcuts', inputs, { bindings }, live ? readers(reference) : undefined)
  return { defaults: inputs.actions.length, assignments: bindings.length - inputs.actions.length }
}

if (require.main === module) console.log(JSON.stringify(check(true)))
module.exports = () => check()
