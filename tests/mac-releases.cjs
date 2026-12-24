'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { compare } = require('./mac-readers.cjs')
const { checkResults } = require('./recorded.cjs')
const { readDirect } = require('../src/packages/files.cjs')
const { releaseInfo } = require('../src/updates/manifest.cjs')

function read(file, digest) {
  const bytes = readDirect(path.resolve(__dirname, '..', file), 8 * 1024 * 1024)
  if (digest) assert.equal(createHash('sha256').update(bytes).digest('hex'), digest)
  return bytes.toString()
}

function declarations() {
  const game = read('vendor/contract/fixtures/Bench/cartridge.xml')
  const controller = read('vendor/contract/fixtures/Pad/Controller.xml')
  const rows = [{ kind: 'game', xml: game }, { kind: 'controller', xml: controller }]
  const versions = ['1.2.3', '2.0+rc5', '2.0-beta.1', 'Spring 9', '0', '', '01.03', '2.3.4.5', 'a'.repeat(33)]
  const minimums = [null, '2.1', '1.0.0-beta.1+3', '0', '1.04', '']
  const policies = [null, 'commit', 'version', 'release', 'wrong']
  const repos = [null, 'https://github.com/sample/one', 'https://GitHub.com/Owner/One.git', 'git@github.com:a/b',
    'https://example.com/sample/one', 'https://github.com/a/b?c', 'https://github.com/a/b#c']
  function tag(name, value) {
    return value === null ? '' : '<' + name + '>' + value + '</' + name + '>'
  }
  for (const { kind, xml } of rows.slice()) {
    const end = kind === 'game' ? '</cartridge>' : '</controller>'
    for (const version of versions) for (const policy of policies) {
      const base = kind === 'game'
        ? xml.replace('<version>1.0.0</version>', tag('version', version) + tag('updatePolicy', policy))
        : xml.replace('version="1.0" driver', 'version="' + version + '" ' +
          (policy ? 'updatePolicy="' + policy + '" ' : '') + 'driver')
      assert.ok(base.includes(kind === 'game' ? tag('version', version) : 'version="' + version + '"'))
      for (const minimum of minimums) for (const repo of repos) {
        const extra = tag('minimumTeleOSVersion', minimum) + tag('repository', repo)
        rows.push({ kind, xml: base.replace(end, extra + end) })
      }
    }
    for (const extra of [tag('minimumTeleOSVersion', '1.2'), tag('repository', 'https://github.com/sample/one')]) {
      rows.push({ kind, xml: xml.replace(end, extra + extra + end) })
    }
  }
  const pages = ['index.html', 'a/index.HTM', '../escape.html', './file.html', '%20.html',
    '/absolute.html', '../outside', 'index.js']
  for (const mode of ['https', 'offline', 'http', 'ftp', 'HTTPS', '']) for (const page of pages) {
    const xml = game.replace('network="offline"', 'network="' + mode + '"')
      .replace('entry="index.html"', 'entry="' + page + '"')
    rows.push({ kind: 'game', xml })
  }
  return rows
}

// Optional out-of-tree inputs stay outside the recorded suite. Read only
// these three verified XML files, without loading or running their assets.
function bundled() {
  const { resources } = require('../vendor/contract/profiles/official.json')
  const comet = resources.find(item => item.id === 'teleos.comet-run')
  const orbit = require('../reference/mac/orbit.json').files
  function example(kind, file) {
    const name = 'Shops/Orbit Arcade/packages/' + file
    assert.ok(orbit[name])
    return { kind, xml: read('.local/inputs/orbit/' + name, orbit[name]) }
  }
  assert.ok(comet.files['cartridge.xml'])
  return [
    { kind: 'game', xml: read('out/official/Cartridges/CometRun/cartridge.xml', comet.files['cartridge.xml']) },
    example('game', 'Orbit Relay/cartridge.xml'), example('controller', 'Orbit Pad/Controller.xml')
  ]
}

function inspect({ kind, xml }) {
  try {
    const data = releaseInfo(kind, Buffer.from(xml))
    return [data.id, data.title, data.version ?? null, data.minimum ?? null, data.policy ?? null,
      data.network, data.digest, data.upstream ?? null]
  } catch { return null }
}

function check(live = false, extras = false) {
  const inputs = declarations()
  const additional = extras ? bundled() : []
  const mac = live ? compare('Release', inputs.concat(additional)) : undefined
  const releases = inputs.map(inspect)
  checkResults('releases', inputs, { releases }, mac && { releases: mac.slice(0, inputs.length) })
  if (mac) {
    const expected = mac.slice(inputs.length)
    assert.ok(expected.every(Boolean))
    assert.deepEqual(additional.map(inspect), expected)
  }
  return { accepted: releases.filter(Boolean).length, rejected: releases.filter(row => !row).length,
    bundled: additional.length }
}

if (require.main === module) {
  const args = process.argv.slice(2)
  if (args[0] === '--show-reference') args.shift()
  if (args.length && (args.length !== 1 || args[0] !== '--bundled')) {
    throw new Error('Use node tests/mac-releases.cjs [--show-reference] [--bundled]')
  }
  console.log(JSON.stringify(check(true, args.length === 1)))
}

module.exports = () => check()
