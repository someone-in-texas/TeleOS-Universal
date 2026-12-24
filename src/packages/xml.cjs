'use strict'

// Deliberately small manifest grammar. Read only captured UTF-8 bytes. No
// namespace bindings, DTD, external entities, stylesheets, resource fetching
// or execution. Schema readers must still check every field.
const header = /^<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(["'])1\.0\1(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(["'])[uU][tT][fF]-8\2)?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(["'])(?:yes|no)\3)?[ \t\r\n]*\?>/
const forbidden = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff\uD800-\uDFFF]/u
const literals = new Map([['lt', '<'], ['gt', '>'], ['amp', '&'], ['quot', '"'], ['apos', "'"]])

function check(value, message = 'Invalid package XML') {
  if (!value) throw new Error(message)
}

function decode(value) {
  return value.replace(/&(?:(amp|quot|apos|lt|gt|#[0-9]+|#x[0-9a-fA-F]+);)?/g, (_, code) => {
    check(code)
    if (literals.has(code)) return literals.get(code)
    const n = code[1] === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1))
    check(n >= 0 && n <= 0x10ffff)
    const text = String.fromCodePoint(n)
    check(!forbidden.test(text))
    return text
  })
}

function parse(bytes, limit, local) {
  check(bytes instanceof Uint8Array && bytes.byteLength && bytes.byteLength <= limit, 'Invalid manifest size')
  const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  check(!forbidden.test(source) && !/<!\s*(?:DOCTYPE|ENTITY)/i.test(source))
  const declaration = header.exec(source.slice(0, 512))?.[0] ?? ''
  check(declaration.replace(/\r\n/g, '\n').length <= 256)
  let pos = declaration.length
  check(!source.includes('<?', pos) && (local || !source.includes('<![CDATA[')))
  let count = 0
  const token = /[a-zA-Z][a-zA-Z0-9_-]{0,63}/y
  function take(literal) {
    if (!source.startsWith(literal, pos)) return false
    pos += literal.length
    return true
  }
  function space() {
    const start = pos
    while (source[pos] === ' ' || source[pos] === '\t' || source[pos] === '\n' || source[pos] === '\r') pos++
    return pos !== start
  }
  function name() {
    token.lastIndex = pos
    const key = token.exec(source)?.[0]
    check(key && key !== 'xmlns')
    pos = token.lastIndex
    return key
  }
  function comment() {
    if (!take('<!--')) return false
    const stop = source.indexOf('--', pos)
    check(++count <= 4096 && stop >= 0 && source[stop + 2] === '>')
    pos = stop + 3
    return true
  }
  function padding() {
    do { space() } while (comment())
  }
  function element(depth, inline = false) {
    check(depth <= 16 && ++count <= 4096 && take('<'))
    const tag = name()
    // A minimum in an ignored extension or inside a title must never
    // disappear when the installed reader takes the field's stringValue.
    if (local) check(tag !== local.reserved || depth === 2, 'Nested package requirement')
    const field = depth === 2 && local
    const label = inline || (field && local.stringValue(tag))
    const literal = label || (field && local.literals.has(tag))
    const attrs = Object.create(null)
    const node = { tag, attrs, children: [], text: '', comments: false }
    let fields = 0
    while (true) {
      const gap = space()
      if (take('/>')) return node
      if (take('>')) break
      check(gap && ++fields <= 32)
      const key = name()
      if (local) check(key !== local.reserved, 'Misplaced package requirement')
      space()
      check(!Object.hasOwn(attrs, key) && take('='))
      space()
      const quote = source[pos++]
      check(quote === '"' || quote === "'")
      const end = source.indexOf(quote, pos)
      check(end >= pos)
      const value = source.slice(pos, end)
      check(!value.includes('<'))
      attrs[key] = decode(value.replace(/\r\n|[\t\r\n]/g, ' '))
      pos = end + 1
    }
    while (!take('</')) {
      const start = pos
      if (comment()) {
        node.comments = true
        // Foundation includes XML comment content in an element's
        // stringValue. Keep character references in comments literal.
        if (label) node.text += source.slice(start + 4, pos - 3).replace(/\r\n?/g, '\n')
      } else if (literal && take('<![CDATA[')) {
        const end = source.indexOf(']]>', pos)
        check(++count <= 4096 && end >= pos)
        // CartridgeKit leaves these characters and line endings literal.
        node.text += source.slice(pos, end)
        pos = end + 3
      } else if (source[pos] === '<') {
        const child = element(depth + 1, label)
        if (label) {
          // Only text survives. An inner runtime, for example, never
          // becomes a declaration or changes the root network policy.
          node.mixed = true
          node.text += child.text
        } else node.children.push(child)
      } else {
        const end = source.indexOf('<', pos)
        check(end > pos)
        const text = source.slice(pos, end)
        check(!text.includes(']]>'))
        node.text += decode(text.replace(/\r\n?/g, '\n'))
        pos = end
      }
    }
    check(name() === tag)
    space()
    check(take('>'))
    return node
  }
  padding()
  const root = element(1)
  padding()
  check(pos === source.length)
  return root
}

function structure(node, attributes = [], children = [], trim = value => value.trim()) {
  check(!trim(node.text) && Object.keys(node.attrs).every(key => attributes.includes(key)) &&
    node.children.every(n => children.includes(n.tag)), 'Unexpected manifest content')
}

function single(node, tag) {
  const found = node.children.filter(child => child.tag === tag)
  check(found.length <= 1, 'Duplicate manifest field')
  return found[0]
}

function plain(value, limit = 120) {
  check(typeof value === 'string' && value && value.length <= limit * 2 && [...value].length <= limit &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value), 'Expected a single line of text')
  return value
}

function leaf(node, tag) {
  const child = single(node, tag)
  if (!child) return
  check(!child.children.length && !child.comments && !Object.keys(child.attrs).length)
  return child.text
}

function optional(node, tag, limit, trim = true) {
  const text = leaf(node, tag)
  if (text === undefined) return
  return plain(trim ? text.trim() : text, limit)
}

// CartridgeKit trims only XML whitespace around the ASCII version.
// JavaScript trim also strips NBSP and BOM, masking invalid requirements.
function minimumVersion(node) {
  const text = leaf(node, 'minimumTeleOSVersion')
  if (text === undefined) return
  check(!/[^\t\r\n\x20-\x7e]/.test(text), 'Invalid minimum TeleOS version')
  return plain(text.trim(), 32)
}

module.exports = { parse, check, plain, single, structure, leaf, optional, minimumVersion }
