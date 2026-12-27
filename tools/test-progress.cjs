'use strict'
const fs = require('node:fs')
const path = require('node:path')

// Supplement the standard reporter in the private runner log. File ordinals
// are 1-based in sorted order for the tested revision. Never emit a title,
// path, exception, argument or test-provided value as a diagnostic.
const root = path.resolve(__dirname, '../tests')
const files = fs.readdirSync(root).filter(name => name.endsWith('.test.cjs')).sort()
module.exports = async function * (events) {
  for await (const { type, data } of events) {
    if (!['test:dequeue', 'test:complete'].includes(type) || !data.file) continue
    const file = path.resolve(data.file)
    if (path.dirname(file) !== root) continue
    const n = files.indexOf(path.basename(file)) + 1
    if (!n || !Number.isSafeInteger(data.line) || data.line < 1 || data.line > 9999) continue
    const status = type === 'test:dequeue' ? 'start' : data.details?.passed ? 'end' : 'fail'
    yield 'Test marker ' + status + ' ' + n + ' ' + data.line + '\n'
  }
}
