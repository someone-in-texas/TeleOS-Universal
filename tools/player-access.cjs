'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { client, configuration, check } = require('../src/updates/local-git.cjs')
const { validBranch, validCommit } = require('../src/updates/history.cjs')
const { githubSource } = require('../src/packages/identity.cjs')
const { directory, info, readDirect } = require('../src/packages/files.cjs')

const off = Object.freeze({ override: false, website: null })
const defaultName = 'Settings/Contributor.conf'
const localName = 'Settings/Contributor.local.conf'
const siteName = 'Settings/Website.local.conf'
const defaultValue = Buffer.from('0\n')
const object = createHash('sha1').update('blob 2\0').update(defaultValue).digest('hex')

// This review is for agents working with a player source checkout.
// A valid override is one prerequisite. It never implies user consent.
// No command to create settings. No use in the console or updater.
function playerSettings(options, selection) {
  try {
    const { source, branch, commit, reviewWebsite = false } = selection
    const { root } = options
    check(validBranch(branch) && validCommit(commit))
    const expected = githubSource(source)
    check(expected.url === source)
    const git = client(options)
    const initial = configuration(git, root, branch, expected)
    const folder = path.join(root, 'Settings')
    const original = directory(folder)
    check(!info(path.join(folder, '.git')))
    const file = name => path.join(root, name)
    function verify() {
      directory(folder, original)
      check(git.line(['rev-parse', '--verify', 'HEAD^{commit}']) === commit)
      // Detect tracked, staged, deleted, renamed, case-folded and hidden
      // index entries, including a tracked override removed from the index.
      // ls-tree does not support the icase pathspec. Inspect just the
      // two levels at issue, without walking unrelated project trees.
      const names = [defaultName, localName, siteName]
      const paths = names.map(name => ':(icase,literal)' + name)
      const top = git.run(['ls-tree', '-z', '--name-only', commit]).toString().split('\0')
      check(top.filter(name => name.toLowerCase() === 'settings').join() === 'Settings')
      const files = names.map(name => path.posix.basename(name).toLowerCase())
      const tracked = git.run(['ls-tree', '-z', commit + ':Settings']).toString().split('\0')
        .filter(line => files.includes(line.slice(line.indexOf('\t') + 1).toLowerCase()))
      check(tracked.length === 1 && tracked[0] === '100644 blob ' + object + '\tContributor.conf')
      check(git.run(['ls-files', '-v', '--stage', '-z', '--', ...paths]).toString() ===
        'H 100644 ' + object + ' 0\t' + defaultName + '\0')
      check(readDirect(file(defaultName), 2).equals(defaultValue))
      check(git.line(['check-ignore', '--', localName]) === localName)
      check(readDirect(file(localName), 2).equals(Buffer.from('1\n')))
    }
    verify()
    let website = null
    if (reviewWebsite === true && info(file(siteName))) {
      check(git.line(['check-ignore', '--', siteName]) === siteName)
      const bytes = readDirect(file(siteName), 4096)
      const text = bytes.toString()
      website = text.replace(/\r?\n$/, '')
      check(bytes.equals(Buffer.from(text)) && website && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(website))
    }
    check(configuration(git, root, branch, expected) === initial)
    verify()
    return Object.freeze({ override: true, website })
  } catch { return off }
}

module.exports = { playerSettings }
