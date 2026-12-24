'use strict'
const assert = require('node:assert/strict')
const { compare } = require('./mac-readers.cjs')
const { packageVersion, compareVersions, githubSource } = require('../src/packages/identity.cjs')
const { tagMatches } = require('../src/updates/releases.cjs')
const { validBranch, quiet } = require('../src/updates/history.cjs')

// Compare pure parsers. No host, repository or Git installation is queried.
const base = 'https://github.com/'
const sources = []
for (const prefix of [base, base.toUpperCase(), 'git@github.com:', 'ssh://git@github.com/', 'http://github.com/']) {
  for (const path of ['a/b', 'A-2/B.c_d.git/', 'A/B.GIT', 'A/-.git', '-a/b', 'o--n/r', 'o-/r',
    'o/.x', 'o/b.', 'o/b.git.git', 'o/a//', 'o/b/c', 'o/b?x', 'o/b#v', 'o/b%20', 'o/bé',
    'a'.repeat(39) + '/b', 'a'.repeat(40) + '/b', 'o/' + 'x'.repeat(100), 'o/' + 'x'.repeat(101)]) {
    sources.push(prefix + path)
  }
}
const characters = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i))
characters.push('\u0085', '\u00a0', '\u1680', '\u2003', '\u200b', '\u200d', '\u2028', '\u2029', '\u3000', '\ufeff')
const branches = ['', 'HEAD', 'head', '-a', '.a', 'a.', 'a..b', 'a.lock', 'a.LOCK', 'a//b', 'a/-b', 'a/b.lock',
  'a'.repeat(40), '0'.repeat(40), '1'.repeat(39), 'A'.repeat(40), 'x'.repeat(220), 'x'.repeat(221)]
for (const c of characters) {
  sources.push(c + base + 'A/B' + c, base + 'A' + c + 'a/B', base + 'A/B' + c + 'b')
  branches.push('test' + c + 'topic')
}

const versions = ['', ' 1', '1 ', 'v1', '1.0.0.0', '00', '01', '1..1', '1.', '.2', '3a', '1-02', '1-',
  '1+', '1+z+', '1-é', '1.0-rc.1+Build.01', '1-b.1', '1-b.20', '1-b.111', '1-b.z', '1-b.A', '1-b.Z',
  '0+01', '0-0', '0--', '0-1-1', '9'.repeat(32), '1'.repeat(33)]
for (const core of ['0', '1', '1.0', '1.0.0', '1.1', '1.1.1', '10', '9007199254740992', '9007199254740993']) {
  for (const pre of ['', '-rc', '-rc.1', '-rc.11']) {
    for (const build of ['', '+1', '+B.02']) versions.push(core + pre + build)
  }
}
const tags = ['v', 'V1', 'vv1', '1-rc', 'v0.0.0', '1.1.0', 'v1.0.0+B.02', '1.0.0+b.02', 'v1+1', 'v1.0+01',
  '1+', 'v1.0-alpha.1', '2.0.0', 'v9007199254740993', '9'.repeat(32), 'v0+01', 'v1+1.lock', 'v1+1.LOCK']
const messages = []
const directive = 'TeleOS-Update: quiet'
for (const end of ['\n', '\r\n', '\r']) {
  for (const header of ['', 'Title', 'Title\n', 'Title\n\nDescription']) {
    for (const block of [directive, directive.toLowerCase(), directive + ' ', 'TeleOS-Update: Quiet',
      'Extra: value\n' + directive, 'Extra:\u0301word\n' + directive, directive + '\nExtra: \t',
      directive + '\n' + directive, directive + '\n\nAnother: value', directive + '\n \t\n']) {
      messages.push([header, '', block].join('\n').replaceAll('\n', end))
    }
  }
}

const expected = compare('Identity', { sources, versions, tags, branches, messages })
function parse(read) {
  try { return read() } catch { return null }
}
let index = 0
for (const input of sources) {
  for (const clone of [false, true]) {
    const result = parse(() => githubSource(input, clone).url)
    assert.equal(result, expected.urls[index++], JSON.stringify({ input, clone }))
  }
}
assert.deepEqual(branches.map(validBranch), expected.branches)
assert.deepEqual(messages.map(quiet), expected.quiet)
assert.deepEqual(versions.map(v => parse(() => packageVersion(v).normalized)), expected.normalized)
const valid = versions.filter((_, i) => expected.normalized[i] !== null)
for (const [i, a] of valid.entries()) {
  assert.deepEqual(valid.map(b => compareVersions(a, b)), expected.ordering[i], a)
}
for (const [i, tag] of tags.entries()) {
  assert.deepEqual(versions.map(v => parse(() => tagMatches(tag, v)) ?? false), expected.matches[i], tag)
}
console.log(JSON.stringify({ urls: index, branches: branches.length, messages: messages.length,
  versions: versions.length, pairs: valid.length ** 2, tags: tags.length * versions.length }))
