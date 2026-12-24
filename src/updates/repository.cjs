'use strict'
const { createHash } = require('node:crypto')
const { githubSource } = require('../packages/identity.cjs')
const { manifestFor, limitFor, releaseInfo } = require('./manifest.cjs')
const { identity, packageInfo, compatible } = require('./check.cjs')
const { validCommit } = require('./history.cjs')
const { verifiedTag } = require('./releases.cjs')
const { offers } = require('./resolver.cjs')

function check(ok) {
  if (!ok) throw new Error('Review the selected repository and its package again')
}

function fromReceipt(row) {
  check(row.channel === 'repository' && row.shopKey === undefined && row.subdirectory === undefined)
  const { id, kind, source, branch, owner, repository, commit, version, digest, policy, network, minimum } = row
  const current = { id, kind, source, branch, owner, repository, commit, digest, network,
    version: version ?? undefined, policy: policy ?? undefined, minimum: minimum ?? undefined,
    tag: row.tag ? Object.freeze({ name: row.tag, commit }) : undefined }
  identity(current)
  packageInfo(current)
  if (current.tag) verifiedTag(current.tag, commit, version)
  return Object.freeze(current)
}

function verifyRelease(source, kind, release, current) {
  identity(release)
  packageInfo(release)
  const { id, branch, owner, repository, commit, head, version, tag, policy } = release
  check(release.channel === 'repository' && release.kind === kind && release.source === source &&
    !release.pin && release.subdirectory === undefined && validCommit(head))
  if (current) {
    check(current.id === id && current.kind === kind && current.source === source && current.branch === branch &&
      current.owner === owner && current.repository === repository && offers(current, release))
  }
  if ((current ? current.policy : policy) === 'release') verifiedTag(tag, commit, version)
  else check(!tag && commit === head)
}

// A typed URL chooses a root package, never a shop path or a branch.
// Use the installed channel through the entire review, including a
// candidate that proposes to change the policy on the next check.
async function repositoryListing(item, { reader, signal, installed }) {
  const { source, kind } = item
  const name = manifestFor(kind)
  check(Object.keys(item).length === 2 && githubSource(source).url === source)
  const current = installed && fromReceipt(installed)
  if (current) check(current.source === source && current.kind === kind)
  signal.throwIfAborted()
  const snapshot = await reader({ source, kind, current }, signal)
  const { revision, head, tag, discovered } = snapshot
  identity(head)
  check(head.source === source && head.owner === revision.owner && head.repository === revision.repository &&
    head.branch === revision.branch)
  const bytes = await snapshot.file(name, limitFor(kind))
  const info = releaseInfo(kind, bytes)
  if (!current) {
    check(discovered?.id === info.id && discovered.kind === kind &&
      (discovered.policy === 'release') === (info.policy === 'release'))
    if (head.commit === revision.commit) check(discovered.digest === info.digest)
  }
  const release = Object.freeze({ channel: 'repository', source, owner: revision.owner,
    repository: revision.repository, branch: revision.branch, commit: revision.commit, head: head.commit,
    ...info, tag })
  check(revision.source === source)
  verifyRelease(source, kind, release, current)
  signal.throwIfAborted()
  return { release, snapshot, bytes, prefix: '' }
}

// This review has no shop identity or trust grant. Confirmation is for
// this source, installed copy and exact set of bytes only.
function reviewRepository(event, installed) {
  const { source, kind, release, hostVersion } = event
  check(Object.keys(event).length === 4 && (kind === 'game' || kind === 'controller'))
  const current = installed && fromReceipt(installed)
  verifyRelease(source, kind, release, current)
  const { id, owner, repository, branch, commit, head, tag, policy, minimum, version, network, digest, payload } = release
  check(compatible(hostVersion, minimum) && network === 'offline' && typeof payload === 'string' &&
    /^[0-9a-f]{64}$/.test(payload))
  const fingerprint = createHash('sha256').update(JSON.stringify([
    'repository', source, kind, id, owner, repository, branch, commit, head, tag?.name,
    policy, minimum, version, network, digest, payload, current, installed?.content
  ])).digest('hex')
  return Object.freeze({ channel: 'repository', source, kind, id, version, fingerprint, xmlOnly: kind === 'controller' })
}

module.exports = { fromReceipt, repositoryListing, reviewRepository }
