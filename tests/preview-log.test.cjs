'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { previewLog } = require('../src/packages/preview-log.cjs')

test('SHOP-03 the developer excerpt is plain text with no scripts, navigation or control characters', () => {
  const input = '<!doctype html><html><head><title>News</title><style>.test {}</style></head><body>' +
    '<div title=">">New &amp; old</div><!-- private --><script>if (1 < 3) fetch("/now")</script>' +
    '<iframe>More</iframe><template><canvas>Code</canvas></template><svg><text>Image</text></svg>' +
    '<p>Welcome&#x20;back\tto &#127939;!\u202e &#x202e;Again.</p><a href="https://example.org">Thanks</a></body></html>'
  assert.equal(previewLog(Buffer.from(input)), 'New & old Welcome back to 🏃! Again. Thanks')
  assert.equal(previewLog(Buffer.from('🥇'.repeat(8192))), '🥇'.repeat(4000))
  assert.equal(previewLog(Buffer.from('<p>one</p><p>two</p>')), 'one two')
})

test('SHOP-03 unavailable excerpts do not expose binary, declarations or unfinished scripts', () => {
  for (const input of ['<head>secret', '<script>alert(1)', 'Hi</svg>', 'hi<bad', '\0', 'one<?xml ?>',
    '<!doctype docs><p>x', '<!ENTITY hi>', '<!-- secret', '<style>code', '<iframe>'.repeat(60), '<br>',
    'a'.repeat(131073), [255, 254]]) {
    assert.equal(previewLog(Buffer.from(input)), undefined)
  }
})
