'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { parse, single, structure, optional } = require('../src/packages/xml.cjs')

const read = (string, max = 65536) => parse(Buffer.from(string), max)

test('PAD-02 bounded XML reads declarations, comments and escapes without secondary expansion', () => {
  const root = read('\uFEFF<?xml version="1.0" encoding=\'utf-8\' standalone="yes"?>\r\n' +
    '<!--data--><controller a="A&#x21;&amp;amp;&gt;&lt;&quot;&apos; \t\r\n&#9;">\n' +
    '<!-- note --><field>&#x1F3AE; &amp; &#35;</field><children/><children /> </controller >\n<!--end-->')
  assert.equal(root.attrs.a, 'A!&amp;><"\'   \t')
  assert.equal(Object.getPrototypeOf(root.attrs), null)
  assert.equal(optional(root, 'field'), '🎮 & #')
  assert.equal(optional(root, 'other'), undefined)
  assert.equal(root.comments, true)
  assert.throws(() => structure(root))
  assert.throws(() => single(root, 'children'))
  structure(root, ['a'], ['field', 'children'])
  assert.equal(read('<item constructor="abc"/>').attrs.constructor, 'abc')
})

test('PAD-02 reject ambiguous documents, invalid UTF-8, declarations, attributes, text and entity syntax', () => {
  for (const value of ['', Buffer.from([60, 97, 62, 192, 175, 60, 47, 97, 62]), ' <a/>tail',
    '<_/>', '<a/> <b/>', 'x<a/>', '<a><b/></c>', '<a b="a"b="c"/>', '<a c="a" c="b"/>', '<a>&x;</a>',
    '<a>&lt</a>', '<a>&#0;</a>', '<a>&#xD800;</a>', '<a>&#x110000;</a>', '<a>&#-1;</a>', '<a>&#X41;</a>',
    '<a xmlns="example"/>', '<a xmlns:bad="url"/>', '<x:a/>', '<a xml:id="1"/>', '<a __proto__="x"/>',
    '<?xml version="1.0" encoding="UTF-16"?><a/>', ' <?xml version="1.0"?><a/>',
    '<?xml version="1.1"?><a/>', '<?xml version=\'1.0"?><a/>', '<?other?><a/>', '<a><?pi?></a>',
    '<!DOCTYPE a><a/>', '<!ENTITY b "a"><a/>', '<a><![CDATA[<>]]></a>', '<a>x]]></a>', '<a b="<"/>',
    '<a>\uffff</a>', '<a>\u0000</a>', '<a><!-----></a>', '<a><!-- -- --></a>', '<!---->']) {
    assert.throws(() => read(value), String(value))
  }
  for (const field of ['<b> </b>', '<b a="a"/>', '<b><!--x-->1</b>', '<b>1<c/></b>', '<b>line\nbreak</b>']) {
    assert.throws(() => optional(read('<a>' + field + '</a>'), 'b'))
  }
})

test('PAD-02 normalize XML line endings before counting headers, attributes and character references', () => {
  const prefix = '<?xml version="1.0"'
  const header = prefix + '\r\n'.repeat(254 - prefix.length) + '?>'
  const root = read(header + '\r\n<test\rname="a\r\nb\rc&#13;d">A\r\nB\rC&#13;D</test>')
  assert.equal(root.attrs.name, 'a b c\rd')
  assert.equal(root.text, 'A\nB\nC\rD')
  assert.throws(() => read(header.replace('?>', ' ?>') + '<test/>'))
})

test('SHOP-01 apply structural budgets during the read', () => {
  const nested = n => '<a>'.repeat(n) + '</a>'.repeat(n)
  const repeated = n => '<a>' + '<b/>'.repeat(n) + '</a>'
  const fields = n => '<a ' + Array.from({length: n}, (_, i) => 'k' + i + '="x"').join(' ') + '/>'
  read(nested(16))
  read(repeated(4095))
  read(fields(32))
  assert.throws(() => read(nested(17)))
  assert.throws(() => read(repeated(4096)))
  assert.throws(() => read(fields(33)))
  assert.throws(() => read('<!-- -->'.repeat(4096) + '<a/>'))
  assert.throws(() => read('<a>🎮</a>', 10))
  read('<a>🎮</a>', 11)
})
