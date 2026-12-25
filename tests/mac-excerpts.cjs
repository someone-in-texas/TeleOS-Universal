'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnFixtureSync } = require('./fixture-input.cjs')
const { readers } = require('./mac-readers.cjs')
const { checkResults } = require('./recorded.cjs')
const { previewLog } = require('../src/packages/preview-log.cjs')

function documents() {
  const bodies = []
  for (const part of ['e\u0301', 'a\u0301\u0304', '1️⃣', '🧑', '👨‍👩‍👧‍👦', '👍🏽', '🇮🇳', '春', 'z', '\u200b', '\u200d']) {
    for (const length of [0, 1, 3997, 3998, 3999, 4000]) bodies.push('x'.repeat(length) + part + 'tail')
    for (const length of [4001, 1600]) bodies.push(part.repeat(length) + 'stop')
  }
  bodies.push('A longer evening', '<p>a</p><p>two</p>', '<h2>Title</h2><script>Never()</script>',
    '<p>Try &amp; &quot;go&quot;</p>', '<p>a\u2028b \u202ec\u200bd</p>', 'e&#x301;', '<p>a \u00a0 word</p>',
    'a\u200bb', '\u200d', '<p>x</p><br><p>y</p>', 'x'.repeat(3999) + ' test', 'x'.repeat(3998) + ' test',
    'x'.repeat(3998) + ' e\u0301', 'a'.repeat(3990) + '👩‍💻'.repeat(9))
  return bodies.map(body => '<!doctype html><html><body>' + body + '</body></html>')
}

// The extractor is private. Compile its unmodified declaration inside a
// test entry point with the verified CartridgeKit files and no shop client.
function reference(inputs) {
  return readers(({ home, env, compile }) => {
    const source = fs.readFileSync(path.join(home, 'Sources/CartridgeKit/ShopPreview.swift'), 'utf8')
    const start = source.indexOf('    private static func plainLog(_ bytes: Data) -> String? {')
    const end = source.indexOf('\n    }', start)
    assert.ok(start > 0 && end > start)
    const exe = compile([
      'import Foundation',
      '@main enum Excerpts {',
      source.slice(start, end + 6),
      '    static func main() throws {',
      '        let bytes = FileHandle.standardInput.readDataToEndOfFile()',
      '        let html = try JSONDecoder().decode([String].self, from: bytes)',
      '        let answers = html.map { plainLog(Data($0.utf8)) }',
      '        FileHandle.standardOutput.write(try JSONEncoder().encode(answers))',
      '    }',
      '}'
    ].join('\n'))
    const result = spawnFixtureSync(exe, [], { env, cwd: home, input: JSON.stringify(inputs),
      encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'inherit'] })
    if (result.error) throw result.error
    assert.equal(result.status, 0)
    return JSON.parse(result.stdout)
  })
}

function check(live = false) {
  const inputs = documents()
  const text = inputs.map(source => previewLog(Buffer.from(source)) ?? null)
  checkResults('excerpts', inputs, { text }, live ? { text: reference(inputs) } : undefined)
  return text.length
}

if (require.main === module) console.log(check(true), 'developer excerpts compared')
module.exports = () => check()
