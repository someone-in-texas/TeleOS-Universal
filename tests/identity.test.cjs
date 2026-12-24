'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { packageVersion, compareVersions, updatePolicy, githubSource } = require('../src/packages/identity.cjs')

test('UPD-06 normalize short versions, compare long digits and preserve exact display text', () => {
  const ordered = ['0', '1-alpha', '1.0-alpha.1', '1.0-alpha.beta', '1-beta', '1-beta.2', '1-beta.11',
    '1-beta.9999999999999999999999999', '1-beta.A', '1-beta.a', '1-rc.1', '1', '1.0.1', '1.1', '10',
    '9007199254740992', '9007199254740993', '9'.repeat(32)]
  for (const [i, a] of ordered.entries()) {
    for (const [j, b] of ordered.entries()) assert.equal(compareVersions(a, b), Math.sign(i - j))
  }
  const label = '12.1-beta-4.1+000.02.a'
  const entry = packageVersion(label)
  assert.equal(entry.normalized, '12.1.0-beta-4.1')
  assert.equal(entry.text, label)
  assert.equal(entry.prerelease, true)
  assert.equal(compareVersions(label, '12.1.0-beta-4.1+new'), 0)
  assert.equal(compareVersions('12', '12.0.0+001'), 0)
  assert.equal(packageVersion('1+pre-release').prerelease, false)
  for (const bad of [null, 1, '', '1.2.3.4', '0.1.00', 'v2', ' 2', '2\n', '0.0-', '2-01', '2-rc..1',
    '1.0.2+', '2++dev', '2-rc+é', '１.０', '1'.repeat(33)]) assert.throws(() => packageVersion(bad))
})

test('UPD-06 absent and commit policies preserve freeform versions, others require a package version', () => {
  for (const policy of [undefined, 'commit']) assert.equal(updatePolicy(policy, 'preview'), policy)
  for (const policy of ['version', 'release']) {
    assert.equal(updatePolicy(policy, '2.0+rc'), policy)
    for (const value of [undefined, 'preview', 'v2.0']) assert.throws(() => updatePolicy(policy, value))
  }
  for (const value of [null, '', 'Release', 'latest']) assert.throws(() => updatePolicy(value, '1'))
})

test('UPD-04 preserve GitHub display spelling, compare normalized slugs and isolate existing clone syntax', () => {
  const name = 'Example/One.Two_v2'
  const url = 'https://github.com/' + name
  for (const space of ['\u0085', '\u200b']) {
    assert.equal(githubSource(space + url + space).url, url)
    assert.throws(() => githubSource(url + space + 'other'))
  }
  for (const address of ['\ufeff' + url, url + '\ufeff']) assert.throws(() => githubSource(address))
  for (const source of [url, ' https://GitHub.com/' + name + '.GIT/ ', url + '/', url + '.git']) {
    assert.deepEqual(githubSource(source), { slug: name, url, identity: name.toLowerCase() })
  }
  for (const source of ['git@github.com:' + name, 'ssh://git@github.com/' + name + '.git']) {
    assert.throws(() => githubSource(source))
    assert.equal(githubSource(source, true).url, url)
  }
  for (const input of ['example/project', 'https://github.com.example.org/o/r', 'https://github.com:443/o/r',
    'https://@github.com/o/r', 'https://github.com/o--o/r', 'https://github.com/o/.r',
    'https://github.com/-o/r', 'https://github.com/o%2fr', 'https://github.com/o/é', 'file:///o/r',
    url + '/more', url + '//', url + '.git.git', url + '.', url + '#a', url + '?q', url + '\\..']) {
    assert.throws(() => githubSource(input, true))
  }
})
