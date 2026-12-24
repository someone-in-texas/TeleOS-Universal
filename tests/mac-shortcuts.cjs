'use strict'
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { readers } = require('./mac-readers.cjs')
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

readers(({ home, env, compile }) => {
  const result = spawnSync(compile(swift), [], {
    env, cwd: home, input: JSON.stringify(keys), encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL',
    stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: 2 * 1024 * 1024
  })
  if (result.error) throw result.error
  assert.equal(result.status, 0)
  const expected = JSON.parse(result.stdout)
  let index = 0
  for (const [action, title] of Object.entries(actions)) {
    assert.deepEqual([action, title, new Shortcuts(true).hint(action)], expected[index++])
    for (const raw of keys) {
      for (let modifiers = 0; modifiers < 16; modifiers++) {
        const bindings = new Shortcuts(true)
        const chord = { key: raw.toLowerCase(), modifiers }
        const problem = bindings.assign(action, chord)
        const owner = raw === '\r' && modifiers === 1
          ? bindings.command({ meta: true, code: 'Enter', key: raw }) : bindings.owner(chord)
        assert.deepEqual([problem ?? '', bindings.hint(action), owner ?? ''], expected[index++],
          JSON.stringify({ action, raw, modifiers }))
      }
    }
  }
  assert.equal(index, expected.length)
  console.log(JSON.stringify({ defaults: Object.keys(actions).length, assignments: index - Object.keys(actions).length }))
})
